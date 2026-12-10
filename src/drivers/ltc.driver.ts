import { BIP32Factory } from 'bip32';
import * as ecc from 'tiny-secp256k1';
import * as bitcoin from 'bitcoinjs-lib';
import { BaseCryptoDriver, DEFAULT_MIN_CONFIRMATIONS } from './base.driver.js';
import { CryptoType, NeoPayOptions, SingleKeyConfig } from '../types/index.js';
import { fetchEsploraReceived } from '../providers/esplora.js';
import { normalizeAddress } from '../utils/address.js';
import { fetchBlockcypherReceived } from '../providers/blockcypher.js';
import { BalanceSource } from '../utils/balance.js';
import { NeoPayConfigError } from '../errors.js';
import { parseExtendedPublicKey } from '../utils/keys.js';

const bip32 = BIP32Factory(ecc);

export const LITOSHIS_PER_LITECOIN = 100_000_000;
export const LTC_SPACE_API_BASE_URL = 'https://litecoinspace.org/api';
export const LTC_SPACE_TESTNET_API_BASE_URL = 'https://litecoinspace.org/testnet/api';
export const LTC_SPACE_EXPLORER_BASE_URL = 'https://litecoinspace.org/address';
export const LTC_SPACE_TESTNET_EXPLORER_BASE_URL = 'https://litecoinspace.org/testnet/address';
export const BLOCKCYPHER_LTC_API_BASE_URL = 'https://api.blockcypher.com/v1/ltc/main/addrs';

export const LTC_ZPUB_PUBLIC_VERSION = 0x04b24746;
export const LTC_ZPUB_PRIVATE_VERSION = 0x04b24588;
export const LTC_LTPUB_PUBLIC_VERSION = 0x019da462;
export const LTC_LTPUB_PRIVATE_VERSION = 0x019d9fed;

export const litecoinMainnetNetwork: bitcoin.Network = {
  messagePrefix: '\x19Litecoin Signed Message:\n',
  bech32: 'ltc',
  bip32: { public: 0x0488b21e, private: 0x0488ade4 },
  pubKeyHash: 0x30,
  scriptHash: 0x50,
  wif: 0xb0,
};

export const litecoinTestnetNetwork: bitcoin.Network = {
  messagePrefix: '\x19Litecoin Signed Message:\n',
  bech32: 'tltc',
  bip32: { public: 0x043587cf, private: 0x04358394 },
  pubKeyHash: 0x6f,
  scriptHash: 0x3a,
  wif: 0xef,
};

export class LtcDriver extends BaseCryptoDriver {
  public readonly cryptoType: CryptoType = 'LTC';
  public readonly decimals: number = 8;
  protected readonly coinGeckoId: string = 'litecoin';
  protected readonly binanceBaseAsset: string = 'LTC';

  public deriveAddress(index: number, keyConfig?: SingleKeyConfig, options?: NeoPayOptions): string {
    const rawKey = keyConfig?.xpub || keyConfig?.zpub || keyConfig?.tpub;
    if (!rawKey) {
      throw new NeoPayConfigError('[NeoPay LtcDriver] Missing xpub, zpub, or tpub in LTC key configuration.');
    }

    const cleanKey = rawKey.trim();
    const lowerKey = cleanKey.toLowerCase();
    const isTestnet = options?.network === 'testnet' || lowerKey.startsWith('tpub') || lowerKey.startsWith('tltc');
    let network = isTestnet ? litecoinTestnetNetwork : litecoinMainnetNetwork;

    if (lowerKey.startsWith('zpub')) {
      network = {
        ...litecoinMainnetNetwork,
        bip32: { public: LTC_ZPUB_PUBLIC_VERSION, private: LTC_ZPUB_PRIVATE_VERSION },
      };
    } else if (cleanKey.startsWith('Ltub')) {
      network = {
        ...litecoinMainnetNetwork,
        bip32: { public: LTC_LTPUB_PUBLIC_VERSION, private: LTC_LTPUB_PRIVATE_VERSION },
      };
    }

    const node = parseExtendedPublicKey('LtcDriver', 'LTC', () => bip32.fromBase58(cleanKey, network));
    const childNode = node.derivePath(`0/${index}`);

    const payment = bitcoin.payments.p2wpkh({
      pubkey: childNode.publicKey,
      network,
    });

    if (!payment.address) {
      throw new Error(`[NeoPay LtcDriver] Failed to derive LTC Native SegWit address at index ${index}`);
    }

    return payment.address;
  }

  public getExplorerUrl(address: string, options?: NeoPayOptions): string {
    const isTestnet = options?.network === 'testnet' || address.startsWith('tltc1q');
    const baseUrl = isTestnet ? LTC_SPACE_TESTNET_EXPLORER_BASE_URL : LTC_SPACE_EXPLORER_BASE_URL;
    return `${baseUrl}/${address}`;
  }

  public async fetchBalance(
    rawAddress: string,
    _keyConfig?: SingleKeyConfig,
    options?: NeoPayOptions,
    minConfirmations: number = DEFAULT_MIN_CONFIRMATIONS
  ): Promise<number> {
    const address = normalizeAddress(rawAddress);
    const isTestnet = options?.network === 'testnet' || address.startsWith('tltc1q');
    const apiBase = isTestnet ? LTC_SPACE_TESTNET_API_BASE_URL : LTC_SPACE_API_BASE_URL;

    const providers: BalanceSource[] = [
      {
        name: 'litecoinspace.org',
        read: async () =>
          (await fetchEsploraReceived(apiBase, address, minConfirmations, options)) / LITOSHIS_PER_LITECOIN,
      },
    ];
    // Blockcypher only serves mainnet here, and its balance endpoint cannot check deeper thresholds.
    if (!isTestnet && minConfirmations <= 1) {
      providers.push({
        name: 'Blockcypher',
        read: async () =>
          (await fetchBlockcypherReceived(BLOCKCYPHER_LTC_API_BASE_URL, address, minConfirmations, options)) /
          LITOSHIS_PER_LITECOIN,
      });
    }
    return this.readBalance(address, options, minConfirmations, providers);
  }
}
