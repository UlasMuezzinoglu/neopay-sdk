import { describe, it, expect, vi } from 'vitest';
import { BIP32Factory } from 'bip32';
import * as ecc from 'tiny-secp256k1';
import { NeoPayEngine, NeoPayConfigError, AddressInUseError, type NeoPayOptions } from '../src/index.js';

const XPUB = BIP32Factory(ecc)
  .fromSeed(Buffer.from('000102030405060708090a0b0c0d0e0f', 'hex'))
  .neutered()
  .toBase58();
const ADDRESS = 'bc1qp5wfcq48h6d63wyy9qz0awtpfqwwv4sma86mhz';

/** Every test here must fail or pass before any request leaves the SDK. */
function setup(options: NeoPayOptions = {}) {
  const customFetch = vi.fn(async () => new Response('{}', { status: 500 }));
  const customPriceProvider = vi.fn(async () => 40);
  const customBalanceFetcher = vi.fn(async () => 0);
  const engine = new NeoPayEngine({
    keys: { BTC: { xpub: XPUB }, USDT_TRON: { xpub: XPUB } },
    options: { customFetch, customPriceProvider, customBalanceFetcher, ...options },
  });
  /** No price, balance or HTTP request was made. */
  const noRequest = () => {
    expect(customFetch).not.toHaveBeenCalled();
    expect(customPriceProvider).not.toHaveBeenCalled();
    expect(customBalanceFetcher).not.toHaveBeenCalled();
  };
  return { engine, customFetch, customPriceProvider, customBalanceFetcher, noRequest };
}

const request = (engine: NeoPayEngine, extra: object = {}) =>
  engine.createPaymentRequest({ coin: 'BTC', index: 0, fiatAmount: 100, ...extra });
const verify = (engine: NeoPayEngine, extra: object = {}) =>
  engine.verifyPaymentStatus({ coin: 'BTC', address: ADDRESS, expectedCryptoAmount: 0.01, ...extra });

describe('createPaymentRequest validation', () => {
  it.each([-1, 1.5, 2 ** 31, Number.NaN])('rejects index %s', async (index) => {
    const { engine, noRequest } = setup();
    await expect(request(engine, { index })).rejects.toBeInstanceOf(NeoPayConfigError);
    noRequest();
  });

  it('accepts the highest non-hardened index', async () => {
    const { engine } = setup();
    expect((await request(engine, { index: 2 ** 31 - 1 })).derivationIndex).toBe(2 ** 31 - 1);
  });

  it.each([0, -50, Number.NaN, Number.POSITIVE_INFINITY])('rejects fiatAmount %s', async (fiatAmount) => {
    const { engine, noRequest } = setup();
    await expect(request(engine, { fiatAmount })).rejects.toBeInstanceOf(NeoPayConfigError);
    noRequest();
  });

  it('rejects an invalid fiat code before the unused-address read', async () => {
    const { engine, noRequest } = setup({ requireUnusedAddress: true });
    await expect(request(engine, { fiatCurrency: 'TRY&x' })).rejects.toBeInstanceOf(NeoPayConfigError);
    noRequest();
  });

  it('rejects an amount that rounds to zero at the coin decimals', async () => {
    const { engine } = setup();
    await expect(request(engine, { coin: 'USDT_TRON', fiatAmount: 0.001 })).rejects.toThrow(/rounds to 0/);
  });

  it('rejects an unknown coin with a configuration error', async () => {
    const { engine, noRequest } = setup();
    const error = await request(engine, { coin: 'NOPE' }).catch((err: unknown) => err);
    expect(error).toBeInstanceOf(NeoPayConfigError);
    expect(error).toBeInstanceOf(Error);
    noRequest();
  });
});

describe('verifyPaymentStatus validation', () => {
  it.each([0, -1, Number.NaN])('rejects expectedCryptoAmount %s', async (expectedCryptoAmount) => {
    const { engine, noRequest } = setup();
    await expect(verify(engine, { expectedCryptoAmount })).rejects.toBeInstanceOf(NeoPayConfigError);
    noRequest();
  });

  it.each([-1, 100, 150, Number.NaN])('rejects tolerancePercentage %s', async (tolerancePercentage) => {
    const { engine, noRequest } = setup();
    await expect(verify(engine, { tolerancePercentage })).rejects.toBeInstanceOf(NeoPayConfigError);
    noRequest();
  });

  it('rejects an invalid defaultTolerancePercentage', async () => {
    const { engine, noRequest } = setup({ defaultTolerancePercentage: 100 });
    await expect(verify(engine)).rejects.toBeInstanceOf(NeoPayConfigError);
    noRequest();
  });

  it('accepts a tolerance just under 100%', async () => {
    const { engine } = setup();
    expect((await verify(engine, { tolerancePercentage: 99.5 })).status).toBe('PENDING');
  });

  it.each([0, -5, Number.NaN])('rejects expirationMinutes %s', async (expirationMinutes) => {
    const { engine, noRequest } = setup();
    await expect(verify(engine, { createdAt: Date.now(), expirationMinutes })).rejects.toBeInstanceOf(NeoPayConfigError);
    noRequest();
  });

  it('rejects an expiry without createdAt instead of never expiring', async () => {
    const { engine, noRequest } = setup({ defaultExpirationMinutes: 60 });
    await expect(verify(engine)).rejects.toThrow(/createdAt/);
    noRequest();
  });

  it('rejects a createdAt that is not a date', async () => {
    const { engine, noRequest } = setup();
    await expect(verify(engine, { createdAt: 'not a date', expirationMinutes: 60 })).rejects.toBeInstanceOf(NeoPayConfigError);
    noRequest();
  });

  it.each(['', '   '])('rejects the address %j', async (address) => {
    const { engine, noRequest } = setup();
    await expect(verify(engine, { address })).rejects.toBeInstanceOf(NeoPayConfigError);
    noRequest();
  });
});

describe('requireUnusedAddress', () => {
  it('rejects an index whose address already received funds, before pricing', async () => {
    const { engine, customBalanceFetcher, customPriceProvider } = setup();
    customBalanceFetcher.mockResolvedValue(0.1);
    const error = (await request(engine, { index: 7, requireUnusedAddress: true }).catch((err: unknown) => err)) as AddressInUseError;

    expect(error).toBeInstanceOf(AddressInUseError);
    expect(error).toBeInstanceOf(NeoPayConfigError);
    expect(error).toMatchObject({ index: 7, receivedAmount: 0.1 });
    expect(error.address.startsWith('bc1q')).toBe(true);
    expect(customBalanceFetcher).toHaveBeenCalledWith('BTC', error.address, { minConfirmations: 0, network: 'mainnet' });
    expect(customPriceProvider).not.toHaveBeenCalled();
  });

  it('passes for an unused address', async () => {
    const { engine } = setup({ requireUnusedAddress: true });
    expect((await request(engine)).address.startsWith('bc1q')).toBe(true);
  });

  it('can be switched off per call', async () => {
    const { engine, customBalanceFetcher } = setup({ requireUnusedAddress: true });
    customBalanceFetcher.mockResolvedValue(0.1);
    await request(engine, { requireUnusedAddress: false });
    expect(customBalanceFetcher).not.toHaveBeenCalled();
  });

  it('is off by default', async () => {
    const { engine, customBalanceFetcher } = setup();
    await request(engine);
    expect(customBalanceFetcher).not.toHaveBeenCalled();
  });
});
