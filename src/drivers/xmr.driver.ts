import { BaseCryptoDriver, DEFAULT_MIN_CONFIRMATIONS } from './base.driver.js';
import { CryptoType, NeoPayOptions, SingleKeyConfig } from '../types/index.js';
import { NeoPayConfigError } from '../errors.js';

export const XMR_MAINNET_EXPLORER_BASE_URL = 'https://xmrchain.net/search?value=';
export const XMR_TESTNET_EXPLORER_BASE_URL = 'https://testnet.xmrchain.net/search?value=';
export const XMR_STAGENET_EXPLORER_BASE_URL = 'https://stagenet.xmrchain.net/search?value=';
export const XMR_DEFAULT_ACCOUNT_INDEX = 0;

type XmrNetwork = 'mainnet' | 'testnet' | 'stagenet';

/**
 * The network of a Monero address, from its first character: standard addresses start with
 * 4 (mainnet), 9 or A (testnet), 5 (stagenet); subaddresses with 8, B and 7.
 */
function xmrNetworkOf(address: string): XmrNetwork | undefined {
  const first = address[0];
  if (first === '4' || first === '8') return 'mainnet';
  if (first === '9' || first === 'A' || first === 'B') return 'testnet';
  if (first === '5' || first === '7') return 'stagenet';
  return undefined;
}

/** monero-ts (about half of the SDK's load time) is loaded on the first XMR derivation, not on import. */
async function loadMonero() {
  return import('monero-ts');
}

const EXPLORER_BASE_URL: Record<XmrNetwork, string> = {
  mainnet: XMR_MAINNET_EXPLORER_BASE_URL,
  testnet: XMR_TESTNET_EXPLORER_BASE_URL,
  stagenet: XMR_STAGENET_EXPLORER_BASE_URL,
};

export class XmrDriver extends BaseCryptoDriver {
  public readonly cryptoType: CryptoType = 'XMR';
  public readonly decimals: number = 12;
  protected readonly coinGeckoId: string = 'monero';
  protected readonly binanceBaseAsset: string = 'XMR';

  /**
   * Subaddress `index` of account 0. `network: 'testnet'` accepts testnet and stagenet wallets; which
   * one is read from the primary address. Index 0 is refused: it is the primary address itself.
   */
  public async deriveAddress(index: number, keyConfig?: SingleKeyConfig, options?: NeoPayOptions): Promise<string> {
    const primaryAddress = keyConfig?.primaryAddress?.trim();
    const privateViewKey = keyConfig?.privateViewKey?.trim();
    if (!primaryAddress || !privateViewKey) {
      throw new NeoPayConfigError('[NeoPay XmrDriver] Missing primaryAddress or privateViewKey in XMR key configuration.');
    }
    if (index === 0) {
      throw new NeoPayConfigError(
        '[NeoPay XmrDriver] XMR index 0 is the primary address, which the wallet also uses for change and other ' +
          'payments; start XMR order indexes at 1.'
      );
    }

    if ('8B7'.includes(primaryAddress[0] ?? '')) {
      throw new NeoPayConfigError(
        "[NeoPay XmrDriver] The XMR primaryAddress is a subaddress; pass the wallet's primary address (4…, 9…/A…, 5…)."
      );
    }
    const walletNetwork = xmrNetworkOf(primaryAddress);
    if (!walletNetwork) {
      throw new NeoPayConfigError(`[NeoPay XmrDriver] Not a Monero primary address: ${primaryAddress}`);
    }
    const network = options?.network ?? 'mainnet';
    if ((network === 'mainnet') !== (walletNetwork === 'mainnet')) {
      throw new NeoPayConfigError(
        `[NeoPay XmrDriver] The XMR primaryAddress is a ${walletNetwork} address, but network is ${network}.`
      );
    }

    const { createWalletKeys, MoneroNetworkType } = await loadMonero();
    const networkType = {
      mainnet: MoneroNetworkType.MAINNET,
      testnet: MoneroNetworkType.TESTNET,
      stagenet: MoneroNetworkType.STAGENET,
    }[walletNetwork];
    let walletKeys;
    try {
      walletKeys = await createWalletKeys({
        networkType,
        primaryAddress,
        privateViewKey,
      });
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      throw new NeoPayConfigError(`[NeoPay XmrDriver] Invalid XMR primaryAddress or privateViewKey: ${reason}`);
    }
    return await walletKeys.getAddress(XMR_DEFAULT_ACCOUNT_INDEX, index);
  }

  public getExplorerUrl(address: string, options?: NeoPayOptions): string {
    const network = xmrNetworkOf(address) ?? (options?.network === 'testnet' ? 'stagenet' : 'mainnet');
    return `${EXPLORER_BASE_URL[network]}${address}`;
  }

  public async fetchBalance(
    address: string,
    _keyConfig?: SingleKeyConfig,
    options?: NeoPayOptions,
    minConfirmations: number = DEFAULT_MIN_CONFIRMATIONS
  ): Promise<number> {
    // Reading a subaddress balance needs a view-key wallet scan, which this SDK does not run itself.
    return this.readBalance(
      address,
      options,
      minConfirmations,
      [],
      'XMR has no built-in balance source; pass customBalanceFetchers.XMR, for example one backed by a view-only monero-wallet-rpc'
    );
  }
}
