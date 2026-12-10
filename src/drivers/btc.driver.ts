import { BIP32Factory } from 'bip32';
import * as ecc from 'tiny-secp256k1';
import * as bitcoin from 'bitcoinjs-lib';
import { BaseCryptoDriver, DEFAULT_MIN_CONFIRMATIONS } from './base.driver.js';
import { CryptoType, NeoPayOptions, SingleKeyConfig } from '../types/index.js';
import { NeoPayConfigError } from '../errors.js';
import { parseExtendedPublicKey } from '../utils/keys.js';
import { fetchEsploraReceived } from '../providers/esplora.js';
import { normalizeAddress } from '../utils/address.js';

const bip32 = BIP32Factory(ecc);

export const BTC_ZPUB_PUBLIC_VERSION = 0x04b24746;
export const BTC_ZPUB_PRIVATE_VERSION = 0x04b24588;
export const BTC_VPUB_PUBLIC_VERSION = 0x045f1cf6;
export const BTC_VPUB_PRIVATE_VERSION = 0x045f18bc;

export const SATOSHIS_PER_BITCOIN = 100_000_000;
export const MEMPOOL_API_BASE_URL = 'https://mempool.space/api';
export const MEMPOOL_TESTNET_API_BASE_URL = 'https://mempool.space/testnet/api';
export const MEMPOOL_EXPLORER_BASE_URL = 'https://mempool.space/address';
export const MEMPOOL_TESTNET_EXPLORER_BASE_URL = 'https://mempool.space/testnet/address';

export class BtcDriver extends BaseCryptoDriver {
  public readonly cryptoType: CryptoType = 'BTC';
  public readonly decimals: number = 8;
  protected readonly coinGeckoId: string = 'bitcoin';
  protected readonly binanceBaseAsset: string = 'BTC';

  public deriveAddress(index: number, keyConfig?: SingleKeyConfig, options?: NeoPayOptions): string {
    const rawKey = keyConfig?.xpub || keyConfig?.zpub || keyConfig?.tpub || keyConfig?.vpub;
    if (!rawKey) {
      throw new NeoPayConfigError('[NeoPay BtcDriver] Missing extended public key (xpub/zpub/tpub/vpub) in BTC key configuration.');
    }

    const cleanKey = rawKey.trim();
    const isTestnet = options?.network === 'testnet' || cleanKey.startsWith('tpub') || cleanKey.startsWith('vpub');
    const btcNetwork = isTestnet ? bitcoin.networks.testnet : bitcoin.networks.bitcoin;

    let keyNetwork = btcNetwork;
    if (cleanKey.startsWith('zpub')) {
      keyNetwork = { ...bitcoin.networks.bitcoin, bip32: { public: BTC_ZPUB_PUBLIC_VERSION, private: BTC_ZPUB_PRIVATE_VERSION } };
    } else if (cleanKey.startsWith('vpub')) {
      keyNetwork = { ...bitcoin.networks.testnet, bip32: { public: BTC_VPUB_PUBLIC_VERSION, private: BTC_VPUB_PRIVATE_VERSION } };
    }
    const node = parseExtendedPublicKey('BtcDriver', 'BTC', () => bip32.fromBase58(cleanKey, keyNetwork));

    const childNode = node.derivePath(`0/${index}`);
    const payment = bitcoin.payments.p2wpkh({
      pubkey: childNode.publicKey,
      network: btcNetwork,
    });

    if (!payment.address) {
      throw new Error(`[NeoPay BtcDriver] Failed to derive BTC Native SegWit address at index ${index}`);
    }

    return payment.address;
  }

  public getExplorerUrl(address: string, options?: NeoPayOptions): string {
    const isTestnet = options?.network === 'testnet' || address.startsWith('tb1q');
    const baseUrl = isTestnet ? MEMPOOL_TESTNET_EXPLORER_BASE_URL : MEMPOOL_EXPLORER_BASE_URL;
    return `${baseUrl}/${address}`;
  }

  public async fetchBalance(
    rawAddress: string,
    _keyConfig?: SingleKeyConfig,
    options?: NeoPayOptions,
    minConfirmations: number = DEFAULT_MIN_CONFIRMATIONS
  ): Promise<number> {
    const address = normalizeAddress(rawAddress);
    const isTestnet = options?.network === 'testnet' || address.startsWith('tb1q');
    const apiBase = isTestnet ? MEMPOOL_TESTNET_API_BASE_URL : MEMPOOL_API_BASE_URL;

    return this.readBalance(address, options, minConfirmations, [
      {
        name: 'mempool.space',
        read: async () =>
          (await fetchEsploraReceived(apiBase, address, minConfirmations, options)) / SATOSHIS_PER_BITCOIN,
      },
    ]);
  }
}
