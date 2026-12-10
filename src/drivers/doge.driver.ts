import { bs58check } from '../utils/bs58check.js';
import { BIP32Factory } from 'bip32';
import * as ecc from 'tiny-secp256k1';
import * as bitcoin from 'bitcoinjs-lib';
import { BaseCryptoDriver, DEFAULT_MIN_CONFIRMATIONS } from './base.driver.js';
import { CryptoType, NeoPayOptions, SingleKeyConfig } from '../types/index.js';
import { NeoPayConfigError } from '../errors.js';
import { parseExtendedPublicKey } from '../utils/keys.js';
import { fetchBlockcypherReceived } from '../providers/blockcypher.js';
import { BalanceSource } from '../utils/balance.js';
import { field, fetchJson, toFiniteNumber, toNonNegativeNumber } from '../utils/json.js';

const bip32 = BIP32Factory(ecc);

export const SATOSHIS_PER_DOGE = 100_000_000;

export const DOGECOIN_MAINNET_NETWORK: bitcoin.Network = {
  messagePrefix: '\x19Dogecoin Signed Message:\n',
  bech32: 'doge',
  bip32: { public: 0x0488b21e, private: 0x0488ade4 },
  pubKeyHash: 0x1e, // 30 decimal -> P2PKH addresses starting with 'D'
  scriptHash: 0x16,
  wif: 0x9e,
};

export const DOGECOIN_TESTNET_NETWORK: bitcoin.Network = {
  messagePrefix: '\x19Dogecoin Signed Message:\n',
  bech32: 'tdoge',
  bip32: { public: 0x043587cf, private: 0x04358394 },
  pubKeyHash: 0x71, // 113 decimal -> P2PKH testnet addresses starting with 'n' or 'm'
  scriptHash: 0xc4,
  wif: 0xf1,
};

export const BLOCKCYPHER_DOGE_API_BASE_URL = 'https://api.blockcypher.com/v1/doge/main/addrs';
export const DOGECHAIN_API_BASE_URL = 'https://dogechain.info/api/v1/address/balance';
export const DOGECHAIN_RECEIVED_API_BASE_URL = 'https://dogechain.info/api/v1/address/received';

export const DOGE_MAINNET_EXPLORER_BASE_URL = 'https://dogechain.info/address';
export const DOGE_TESTNET_EXPLORER_BASE_URL = 'https://sochain.com/address/DOGETEST';

const XPUB_VERSION = '0488b21e';
const TPUB_VERSION = '043587cf';
/** Mainnet versions accepted for DOGE: xpub, dgub (Dogecoin Core) and zpub. */
const DOGE_MAINNET_KEY_VERSIONS: ReadonlySet<string> = new Set([XPUB_VERSION, '02facafd', '04b24746']);

/**
 * Re-labels a mainnet DOGE extended public key (xpub, dgub, zpub) as an xpub, which the bip32
 * library reads; a tpub is returned as is. Anything else throws NeoPayConfigError.
 */
export function normalizeDogeXpub(extendedPublicKey: string): string {
  const trimmed = extendedPublicKey.trim();
  let payload: Uint8Array;
  try {
    payload = bs58check.decode(trimmed);
  } catch {
    throw new NeoPayConfigError('[NeoPay DogeDriver] The DOGE key is not a valid extended public key.');
  }
  const version = Buffer.from(payload.subarray(0, 4)).toString('hex');
  if (version === TPUB_VERSION) {
    return trimmed;
  }
  if (!DOGE_MAINNET_KEY_VERSIONS.has(version)) {
    throw new NeoPayConfigError(
      `[NeoPay DogeDriver] Unsupported DOGE extended key version 0x${version}; pass an extended public key (xpub, dgub, zpub or tpub).`
    );
  }
  return bs58check.encode(Buffer.concat([Buffer.from(XPUB_VERSION, 'hex'), payload.subarray(4)]));
}

export class DogeDriver extends BaseCryptoDriver {
  public readonly cryptoType: CryptoType = 'DOGE';
  public readonly decimals: number = 8;
  protected readonly coinGeckoId: string = 'dogecoin';
  protected readonly binanceBaseAsset: string = 'DOGE';

