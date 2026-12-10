import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  NeoPayEngine,
  BalanceUnavailableError,
  ExchangeRateUnavailableError,
  NeoPayConfigError,
  DEFAULT_REQUEST_TIMEOUT_MS,
  type NeoPayOptions,
} from '../src/index.js';
import { json, type RecordedCall } from './helpers/fake-fetch.js';

const BTC_ADDRESS = 'bc1qp5wfcq48h6d63wyy9qz0awtpfqwwv4sma86mhz';
const LTC_ADDRESS = 'ltc1qp5wfcq48h6d63wyy9qz0awtpfqwwv4smemql0j';

/** A customFetch whose matching requests never answer, like a host that accepts the connection and goes silent. */
function hangingFetch(hangs: (url: string) => boolean, answer: (url: string) => Response | undefined = () => undefined) {
  const calls: RecordedCall[] = [];
  const fetch = (url: string, init?: RequestInit): Promise<Response> => {
    calls.push({ url, init });
    if (hangs(url)) return new Promise<Response>(() => {});
    return Promise.resolve(answer(url) ?? new Response('not found', { status: 404 }));
  };
  return { fetch, calls };
}

const engineWith = (customFetch: NeoPayOptions['customFetch'], options: NeoPayOptions = {}) =>
  new NeoPayEngine({ keys: {}, options: { customFetch, ...options } });

const verify = (engine: NeoPayEngine, coin: string, address: string) =>
  engine.verifyPaymentStatus({ coin, address, expectedCryptoAmount: 0.005 });

describe('request timeout', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('gives up on a silent host and aborts the request', async () => {
    const { fetch, calls } = hangingFetch(() => true);
    const error = (await verify(engineWith(fetch, { requestTimeoutMs: 20 }), 'BTC', BTC_ADDRESS).catch(
      (err: unknown) => err
    )) as BalanceUnavailableError;

    expect(error).toBeInstanceOf(BalanceUnavailableError);
    expect(error.causes.join(' ')).toMatch(/timed out after 20 ms/);
    expect(calls[0]!.init?.signal?.aborted).toBe(true);
  });

  it('moves on to the next balance provider after a timeout', async () => {
    const { fetch } = hangingFetch(
      (url) => url.includes('litecoinspace.org'),
      (url) => (url.includes('api.blockcypher.com') ? json({ total_received: 500_000, unconfirmed_balance: 0 }) : undefined)
    );
    const result = await verify(engineWith(fetch, { requestTimeoutMs: 20 }), 'LTC', LTC_ADDRESS);
    expect(result.paidAmount).toBe(0.005);
  });

  it('moves on to Binance when CoinGecko goes silent', async () => {
    const { fetch } = hangingFetch(
      (url) => url.includes('api.coingecko.com'),
      (url) => (url.includes('symbol=BTCUSD') ? json({ symbol: 'BTCUSD', price: '100000' }) : undefined)
    );
    const engine = engineWith(fetch, { requestTimeoutMs: 20 });
    expect(await engine.getDriver('BTC').fetchExchangeRate('USD', { customFetch: fetch, requestTimeoutMs: 20 })).toBe(100000);
  });

  it(`waits ${DEFAULT_REQUEST_TIMEOUT_MS} ms by default`, async () => {
    vi.useFakeTimers();
    const { fetch } = hangingFetch(() => true);
    let settled = false;
    const pending = verify(engineWith(fetch), 'BTC', BTC_ADDRESS)
      .catch((err: unknown) => err)
      .finally(() => {
        settled = true;
      });

    await vi.advanceTimersByTimeAsync(DEFAULT_REQUEST_TIMEOUT_MS - 1);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await pending).toBeInstanceOf(BalanceUnavailableError);
    expect(DEFAULT_REQUEST_TIMEOUT_MS).toBe(10_000);
  });

  it.each([0, -1, Number.NaN, 2 ** 31])('rejects requestTimeoutMs %s', (requestTimeoutMs) => {
    expect(() => new NeoPayEngine({ keys: {}, options: { requestTimeoutMs } })).toThrow(NeoPayConfigError);
  });
});

describe('a custom source is the only source unless fallbackToPublicApis is set', () => {
  const answering = () => hangingFetch(() => false, () => json({ chain_stats: { funded_txo_sum: 500_000 }, mempool_stats: { funded_txo_sum: 0 } }));

  it('a failing custom balance fetcher is an error, and the address never reaches a public API', async () => {
    const { fetch, calls } = answering();
    const engine = engineWith(fetch, {
      customBalanceFetcher: async () => {
        throw new Error('node offline');
      },
    });
    const error = (await verify(engine, 'BTC', BTC_ADDRESS).catch((err: unknown) => err)) as BalanceUnavailableError;

    expect(error).toBeInstanceOf(BalanceUnavailableError);
    expect(error.causes).toEqual(['customBalanceFetcher: node offline']);
    expect(calls).toHaveLength(0);
  });

  it('a custom balance fetcher returning a negative number is an error too', async () => {
    const { fetch, calls } = answering();
    const engine = engineWith(fetch, { customBalanceFetchers: { BTC: async () => -1 } });
    await expect(verify(engine, 'BTC', BTC_ADDRESS)).rejects.toBeInstanceOf(BalanceUnavailableError);
    expect(calls).toHaveLength(0);
  });

  it('a failing custom price provider is an error, not a silent market rate', async () => {
    const { fetch, calls } = answering();
    const options: NeoPayOptions = {
      customFetch: fetch,
      customPriceProvider: async () => {
        throw new Error('quote service down');
      },
    };
    const error = await engineWith(fetch, options)
      .getDriver('BTC')
      .fetchExchangeRate('USD', options)
      .catch((err: unknown) => err);

    expect(error).toBeInstanceOf(ExchangeRateUnavailableError);
    expect((error as Error).message).toMatch(/custom price provider.*quote service down/);
    expect(calls).toHaveLength(0);
  });

  it('a custom price provider returning 0 is an error', async () => {
    const { fetch, calls } = answering();
    const options: NeoPayOptions = { customFetch: fetch, customPriceProviders: { BTC: async () => 0 } };
    await expect(engineWith(fetch, options).getDriver('BTC').fetchExchangeRate('USD', options)).rejects.toBeInstanceOf(
      ExchangeRateUnavailableError
    );
    expect(calls).toHaveLength(0);
  });

  it('with fallbackToPublicApis, a failing custom price provider falls back to CoinGecko', async () => {
    const { fetch } = hangingFetch(() => false, (url) => (url.includes('api.coingecko.com') ? json({ bitcoin: { usd: 98000 } }) : undefined));
    const options: NeoPayOptions = {
      customFetch: fetch,
      fallbackToPublicApis: true,
      customPriceProvider: async () => {
        throw new Error('quote service down');
      },
    };
    expect(await engineWith(fetch, options).getDriver('BTC').fetchExchangeRate('USD', options)).toBe(98000);
  });
});
