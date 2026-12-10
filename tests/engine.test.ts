import { describe, it, expect, vi } from 'vitest';
import { BIP32Factory } from 'bip32';
import * as ecc from 'tiny-secp256k1';
import * as bitcoin from 'bitcoinjs-lib';
import { NeoPayEngine } from '../src/index.js';

const bip32 = BIP32Factory(ecc);

// Generate valid deterministic BIP32 xpub for testing
const seed = Buffer.from('000102030405060708090a0b0c0d0e0f', 'hex');
const rootNode = bip32.fromSeed(seed);
const TEST_VALID_XPUB = rootNode.neutered().toBase58();

describe('NeoPayEngine', () => {
  it('should create payment request with custom price provider', async () => {
    const customPriceProvider = vi.fn().mockResolvedValue(3000000); // 1 BTC = 3,000,000 TRY

    const neopay = new NeoPayEngine({
      keys: {
        BTC: { xpub: TEST_VALID_XPUB },
      },
      options: {
        customPriceProvider,
      },
    });

    const result = await neopay.createPaymentRequest({
      coin: 'BTC',
      index: 5,
      fiatAmount: 15000,
      fiatCurrency: 'TRY',
    });

    expect(customPriceProvider).toHaveBeenCalledWith('BTC', 'TRY');
    expect(result.exchangeRate).toBe(3000000);
    expect(result.expectedCryptoAmount).toBe(0.005);
    expect(result.fiatAmount).toBe(15000);
    expect(result.fiatCurrency).toBe('TRY');
    expect(result.explorerUrl).toContain('mempool.space');
    expect(result.address).toBeDefined();
    expect(result.address.startsWith('bc1q')).toBe(true);
  });

  it('should verify payment status as PAID when balance is within tolerance', async () => {
    const customBalanceFetcher = vi.fn().mockResolvedValue(0.0049); // Expected 0.005, 2% tolerance allows >= 0.0049

    const neopay = new NeoPayEngine({
      keys: { BTC: { xpub: TEST_VALID_XPUB } },
      options: {
        customBalanceFetcher,
        defaultTolerancePercentage: 2,
      },
    });

    const statusResult = await neopay.verifyPaymentStatus({
      coin: 'BTC',
      address: 'bc1qtestaddress',
      expectedCryptoAmount: 0.005,
      createdAt: new Date(),
    });

    expect(statusResult.status).toBe('PAID');
    expect(statusResult.isPaid).toBe(true);
    expect(statusResult.currentBalance).toBe(0.0049);
  });

  it('should verify payment status as PARTIALLY_PAID when under tolerance and not expired', async () => {
    const customBalanceFetcher = vi.fn().mockResolvedValue(0.002); // Expected 0.005, only 0.002 paid

    const neopay = new NeoPayEngine({
      keys: { BTC: { xpub: TEST_VALID_XPUB } },
      options: {
        customBalanceFetcher,
        defaultExpirationMinutes: 120,
      },
    });

    const statusResult = await neopay.verifyPaymentStatus({
      coin: 'BTC',
      address: 'bc1qtestaddress',
      expectedCryptoAmount: 0.005,
      createdAt: new Date(),
    });

    expect(statusResult.status).toBe('PARTIALLY_PAID');
    expect(statusResult.isPaid).toBe(false);
    expect(statusResult.currentBalance).toBe(0.002);
  });

  it('should verify payment status as EXPIRED when timeout reached without sufficient balance', async () => {
    const customBalanceFetcher = vi.fn().mockResolvedValue(0);

    const neopay = new NeoPayEngine({
      keys: { BTC: { xpub: TEST_VALID_XPUB } },
      options: { customBalanceFetcher },
    });

    const twoHoursAgo = new Date(Date.now() - 121 * 60 * 1000);

    const statusResult = await neopay.verifyPaymentStatus({
      coin: 'BTC',
      address: 'bc1qtestaddress',
      expectedCryptoAmount: 0.005,
      createdAt: twoHoursAgo,
      expirationMinutes: 120,
    });

    expect(statusResult.status).toBe('EXPIRED');
    expect(statusResult.isPaid).toBe(false);
  });

  it('should derive TRON address starting with T', async () => {
    const neopay = new NeoPayEngine({
      keys: { USDT_TRON: { xpub: TEST_VALID_XPUB } },
    });

    const driver = neopay.getDriver('USDT_TRON');
    const address = await driver.deriveAddress(1, { xpub: TEST_VALID_XPUB });

    expect(address.startsWith('T')).toBe(true);
    expect(driver.getExplorerUrl(address)).toContain('tronscan.org');
  });

  it('should derive Litecoin address starting with ltc1q', async () => {
    const neopay = new NeoPayEngine({
      keys: { LTC: { xpub: TEST_VALID_XPUB } },
    });

    const driver = neopay.getDriver('LTC');
    const address = await driver.deriveAddress(0, { xpub: TEST_VALID_XPUB });

    expect(address.startsWith('ltc1q')).toBe(true);
    expect(driver.getExplorerUrl(address)).toContain('litecoinspace.org');
  });

  it('should throw an Error if external price providers fail and no custom price provider is supplied', async () => {
    const failingFetch = vi.fn().mockRejectedValue(new Error('Network error'));

    const neopay = new NeoPayEngine({
      keys: { BTC: { xpub: TEST_VALID_XPUB } },
      options: { customFetch: failingFetch },
    });

    await expect(
      neopay.createPaymentRequest({
        coin: 'BTC',
        index: 1,
        fiatAmount: 100,
        fiatCurrency: 'TRY',
      })
    ).rejects.toThrowError(/Failed to fetch live exchange rate/);
  });

  it('should support coin-specific customBalanceFetchers map', async () => {
    const btcFetcher = vi.fn().mockResolvedValue(0.005);
    const ltcFetcher = vi.fn().mockResolvedValue(1.5);

    const neopay = new NeoPayEngine({
      keys: { BTC: { xpub: TEST_VALID_XPUB }, LTC: { xpub: TEST_VALID_XPUB } },
      options: {
        customBalanceFetchers: {
          BTC: btcFetcher,
          LTC: ltcFetcher,
        },
      },
    });

    const btcResult = await neopay.verifyPaymentStatus({
      coin: 'BTC',
      address: 'bc1qtestbtc',
      expectedCryptoAmount: 0.005,
      createdAt: new Date(),
    });

    const ltcResult = await neopay.verifyPaymentStatus({
      coin: 'LTC',
      address: 'ltc1qtestltc',
      expectedCryptoAmount: 1.5,
      createdAt: new Date(),
    });

    expect(btcFetcher).toHaveBeenCalledWith('BTC', 'bc1qtestbtc', { minConfirmations: 1, network: 'mainnet' });
    expect(ltcFetcher).toHaveBeenCalledWith('LTC', 'ltc1qtestltc', { minConfirmations: 1, network: 'mainnet' });
    expect(btcResult.status).toBe('PAID');
    expect(ltcResult.status).toBe('PAID');
  });

  it('should strictly require 100% payment by default when tolerance is not configured', async () => {
    const customBalanceFetcher = vi.fn().mockResolvedValue(0.00499); // 99.8% paid, missing 0.00001 BTC

    const neopay = new NeoPayEngine({
      keys: { BTC: { xpub: TEST_VALID_XPUB } },
      options: { customBalanceFetcher },
    });

    const statusResult = await neopay.verifyPaymentStatus({
      coin: 'BTC',
      address: 'bc1qtestaddress',
      expectedCryptoAmount: 0.005,
      createdAt: new Date(),
    });

    // Default 0% tolerance means 0.00499 is NOT paid, but PARTIALLY_PAID
    expect(statusResult.status).toBe('PARTIALLY_PAID');
    expect(statusResult.isPaid).toBe(false);
  });

  it('should not expire payments automatically unless expirationMinutes is explicitly configured', async () => {
    const customBalanceFetcher = vi.fn().mockResolvedValue(0);

    const neopay = new NeoPayEngine({
      keys: { BTC: { xpub: TEST_VALID_XPUB } },
      options: { customBalanceFetcher },
    });

    const threeDaysAgo = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000);

    const statusResult = await neopay.verifyPaymentStatus({
      coin: 'BTC',
      address: 'bc1qtestaddress',
      expectedCryptoAmount: 0.005,
      createdAt: threeDaysAgo,
      // expirationMinutes not specified!
    });

    // Stays PENDING, never automatically EXPIRED
    expect(statusResult.status).toBe('PENDING');
    expect(statusResult.isPaid).toBe(false);
  });

  it('should support testnet mode for BTC and LTC address derivation and explorer URLs', async () => {
    const testnetRootNode = bip32.fromSeed(seed, bitcoin.networks.testnet);
    const TEST_VALID_TPUB = testnetRootNode.neutered().toBase58();

    const neopay = new NeoPayEngine({
      keys: {
        BTC: { tpub: TEST_VALID_TPUB },
        LTC: { tpub: TEST_VALID_TPUB },
        USDT_TRON: { xpub: TEST_VALID_XPUB },
      },
      options: {
        network: 'testnet',
      },
    });

    const btcDriver = neopay.getDriver('BTC');
    const btcAddress = await btcDriver.deriveAddress(0, { tpub: TEST_VALID_TPUB }, { network: 'testnet' });
    expect(btcAddress.startsWith('tb1q')).toBe(true);
    expect(btcDriver.getExplorerUrl(btcAddress, { network: 'testnet' })).toContain('mempool.space/testnet');

    const ltcDriver = neopay.getDriver('LTC');
    const ltcAddress = await ltcDriver.deriveAddress(0, { tpub: TEST_VALID_TPUB }, { network: 'testnet' });
    expect(ltcAddress.startsWith('tltc1q')).toBe(true);
    expect(ltcDriver.getExplorerUrl(ltcAddress, { network: 'testnet' })).toContain('litecoinspace.org/testnet');

    const tronDriver = neopay.getDriver('USDT_TRON');
    const tronAddress = await tronDriver.deriveAddress(0, { xpub: TEST_VALID_XPUB }, { network: 'testnet' });
    expect(tronDriver.getExplorerUrl(tronAddress, { network: 'testnet' })).toContain('nile.tronscan.org');
  });

  it('should derive Dogecoin P2PKH address starting with D', async () => {
    const neopay = new NeoPayEngine({
      keys: { DOGE: { xpub: TEST_VALID_XPUB } },
    });

    const driver = neopay.getDriver('DOGE');
    const address = await driver.deriveAddress(0, { xpub: TEST_VALID_XPUB });

    expect(address.startsWith('D')).toBe(true);
    expect(driver.getExplorerUrl(address)).toContain('dogechain.info');
  });
});
