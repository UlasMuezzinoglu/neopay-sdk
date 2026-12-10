import { describe, it, expect, vi } from 'vitest';
import {
  NeoPayEngine,
  BalanceUnavailableError,
  NeoPayConfigError,
  type NeoPayOptions,
  type PaymentKeysConfig,
} from '../src/index.js';
import { fakeFetch, json, requestBody } from './helpers/fake-fetch.js';

const BTC_ADDRESS = 'bc1qp5wfcq48h6d63wyy9qz0awtpfqwwv4sma86mhz';
const LTC_ADDRESS = 'ltc1qp5wfcq48h6d63wyy9qz0awtpfqwwv4smemql0j';
const DOGE_ADDRESS = 'D6LRbZyHoFdQEQeKghcuexet5tYgNBrFrA';
const USDT_CONTRACT = 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t';
const NILE_USDT_CONTRACT = 'TXYZopYRdj2D9XRtbG411XZZ3kM5VkAeBf';
const TRON_ADDRESS = 'TJzXt1sZautjqXnpjQT4xSCBHNSYgBkDr3';

type Handler = Parameters<typeof fakeFetch>[0];

function setup(handler: Handler, options: NeoPayOptions = {}, keys: PaymentKeysConfig = {}) {
  const { fetch, calls } = fakeFetch(handler);
  const engine = new NeoPayEngine({ keys, options: { customFetch: fetch, ...options } });
  return { engine, calls };
}

const verify = (engine: NeoPayEngine, coin: string, address: string, extra: object = {}) =>
  engine.verifyPaymentStatus({ coin, address, expectedCryptoAmount: 0.005, ...extra });

const esploraAddress = (address: string, chainSats: number, mempoolSats: number) =>
  json({
    address,
    chain_stats: { funded_txo_sum: chainSats, spent_txo_sum: 0 },
    mempool_stats: { funded_txo_sum: mempoolSats, spent_txo_sum: 0 },
  });

const confirmedTx = (txid: string, height: number, outputs: Array<[string, number]>) => ({
  txid,
  status: { confirmed: true, block_height: height },
  vout: outputs.map(([scriptpubkey_address, value]) => ({ scriptpubkey_address, value })),
});

const down = () => json({}, 503);

describe('a balance that cannot be read is an error, not a zero', () => {
  it('BTC: an unreachable mempool.space does not expire the order', async () => {
    const { engine } = setup(down);
    const error = await verify(engine, 'BTC', BTC_ADDRESS, {
      createdAt: Date.now() - 61 * 60_000,
      expirationMinutes: 60,
    }).catch((err: unknown) => err);

    expect(error).toBeInstanceOf(BalanceUnavailableError);
    expect((error as BalanceUnavailableError).coin).toBe('BTC');
    expect((error as BalanceUnavailableError).causes.join(' ')).toMatch(/HTTP 503/);
  });

  it('BTC: a response without chain_stats is an error', async () => {
    const { engine } = setup(() => json({}));
    await expect(verify(engine, 'BTC', BTC_ADDRESS)).rejects.toBeInstanceOf(BalanceUnavailableError);
  });

  it('XMR without a custom balance fetcher is a configuration error', async () => {
    const { engine, calls } = setup(down);
    await expect(verify(engine, 'XMR', '8abc')).rejects.toBeInstanceOf(NeoPayConfigError);
    expect(calls).toHaveLength(0);
  });

  it('with fallbackToPublicApis, a throwing custom fetcher falls back to the public provider', async () => {
    const { engine } = setup((url) => (url.includes('mempool.space') ? esploraAddress(BTC_ADDRESS, 500_000, 0) : undefined), {
      fallbackToPublicApis: true,
      customBalanceFetcher: async () => {
        throw new Error('node offline');
      },
    });
    expect((await verify(engine, 'BTC', BTC_ADDRESS)).status).toBe('PAID');
  });

  it('when the custom fetcher and the public provider both fail, the error names both', async () => {
    const { engine } = setup(down, {
      fallbackToPublicApis: true,
      customBalanceFetcher: async () => {
        throw new Error('node offline');
      },
    });
    const error = (await verify(engine, 'BTC', BTC_ADDRESS).catch((err: unknown) => err)) as BalanceUnavailableError;
    expect(error.causes).toHaveLength(2);
    expect(error.causes[0]).toMatch(/node offline/);
  });
});

