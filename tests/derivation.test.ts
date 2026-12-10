import { describe, it, expect, beforeAll } from 'vitest';
import { BIP32Factory } from 'bip32';
import * as ecc from 'tiny-secp256k1';
import bs58check from 'bs58check';
import { createWalletKeys, MoneroNetworkType } from 'monero-ts';
import { BtcDriver, DogeDriver, LtcDriver, NeoPayConfigError, TronDriver, XmrDriver } from '../src/index.js';

const bip32 = BIP32Factory(ecc);
const MASTER = bip32.fromSeed(Buffer.from('000102030405060708090a0b0c0d0e0f', 'hex'));
const XPUB = MASTER.neutered().toBase58();
/** Re-encodes an extended key with other version bytes, the way wallets export Ltub, dgub and the like. */
const withVersion = (key: string, versionHex: string) =>
  bs58check.encode(Buffer.concat([Buffer.from(versionHex, 'hex'), Buffer.from(bs58check.decode(key)).subarray(4)]));

describe('TRON address derivation', () => {
  // Produced by TronWeb 6.5.2 (computeAddress + getBase58CheckAddress) before it was removed;
  // a keccak-256 implementation matched TronWeb on 1,500 indexes across three keys.
  const BIP44_TRON_XPUB = MASTER.derivePath("m/44'/195'/0'").neutered().toBase58();
  it.each([
    [0, 'TFQBxYkiAo4Ga453M9GcxWHFdMGjjs1LBN'],
    [1, 'TH97gRcyeyFLm6Hvo8U559yDGShtj52QCy'],
    [2, 'TUUrXCVJG1egk1iGURq4CUbLa9P2Liz8PX'],
    [2 ** 31 - 1, 'TGDrkANRq5kEKibdSpe5cRHjChCPNwLmjw'],
  ])('derives index %i like TronWeb', (index, expected) => {
    expect(new TronDriver().deriveAddress(index, { xpub: BIP44_TRON_XPUB })).toBe(expected);
  });
});

describe('LTC extended keys', () => {
  const ltc = new LtcDriver();
  const FROM_XPUB = 'ltc1qp5wfcq48h6d63wyy9qz0awtpfqwwv4smemql0j';

  it('accepts an Ltub key and derives the same address as the xpub of the same node', () => {
    const ltub = withVersion(XPUB, '019da462');
    expect(ltub.startsWith('Ltub')).toBe(true);
    expect(ltc.deriveAddress(0, { xpub: ltub })).toBe(FROM_XPUB);
  });

  it('accepts a zpub key', () => {
    expect(ltc.deriveAddress(0, { zpub: withVersion(XPUB, '04b24746') })).toBe(FROM_XPUB);
  });
});

describe('DOGE extended keys', () => {
  const doge = new DogeDriver();
  const FROM_XPUB = doge.deriveAddress(0, { xpub: XPUB });

  it('accepts a dgub key and derives the same address as the xpub of the same node', () => {
    const dgub = withVersion(XPUB, '02facafd');
    expect(dgub.startsWith('dgub')).toBe(true);
    expect(FROM_XPUB.startsWith('D')).toBe(true);
    expect(doge.deriveAddress(0, { dgub })).toBe(FROM_XPUB);
  });

  it('derives testnet addresses from a tpub', () => {
    expect(doge.deriveAddress(0, { tpub: withVersion(XPUB, '043587cf') }, { network: 'testnet' })).toMatch(/^[nm]/);
  });

  it('explains that a mainnet key cannot derive testnet addresses', () => {
    expect(() => doge.deriveAddress(0, { dgub: withVersion(XPUB, '02facafd') }, { network: 'testnet' })).toThrow(/mainnet DOGE key/);
    expect(() => doge.deriveAddress(0, { xpub: XPUB }, { network: 'testnet' })).toThrow(NeoPayConfigError);
  });

  it('rejects a key that is not an extended key, or has another coin\'s version', () => {
    expect(() => doge.deriveAddress(0, { xpub: 'not-a-key' })).toThrow(NeoPayConfigError);
    expect(() => doge.deriveAddress(0, { xpub: withVersion(XPUB, '019da462') })).toThrow(/unsupported/i);
  });
});

