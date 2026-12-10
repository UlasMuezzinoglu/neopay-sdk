import { describe, it, expect } from 'vitest';
import { BIP32Factory } from 'bip32';
import * as ecc from 'tiny-secp256k1';
import { NeoPayEngine, ExchangeRateUnavailableError } from '../src/index.js';
import { binanceInvalidSymbol, fakeFetch, json, type RecordedCall } from './helpers/fake-fetch.js';

const XPUB = BIP32Factory(ecc)
  .fromSeed(Buffer.from('000102030405060708090a0b0c0d0e0f', 'hex'))
  .neutered()
  .toBase58();

const driver = (coin: string) => new NeoPayEngine({ keys: {} }).getDriver(coin);

/** CoinGecko is rate limited, so Binance decides the rate. Pairs missing from `prices` are not listed on Binance. */
function binanceOnly(prices: Record<string, number | 'down'>) {
  return fakeFetch((url) => {
    if (url.includes('api.coingecko.com')) return json({ status: { error_code: 429 } }, 429);
    const symbol = new URL(url).searchParams.get('symbol');
    if (!url.includes('api.binance.com') || !symbol) return undefined;
    const price = prices[symbol];
    if (price === undefined) return binanceInvalidSymbol();
    if (price === 'down') return json({}, 503);
    return json({ symbol, price: String(price) });
  });
}

const symbolsCalled = (calls: RecordedCall[]) =>
  calls.map((call) => new URL(call.url).searchParams.get('symbol')).filter(Boolean);

describe('exchange rate fallback (Binance)', () => {
  it('never prices a USD order with a TRY pair', async () => {
    const { fetch, calls } = binanceOnly({ BTCTRY: 3_900_000, BTCUSDT: 97_000 });
    const neopay = new NeoPayEngine({ keys: { BTC: { xpub: XPUB } }, options: { customFetch: fetch } });

    await expect(
      neopay.createPaymentRequest({ coin: 'BTC', index: 1, fiatAmount: 100, fiatCurrency: 'USD' })
    ).rejects.toBeInstanceOf(ExchangeRateUnavailableError);
    expect(symbolsCalled(calls)).not.toContain('BTCTRY');
  });

  it('uses the direct pair for the requested fiat', async () => {
    const { fetch } = binanceOnly({ BTCEUR: 90_000, BTCTRY: 3_900_000 });
    expect(await driver('BTC').fetchExchangeRate('EUR', { customFetch: fetch })).toBe(90_000);
  });

  it('crosses through USDT when there is no direct pair', async () => {
    const { fetch } = binanceOnly({ XMRUSDT: 300, USDTTRY: 40 });
    expect(await driver('XMR').fetchExchangeRate('TRY', { customFetch: fetch })).toBe(12_000);
  });

  it('fails instead of returning the USDT price when the second leg is down', async () => {
    const { fetch } = binanceOnly({ XMRUSDT: 300, USDTTRY: 'down' });
    await expect(driver('XMR').fetchExchangeRate('TRY', { customFetch: fetch })).rejects.toBeInstanceOf(
      ExchangeRateUnavailableError
    );
  });

  it('does not return a USDT price for a EUR order', async () => {
    const { fetch } = binanceOnly({ XMRUSDT: 300 });
    await expect(driver('XMR').fetchExchangeRate('EUR', { customFetch: fetch })).rejects.toBeInstanceOf(
      ExchangeRateUnavailableError
    );
  });

  it('prices USDT_TRON from the USDT<fiat> pair', async () => {
    const { fetch } = binanceOnly({ USDTTRY: 40.5 });
    expect(await driver('USDT_TRON').fetchExchangeRate('TRY', { customFetch: fetch })).toBe(40.5);
  });

  it('skips a CoinGecko answer that is not a positive number', async () => {
    const { fetch } = fakeFetch((url) => {
      if (url.includes('api.coingecko.com')) return json({ bitcoin: { try: 0 } });
      if (url.includes('symbol=BTCTRY')) return json({ symbol: 'BTCTRY', price: '3900000' });
      return binanceInvalidSymbol();
    });
    expect(await driver('BTC').fetchExchangeRate('TRY', { customFetch: fetch })).toBe(3_900_000);
  });

  it('reports the fiat code it priced in, trimmed and upper-cased', async () => {
    const neopay = new NeoPayEngine({
      keys: { BTC: { xpub: XPUB } },
      options: { customPriceProvider: async () => 3_000_000 },
    });
    const result = await neopay.createPaymentRequest({ coin: 'BTC', index: 0, fiatAmount: 100, fiatCurrency: ' usd ' });
    expect(result.fiatCurrency).toBe('USD');
  });

  it('rejects a fiat code that is not plain letters before calling any API', async () => {
    const { fetch, calls } = binanceOnly({});
    await expect(driver('BTC').fetchExchangeRate('TRY&ids=x', { customFetch: fetch })).rejects.toThrow(
      /fiat currency/i
    );
    expect(calls).toHaveLength(0);
  });
});