describe('confirmation threshold', () => {
  const mempoolOnly: Handler = (url) => (url.includes('mempool.space') ? esploraAddress(BTC_ADDRESS, 0, 500_000) : undefined);

  it('counts only confirmed payments by default, and reports an unconfirmed full payment as CONFIRMING', async () => {
    const { engine } = setup(mempoolOnly);
    const result = await verify(engine, 'BTC', BTC_ADDRESS);
    expect(result.status).toBe('CONFIRMING');
    expect(result.isPaid).toBe(false);
    expect(result.paidAmount).toBe(0);
    expect(result.pendingAmount).toBe(0.005);
  });

  it('minConfirmations 0 counts unconfirmed payments', async () => {
    const { engine } = setup(mempoolOnly);
    expect((await verify(engine, 'BTC', BTC_ADDRESS, { minConfirmations: 0 })).status).toBe('PAID');
  });

  it('the per-coin setting overrides the global one, and the call overrides both', async () => {
    const { engine } = setup(mempoolOnly, { minConfirmations: 0, minConfirmationsByCoin: { BTC: 1 } });
    expect((await verify(engine, 'BTC', BTC_ADDRESS)).status).toBe('CONFIRMING');
    expect((await verify(engine, 'BTC', BTC_ADDRESS, { minConfirmations: 0 })).status).toBe('PAID');
  });

  it('BTC: minConfirmations 3 counts outputs at least 3 blocks deep', async () => {
    const { engine } = setup((url) => {
      if (url.endsWith('/blocks/tip/height')) return json(100);
      if (url.endsWith(`/address/${BTC_ADDRESS}/txs/chain`)) {
        return json([
          confirmedTx('b', 99, [[BTC_ADDRESS, 300_000]]),
          confirmedTx('a', 90, [['bc1qsomeoneelse', 999], [BTC_ADDRESS, 200_000]]),
        ]);
      }
      if (url.endsWith(`/address/${BTC_ADDRESS}`)) return esploraAddress(BTC_ADDRESS, 500_000, 0);
      return undefined;
    });
    const result = await verify(engine, 'BTC', BTC_ADDRESS, { minConfirmations: 3 });
    expect(result.paidAmount).toBe(0.002);
    expect(result.pendingAmount).toBe(0.003);
    expect(result.status).toBe('CONFIRMING');
  });

  it('BTC: follows the txs/chain pages', async () => {
    const firstPage = Array.from({ length: 25 }, (_, i) => confirmedTx(`p1-${i}`, 50, [[BTC_ADDRESS, 10_000]]));
    const { engine, calls } = setup((url) => {
      if (url.endsWith('/blocks/tip/height')) return json(100);
      if (url.endsWith('/txs/chain')) return json(firstPage);
      if (url.endsWith('/txs/chain/p1-24')) return json([confirmedTx('p2-0', 40, [[BTC_ADDRESS, 50_000]])]);
      if (url.endsWith(`/address/${BTC_ADDRESS}`)) return esploraAddress(BTC_ADDRESS, 300_000, 0);
      return undefined;
    });
    const result = await verify(engine, 'BTC', BTC_ADDRESS, { minConfirmations: 2 });
    expect(result.currentBalance).toBe(0.003);
    expect(calls.some((call) => call.url.endsWith('/txs/chain/p1-24'))).toBe(true);
  });

  it.each([-1, 1.5, Number.NaN])('rejects minConfirmations %s', async (minConfirmations) => {
    const { engine } = setup(mempoolOnly);
    await expect(verify(engine, 'BTC', BTC_ADDRESS, { minConfirmations })).rejects.toBeInstanceOf(NeoPayConfigError);
  });
});