describe('invalid and private keys are configuration errors', () => {
  const XPRV = MASTER.toBase58();
  it.each([
    ['BTC', (key: string) => new BtcDriver().deriveAddress(0, { xpub: key })],
    ['LTC', (key: string) => new LtcDriver().deriveAddress(0, { xpub: key })],
    ['USDT_TRON', (key: string) => new TronDriver().deriveAddress(0, { xpub: key })],
    ['DOGE', (key: string) => new DogeDriver().deriveAddress(0, { xpub: key })],
  ])('%s', (_coin, derive) => {
    expect(() => derive('garbage')).toThrow(NeoPayConfigError);
    expect(() => derive(XPUB.slice(0, -1) + (XPUB.endsWith('8') ? '9' : '8'))).toThrow(NeoPayConfigError);
    expect(() => derive(XPRV)).toThrow(NeoPayConfigError);
    expect(() => derive(XPRV)).toThrow(/public/);
  });

  it('a BTC tpub on mainnet keeps working through the testnet branch', () => {
    expect(new BtcDriver().deriveAddress(0, { tpub: withVersion(XPUB, '043587cf') })).toMatch(/^tb1q/);
  });
});

describe('missing keys are configuration errors', () => {
  it.each([
    ['BTC', () => new BtcDriver().deriveAddress(0, {})],
    ['LTC', () => new LtcDriver().deriveAddress(0, {})],
    ['DOGE', () => new DogeDriver().deriveAddress(0, {})],
    ['USDT_TRON', () => new TronDriver().deriveAddress(0, {})],
  ])('%s', (_coin, derive) => {
    expect(derive).toThrow(NeoPayConfigError);
  });

  it('XMR', async () => {
    await expect(new XmrDriver().deriveAddress(1, {})).rejects.toBeInstanceOf(NeoPayConfigError);
  });
});

describe('XMR subaddresses', () => {
  const keys: Record<'mainnet' | 'testnet' | 'stagenet', { primaryAddress: string; privateViewKey: string }> = {} as never;
  beforeAll(async () => {
    for (const [name, type] of [
      ['mainnet', MoneroNetworkType.MAINNET],
      ['testnet', MoneroNetworkType.TESTNET],
      ['stagenet', MoneroNetworkType.STAGENET],
    ] as const) {
      const wallet = await createWalletKeys({ networkType: type });
      keys[name] = { primaryAddress: await wallet.getPrimaryAddress(), privateViewKey: await wallet.getPrivateViewKey() };
    }
  });
  const xmr = new XmrDriver();

  it('derives mainnet subaddresses (8…) and links them to xmrchain.net', async () => {
    const address = await xmr.deriveAddress(1, keys.mainnet);
    expect(address[0]).toBe('8');
    expect(xmr.getExplorerUrl(address)).toBe(`https://xmrchain.net/search?value=${address}`);
  });

  it('derives stagenet subaddresses (7…) on network testnet, with the stagenet explorer', async () => {
    const address = await xmr.deriveAddress(1, keys.stagenet, { network: 'testnet' });
    expect(address[0]).toBe('7');
    expect(xmr.getExplorerUrl(address, { network: 'testnet' })).toBe(`https://stagenet.xmrchain.net/search?value=${address}`);
  });

  it('derives testnet subaddresses (B…) on network testnet, with the testnet explorer', async () => {
    const address = await xmr.deriveAddress(1, keys.testnet, { network: 'testnet' });
    expect(address[0]).toBe('B');
    expect(xmr.getExplorerUrl(address, { network: 'testnet' })).toBe(`https://testnet.xmrchain.net/search?value=${address}`);
  });

  it('rejects a test-network wallet on mainnet and a mainnet wallet on testnet', async () => {
    await expect(xmr.deriveAddress(1, keys.stagenet)).rejects.toThrow(/stagenet.*mainnet/);
    await expect(xmr.deriveAddress(1, keys.mainnet, { network: 'testnet' })).rejects.toBeInstanceOf(NeoPayConfigError);
  });

  it('rejects a subaddress passed as the primary address', async () => {
    const subaddress = await xmr.deriveAddress(1, keys.mainnet);
    await expect(xmr.deriveAddress(1, { ...keys.mainnet, primaryAddress: subaddress })).rejects.toThrow(/is a subaddress/);
  });

  it('rejects index 0, which is the primary address itself', async () => {
    await expect(xmr.deriveAddress(0, keys.mainnet)).rejects.toThrow(/index 0 is the primary address/);
    await expect(xmr.deriveAddress(0, keys.mainnet)).rejects.toBeInstanceOf(NeoPayConfigError);
  });
});
