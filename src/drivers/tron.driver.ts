import { BIP32Factory } from 'bip32';
import * as ecc from 'tiny-secp256k1';
import { bs58check } from '../utils/bs58check.js';
import { keccak_256 } from '@noble/hashes/sha3';
import { NeoPayConfigError } from '../errors.js';
import { parseExtendedPublicKey } from '../utils/keys.js';
import { BaseCryptoDriver, DEFAULT_MIN_CONFIRMATIONS } from './base.driver.js';
import { CryptoType, NeoPayOptions, SingleKeyConfig } from '../types/index.js';
import { field, fetchJson } from '../utils/json.js';

const bip32 = BIP32Factory(ecc);

export const TRONGRID_MAINNET_HOST = 'https://api.trongrid.io';
export const TRONGRID_TESTNET_HOST = 'https://nile.trongrid.io';

export const TRONSCAN_MAINNET_EXPLORER_BASE_URL = 'https://tronscan.org/#/address';
export const TRONSCAN_TESTNET_EXPLORER_BASE_URL = 'https://nile.tronscan.org/#/address';

export const USDT_TRC20_MAINNET_CONTRACT_ADDRESS = 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t';
export const USDT_TRC20_TESTNET_CONTRACT_ADDRESS = 'TXYZopYRdj2D9XRtbG411XZZ3kM5VkAeBf'; // TRON Nile Testnet USDT

export const TRON_USDT_SUN_PER_TOKEN = 1_000_000;
const TRONGRID_PAGE_LIMIT = 200;
const TRONGRID_MAX_PAGES = 20;

/** Version byte of every TRON mainnet and testnet address. */
const TRON_ADDRESS_PREFIX = 0x41;

export class TronDriver extends BaseCryptoDriver {
  public readonly cryptoType: CryptoType = 'USDT_TRON';
  public readonly decimals: number = 2;
  protected readonly coinGeckoId: string = 'tether';
  protected readonly binanceBaseAsset: string = 'USDT';

  public deriveAddress(index: number, keyConfig?: SingleKeyConfig, options?: NeoPayOptions): string {
    const rawKey = keyConfig?.xpub;
    if (!rawKey) {
      throw new NeoPayConfigError('[NeoPay TronDriver] Missing xpub in TRON key configuration.');
    }

    const cleanKey = rawKey.trim();
    const node = parseExtendedPublicKey('TronDriver', 'TRON', () => bip32.fromBase58(cleanKey));
    const childNode = node.derivePath(`0/${index}`);

    const uncompressedPubKey = ecc.pointCompress(childNode.publicKey, false);
    if (!uncompressedPubKey) {
      throw new Error(`[NeoPay TronDriver] Failed to uncompress public key at index ${index}`);
    }

    // TRON address: 0x41 + the last 20 bytes of keccak-256 over the 64-byte public key (no 0x04 prefix).
    const hash = keccak_256(uncompressedPubKey.subarray(1));
    const payload = new Uint8Array(21);
    payload[0] = TRON_ADDRESS_PREFIX;
    payload.set(hash.subarray(12), 1);
    return bs58check.encode(payload);
  }

  public getExplorerUrl(address: string, options?: NeoPayOptions): string {
    const isTestnet = options?.network === 'testnet';
    const baseUrl = isTestnet ? TRONSCAN_TESTNET_EXPLORER_BASE_URL : TRONSCAN_MAINNET_EXPLORER_BASE_URL;
    return `${baseUrl}/${address}`;
  }

  protected override get balanceFetcherKeys(): readonly string[] {
    return ['USDT_TRON', 'USDT', 'TRON'];
  }

  public async fetchBalance(
    address: string,
    keyConfig?: SingleKeyConfig,
    options?: NeoPayOptions,
    minConfirmations: number = DEFAULT_MIN_CONFIRMATIONS
  ): Promise<number> {
    const trimmed = address.trim();
    // TronGrid needs a valid base58 address; a custom fetcher may still serve one it cannot read.
    const providers = isTronAddress(trimmed)
      ? [{ name: 'TronGrid', read: () => this.readUsdtReceived(trimmed, keyConfig, options, minConfirmations) }]
      : [];
    return this.readBalance(
      trimmed,
      options,
      minConfirmations,
      providers,
      `not a valid TRON address (${address}), and no custom balance fetcher is configured`
    );
  }

  /**
   * Total USDT ever transferred to `address`, from TronGrid's TRC-20 transfer history, through
   * customFetch like every other request. From 1 confirmation up only confirmed transfers count;
   * TronGrid's "confirmed" trails the chain head by about a minute, which is TRON's solidification.
   */
  private async readUsdtReceived(
    address: string,
    keyConfig: SingleKeyConfig | undefined,
    options: NeoPayOptions | undefined,
    minConfirmations: number
  ): Promise<number> {
    const isTestnet = options?.network === 'testnet';
    const host = isTestnet ? TRONGRID_TESTNET_HOST : TRONGRID_MAINNET_HOST;
    const contractAddress = isTestnet ? USDT_TRC20_TESTNET_CONTRACT_ADDRESS : USDT_TRC20_MAINNET_CONTRACT_ADDRESS;
    const headers: Record<string, string> = {};
    if (keyConfig?.apiKey) {
      headers['TRON-PRO-API-KEY'] = keyConfig.apiKey.trim();
    }

    let received = 0n;
    let fingerprint: string | undefined;
    for (let page = 0; page < TRONGRID_MAX_PAGES; page++) {
      const query = new URLSearchParams({
        only_to: 'true',
        contract_address: contractAddress,
        limit: String(TRONGRID_PAGE_LIMIT),
      });
      if (minConfirmations >= 1) query.set('only_confirmed', 'true');
      if (fingerprint) query.set('fingerprint', fingerprint);

      const data = await fetchJson(
        `${host}/v1/accounts/${encodeURIComponent(address)}/transactions/trc20?${query.toString()}`,
        options,
        { headers }
      );
      // TronGrid answers rate limits with HTTP 200 and an { Error } body.
      if (field(data, 'success') !== true) {
        const reason = field(data, 'Error');
        throw new Error(`TronGrid error: ${typeof reason === 'string' ? reason : 'success is not true'}`);
      }
      const transfers = field(data, 'data');
      if (!Array.isArray(transfers)) throw new Error('unexpected TronGrid data');

      for (const transfer of transfers) {
        if (field(transfer, 'type') !== 'Transfer' || field(transfer, 'to') !== address) continue;
        if (field(field(transfer, 'token_info'), 'address') !== contractAddress) continue;
        const value = field(transfer, 'value');
        if (typeof value !== 'string' || !/^\d+$/.test(value)) throw new Error('unexpected TRC-20 transfer value');
        received += BigInt(value);
      }

      const next = field(field(data, 'meta'), 'fingerprint');
      if (transfers.length < TRONGRID_PAGE_LIMIT || typeof next !== 'string' || next === '') {
        return Number(received) / TRON_USDT_SUN_PER_TOKEN;
      }
      fingerprint = next;
    }
    throw new Error(
      `more than ${TRONGRID_PAGE_LIMIT * TRONGRID_MAX_PAGES} USDT transfers; use a custom balance fetcher`
    );
  }
}

export function isTronAddress(address: string): boolean {
  try {
    const bytes = bs58check.decode(address);
    return bytes.length === 21 && bytes[0] === TRON_ADDRESS_PREFIX;
  } catch {
    return false;
  }
}