describe('LTC providers', () => {
  const blockcypher = (totalReceived: number, unconfirmed: number): Handler => (url) => {
    if (url.includes('litecoinspace.org')) return down();
    if (url.includes('api.blockcypher.com/v1/ltc/main')) {
      return json({ address: LTC_ADDRESS, total_received: totalReceived, unconfirmed_balance: unconfirmed });
    }
    return undefined;
  };

  it('falls back to Blockcypher total_received when litecoinspace is down', async () => {
    const { engine } = setup(blockcypher(500_000, 100_000));
    const result = await verify(engine, 'LTC', LTC_ADDRESS);
    expect(result.currentBalance).toBe(0.005);
  });

  it('adds only positive unconfirmed amounts at 0 confirmations', async () => {
    expect((await verify(setup(blockcypher(400_000, 100_000)).engine, 'LTC', LTC_ADDRESS, { minConfirmations: 0 })).currentBalance).toBe(0.005);
    expect((await verify(setup(blockcypher(400_000, -50_000)).engine, 'LTC', LTC_ADDRESS, { minConfirmations: 0 })).currentBalance).toBe(0.004);
  });

  it('skips Blockcypher when more than one confirmation is required', async () => {
    const { engine, calls } = setup(blockcypher(500_000, 0));
    await expect(verify(engine, 'LTC', LTC_ADDRESS, { minConfirmations: 2 })).rejects.toBeInstanceOf(BalanceUnavailableError);
    expect(calls.some((call) => call.url.includes('blockcypher'))).toBe(false);
  });
});

describe('DOGE providers', () => {
  const dogechain: Handler = (url) => {
    if (url.includes('api.blockcypher.com')) return json({ error: 'Limits reached.' }, 429);
    if (url.includes('dogechain.info/api/v1/address/received/')) return json({ received: '0.00500000', success: 1 });
    if (url.includes('dogechain.info/api/v1/address/balance/')) {
      // Current balance after the merchant swept most of it: never used as "received".
      return json({ balance: '0.00100000', confirmed: '0.00010000', unconfirmed: '0.00090000', success: 1 });
    }
    return undefined;
  };

  it('falls back to the Dogechain confirmed total received, not the current balance', async () => {
    const result = await verify(setup(dogechain).engine, 'DOGE', DOGE_ADDRESS);
    expect(result.paidAmount).toBe(0.005);
    expect(result.status).toBe('PAID');
  });

  it('ignores a negative Dogechain unconfirmed amount (an unconfirmed spend)', async () => {
    const { engine } = setup((url) => {
      if (url.includes('api.blockcypher.com')) return json({ error: 'Limits reached.' }, 429);
      if (url.includes('/address/received/')) return json({ received: '0.00500000', success: 1 });
      if (url.includes('/address/balance/')) return json({ balance: '0', confirmed: '0.00400000', unconfirmed: '-0.00400000', success: 1 });
      return undefined;
    });
    const result = await verify(engine, 'DOGE', DOGE_ADDRESS, { minConfirmations: 0 });
    expect(result.paidAmount).toBe(0.005);
  });

  it('adds the positive Dogechain unconfirmed amount at 0 confirmations', async () => {
    const result = await verify(setup(dogechain).engine, 'DOGE', DOGE_ADDRESS, {
      minConfirmations: 0,
      expectedCryptoAmount: 0.01,
    });
    expect(result.paidAmount).toBe(0.0059);
  });

  it('is an error when every provider is down', async () => {
    await expect(verify(setup(down).engine, 'DOGE', DOGE_ADDRESS)).rejects.toBeInstanceOf(BalanceUnavailableError);
  });

  it('needs a custom fetcher for more than one confirmation', async () => {
    const { engine, calls } = setup(down);
    await expect(verify(engine, 'DOGE', DOGE_ADDRESS, { minConfirmations: 2 })).rejects.toBeInstanceOf(NeoPayConfigError);
    expect(calls).toHaveLength(0);
  });

  it('sends the configured Blockcypher token', async () => {
    const { engine, calls } = setup(
      (url) => (url.includes('api.blockcypher.com') ? json({ total_received: 500_000, unconfirmed_balance: 0 }) : undefined),
      {},
      { DOGE: { xpub: 'unused', apiKey: 'k1' } }
    );
    await verify(engine, 'DOGE', DOGE_ADDRESS);
    expect(new URL(calls[0]!.url).searchParams.get('token')).toBe('k1');
  });
});