  public deriveAddress(index: number, keyConfig?: SingleKeyConfig, options?: NeoPayOptions): string {
    const rawKey = keyConfig?.xpub || keyConfig?.dgub || keyConfig?.zpub || keyConfig?.tpub;
    if (!rawKey) {
      throw new NeoPayConfigError('[NeoPay DogeDriver] Missing extended public key (xpub/dgub/tpub) in DOGE key configuration.');
    }

    const normalizedKey = normalizeDogeXpub(rawKey);
    const isTestnetKey = normalizedKey.startsWith('tpub');
    if (options?.network === 'testnet' && !isTestnetKey) {
      throw new NeoPayConfigError(
        '[NeoPay DogeDriver] A mainnet DOGE key (xpub, dgub, zpub) cannot derive testnet addresses; pass a tpub, or use network mainnet.'
      );
    }
    const isTestnet = options?.network === 'testnet' || isTestnetKey;
    const network = isTestnet ? DOGECOIN_TESTNET_NETWORK : DOGECOIN_MAINNET_NETWORK;

    const node = parseExtendedPublicKey('DogeDriver', 'DOGE', () => bip32.fromBase58(normalizedKey, network));
    const childNode = node.derivePath(`0/${index}`);

    const payment = bitcoin.payments.p2pkh({
      pubkey: childNode.publicKey,
      network,
    });

    if (!payment.address) {
      throw new Error(`[NeoPay DogeDriver] Failed to derive Dogecoin P2PKH address at index ${index}`);
    }

    return payment.address;
  }

  public getExplorerUrl(address: string, options?: NeoPayOptions): string {
    const isTestnet = options?.network === 'testnet' || address.startsWith('n') || address.startsWith('m');
    const baseUrl = isTestnet ? DOGE_TESTNET_EXPLORER_BASE_URL : DOGE_MAINNET_EXPLORER_BASE_URL;
    return `${baseUrl}/${address}`;
  }

  protected override get balanceFetcherKeys(): readonly string[] {
    return ['DOGE', 'DOGECOIN'];
  }

  public async fetchBalance(
    address: string,
    keyConfig?: SingleKeyConfig,
    options?: NeoPayOptions,
    minConfirmations: number = DEFAULT_MIN_CONFIRMATIONS
  ): Promise<number> {
    // Both default providers report only "confirmed" and "unconfirmed", so deeper thresholds need a custom fetcher.
    const providers: BalanceSource[] =
      minConfirmations > 1
        ? []
        : [
            {
              name: 'Blockcypher',
              read: async () =>
                (await fetchBlockcypherReceived(
                  BLOCKCYPHER_DOGE_API_BASE_URL,
                  address,
                  minConfirmations,
                  options,
                  keyConfig?.apiKey
                )) / SATOSHIS_PER_DOGE,
            },
            {
              // `received` is the confirmed total received (it matches Blockcypher's total_received);
              // the balance endpoint is used only for its pending incoming amount.
              name: 'Dogechain',
              read: async () => {
                const encoded = encodeURIComponent(address);
                const receivedData = await fetchJson(`${DOGECHAIN_RECEIVED_API_BASE_URL}/${encoded}`, options);
                const received = toNonNegativeNumber(field(receivedData, 'received'), 'Dogechain received');
                let unconfirmed = 0;
                if (minConfirmations === 0) {
                  const balanceData = await fetchJson(`${DOGECHAIN_API_BASE_URL}/${encoded}`, options);
                  unconfirmed = toFiniteNumber(field(balanceData, 'unconfirmed'), 'Dogechain unconfirmed');
                }
                const total = received + Math.max(0, unconfirmed);
                return Math.round(total * SATOSHIS_PER_DOGE) / SATOSHIS_PER_DOGE;
              },
            },
          ];

    return this.readBalance(
      address,
      options,
      minConfirmations,
      providers,
      'the default DOGE providers can only check 0 or 1 confirmations; pass customBalanceFetchers.DOGE to require more'
    );
  }
}