describe('USDT_TRON total received', () => {
  interface Transfer {
    to: string;
    value: string;
    type?: string;
    token?: string;
  }
  const page = (transfers: Transfer[], fingerprint?: string) =>
    json({
      success: true,
      data: transfers.map((t, n) => ({
        transaction_id: `tx${n}`,
        type: t.type ?? 'Transfer',
        from: 'TSenderAddress',
        to: t.to,
        value: t.value,
        token_info: { address: t.token ?? USDT_CONTRACT, decimals: 6, symbol: 'USDT' },
      })),
      meta: { at: 0, page_size: transfers.length, ...(fingerprint ? { fingerprint } : {}) },
    });
  const transfersUrl = `/v1/accounts/${TRON_ADDRESS}/transactions/trc20`;
  const tronVerify = (engine: NeoPayEngine, extra: object = {}) =>
    verify(engine, 'USDT_TRON', TRON_ADDRESS, { expectedCryptoAmount: 5, ...extra });

  it('sums confirmed USDT transfers to the address by default', async () => {
    const { engine, calls } = setup((url) =>
      url.includes(transfersUrl)
        ? page([
            { to: TRON_ADDRESS, value: '2000000' },
            { to: TRON_ADDRESS, value: '3000000' },
            { to: 'TSomeoneElse', value: '9000000' },
            { to: TRON_ADDRESS, value: '9000000', type: 'Approval' },
            { to: TRON_ADDRESS, value: '9000000', token: 'TOtherToken' },
          ])
        : undefined
    );
    const result = await tronVerify(engine);

    expect(result.paidAmount).toBe(5);
    expect(result.status).toBe('PAID');
    const url = new URL(calls[0]!.url);
    expect(url.origin + url.pathname).toBe(`https://api.trongrid.io${transfersUrl}`);
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      only_to: 'true',
      only_confirmed: 'true',
      contract_address: USDT_CONTRACT,
      limit: '200',
    });
  });

  it('includes unconfirmed transfers at 0 confirmations', async () => {
    const { engine, calls } = setup((url) => (url.includes(transfersUrl) ? page([{ to: TRON_ADDRESS, value: '5000000' }]) : undefined));
    await tronVerify(engine, { minConfirmations: 0 });
    expect(new URL(calls[0]!.url).searchParams.has('only_confirmed')).toBe(false);
  });

  it('follows fingerprint pages', async () => {
    const full = Array.from({ length: 200 }, () => ({ to: TRON_ADDRESS, value: '10000' }));
    const { engine, calls } = setup((url) => {
      if (!url.includes(transfersUrl)) return undefined;
      return new URL(url).searchParams.get('fingerprint') === 'fp1'
        ? page([{ to: TRON_ADDRESS, value: '1000000' }])
        : page(full, 'fp1');
    });
    const result = await tronVerify(engine, { expectedCryptoAmount: 3 });
    expect(result.paidAmount).toBe(3);
    expect(result.status).toBe('PAID');
    expect(calls).toHaveLength(2);
  });

  it('stops on a full page that has no fingerprint', async () => {
    const full = Array.from({ length: 200 }, () => ({ to: TRON_ADDRESS, value: '25000' }));
    const { engine, calls } = setup((url) => (url.includes(transfersUrl) ? page(full) : undefined));
    const result = await tronVerify(engine);
    expect(result.paidAmount).toBe(5);
    expect(calls).toHaveLength(1);
  });

  it('sends the TronGrid API key', async () => {
    const { engine, calls } = setup((url) => (url.includes(transfersUrl) ? page([{ to: TRON_ADDRESS, value: '5000000' }]) : undefined), {}, {
      USDT_TRON: { xpub: 'unused', apiKey: 'tg-key' },
    });
    await tronVerify(engine);
    expect(new Headers(calls[0]!.init?.headers).get('TRON-PRO-API-KEY')).toBe('tg-key');
  });

  it('uses Nile and a valid Nile USDT contract on testnet', async () => {
    const { engine, calls } = setup((url) => (url.includes(transfersUrl) ? page([{ to: TRON_ADDRESS, value: '5000000', token: NILE_USDT_CONTRACT }]) : undefined), {
      network: 'testnet',
    });
    expect((await tronVerify(engine)).status).toBe('PAID');
    const url = new URL(calls[0]!.url);
    expect(url.host).toBe('nile.trongrid.io');
    expect(url.searchParams.get('contract_address')).toBe(NILE_USDT_CONTRACT);
  });

  it('treats a rate-limit body sent with HTTP 200 as an error', async () => {
    const { engine } = setup(() => json({ Error: 'request credit rate exceeded the allowed_credit' }));
    await expect(tronVerify(engine)).rejects.toBeInstanceOf(BalanceUnavailableError);
  });

  it('rejects a transfer value that is not an integer string', async () => {
    const { engine } = setup((url) => (url.includes(transfersUrl) ? page([{ to: TRON_ADDRESS, value: '1.5' }]) : undefined));
    await expect(tronVerify(engine)).rejects.toBeInstanceOf(BalanceUnavailableError);
  });
});

describe('custom balance fetchers', () => {
  it('receive the confirmation threshold and the network', async () => {
    const fetcher = vi.fn().mockResolvedValue(1);
    const { engine } = setup(down, { customBalanceFetchers: { XMR: fetcher } });
    await verify(engine, 'XMR', '8abc');
    expect(fetcher).toHaveBeenCalledWith('XMR', '8abc', { minConfirmations: 1, network: 'mainnet' });
  });
});

describe('API tokens stay out of errors', () => {
  const leaks = (error: unknown) => {
    const { message, causes } = error as BalanceUnavailableError;
    return JSON.stringify([message, ...causes]).includes('secret-token');
  };

  it('DOGE: the Blockcypher token is not in the error when every provider fails', async () => {
    const { engine } = setup(() => json({}, 502), {}, { DOGE: { xpub: 'unused', apiKey: 'secret-token' } });
    const error = await verify(engine, 'DOGE', DOGE_ADDRESS).catch((err: unknown) => err);
    expect(error).toBeInstanceOf(BalanceUnavailableError);
    expect(leaks(error)).toBe(false);
  });

  it('TRON: the TronGrid key is not in the error when the call fails', async () => {
    const { engine } = setup(() => json({}, 500), {}, { USDT_TRON: { xpub: 'unused', apiKey: 'secret-token' } });
    const error = await verify(engine, 'USDT_TRON', TRON_ADDRESS).catch((err: unknown) => err);
    expect(error).toBeInstanceOf(BalanceUnavailableError);
    expect(leaks(error)).toBe(false);
  });

  it('a rejected request that quotes its URL does not leak the token', async () => {
    const engine = new NeoPayEngine({
      keys: { DOGE: { xpub: 'unused', apiKey: 'secret-token' } },
      options: {
        customFetch: async (url: string) => {
          throw new Error(`request to ${url} failed, reason: ECONNRESET`);
        },
      },
    });
    const error = await verify(engine, 'DOGE', DOGE_ADDRESS).catch((err: unknown) => err);
    expect(error).toBeInstanceOf(BalanceUnavailableError);
    expect(leaks(error)).toBe(false);
    expect((error as BalanceUnavailableError).causes.join(' ')).toMatch(/ECONNRESET/);
  });

  it.each([
    ['a decoded query', 'GET /addrs/x/balance?token=secret-token failed'],
    ['a bare token parameter', 'upstream said: token=secret-token is rate limited'],
    ['a TronGrid header', 'proxy rejected header TRON-PRO-API-KEY: secret-token'],
    ['a JSON header dump', 'request failed {"TRON-PRO-API-KEY":"secret-token"}'],
  ])('a rejection that quotes %s does not leak the token', async (_label, message) => {
    const engine = new NeoPayEngine({
      keys: { DOGE: { xpub: 'unused', apiKey: 'secret-token' } },
      options: {
        customFetch: async () => {
          throw new Error(message);
        },
      },
    });
    const error = await verify(engine, 'DOGE', DOGE_ADDRESS).catch((err: unknown) => err);
    expect(error).toBeInstanceOf(BalanceUnavailableError);
    expect(leaks(error)).toBe(false);
  });
});

describe('address handling', () => {
  it('BTC: an upper-case bech32 address is matched in the confirmed history', async () => {
    const { engine, calls } = setup((url) => {
      if (url.endsWith('/blocks/tip/height')) return json(100);
      if (url.endsWith(`/address/${BTC_ADDRESS}/txs/chain`)) return json([confirmedTx('a', 90, [[BTC_ADDRESS, 200_000]])]);
      if (url.endsWith(`/address/${BTC_ADDRESS}`)) return esploraAddress(BTC_ADDRESS, 200_000, 0);
      return undefined;
    });
    const result = await verify(engine, 'BTC', BTC_ADDRESS.toUpperCase(), { minConfirmations: 3 });
    expect(result.currentBalance).toBe(0.002);
    expect(calls.every((call) => !call.url.includes('BC1Q'))).toBe(true);
  });

  it('DOGE: an address cannot rewrite the query that carries the token', async () => {
    const { engine, calls } = setup(
      (url) => (url.includes('api.blockcypher.com') ? json({ total_received: 0, unconfirmed_balance: 0 }) : undefined),
      {},
      { DOGE: { xpub: 'unused', apiKey: 'k1' } }
    );
    await verify(engine, 'DOGE', `${DOGE_ADDRESS}/balance?token=evil#`);
    const url = new URL(calls[0]!.url);
    expect(url.searchParams.getAll('token')).toEqual(['k1']);
    expect(url.hash).toBe('');
  });

  it('TRON: a custom fetcher can serve an address TronGrid could not read', async () => {
    const { engine, calls } = setup(down, { customBalanceFetchers: { USDT_TRON: async () => 7 } });
    expect((await verify(engine, 'USDT_TRON', 'not-base58')).currentBalance).toBe(7);
    expect(calls).toHaveLength(0);
  });

  it('TRON: an invalid address without a custom fetcher is a configuration error', async () => {
    const { engine, calls } = setup(down);
    await expect(verify(engine, 'USDT_TRON', 'not-base58')).rejects.toBeInstanceOf(NeoPayConfigError);
    expect(calls).toHaveLength(0);
  });

  it('minConfirmationsByCoin keys are case-insensitive', async () => {
    const { engine } = setup((url) => (url.includes('mempool.space') ? esploraAddress(BTC_ADDRESS, 0, 500_000) : undefined), {
      minConfirmationsByCoin: { btc: 0 },
    });
    expect((await verify(engine, 'BTC', BTC_ADDRESS)).status).toBe('PAID');
  });
});

describe('redactSecrets', () => {
  it('removes a decoded query string that a token pattern alone would only cut at the first space', async () => {
    const { redactSecrets } = await import('../src/utils/json.js');
    const url = 'https://api.blockcypher.com/v1/doge/main/addrs/D/balance?token=abc%20def';
    const message = 'connect failed for https://api.blockcypher.com/v1/doge/main/addrs/D/balance?token=abc def';
    const redacted = redactSecrets(message, url);
    expect(redacted).not.toMatch(/abc|def/);
    expect(redacted).toContain('?[redacted]');
  });
});
