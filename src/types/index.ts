export type CryptoType = 'BTC' | 'USDT_TRON' | 'LTC' | 'XMR' | 'DOGE' | 'DOGECOIN' | (string & {});
export type NetworkType = 'mainnet' | 'testnet';

/** BTC derives native SegWit (P2WPKH) addresses from any of these keys. */
export type BtcKeyConfig = { xpub?: string; zpub?: string; tpub?: string; vpub?: string };
/** LTC derives native SegWit (P2WPKH) addresses; pass an `Ltub` key as `xpub`. */
export type LtcKeyConfig = { xpub?: string; zpub?: string; tpub?: string };
/** DOGE derives P2PKH addresses. `apiKey` is a Blockcypher token. */
export type DogeKeyConfig = { xpub?: string; dgub?: string; zpub?: string; tpub?: string; apiKey?: string };
/** `apiKey` is a TronGrid key, sent as the TRON-PRO-API-KEY header. */
export type TronKeyConfig = { xpub?: string; apiKey?: string };
/** A view-only Monero wallet: the primary address and its private view key. */
export type XmrKeyConfig = { primaryAddress?: string; privateViewKey?: string };

/** Every field the built-in drivers read. A custom driver's coin may add its own fields, typed `unknown`. */
export interface SingleKeyConfig {
  xpub?: string;
  zpub?: string;
  tpub?: string;
  vpub?: string;
  dgub?: string;
  apiKey?: string;
  primaryAddress?: string;
  privateViewKey?: string;
  [key: string]: unknown;
}

export interface PaymentKeysConfig {
  BTC?: BtcKeyConfig;
  LTC?: LtcKeyConfig;
  DOGE?: DogeKeyConfig;
  DOGECOIN?: DogeKeyConfig;
  USDT_TRON?: TronKeyConfig;
  XMR?: XmrKeyConfig;
  [key: string]: SingleKeyConfig | undefined;
}

export type CustomPriceProvider = (
  cryptoType: CryptoType,
  fiatCurrency: string
) => Promise<number>;

export interface BalanceFetchContext {
  /** Confirmations a payment needs before it counts. 0 also counts unconfirmed transactions. */
  minConfirmations: number;
  network: NetworkType;
}

/** Returns the total received by `address` in whole coins, honouring `context.minConfirmations`. */
export type CustomBalanceFetcher = (
  cryptoType: CryptoType,
  address: string,
  context: BalanceFetchContext
) => Promise<number>;

export interface NeoPayOptions {
  network?: NetworkType; // 'mainnet' (default) or 'testnet'
  /**
   * @deprecated Never applied. Setting it without `customFetch` throws `NeoPayConfigError`. Route requests
   * through a proxy with `customFetch`, or with Node.js's `NODE_USE_ENV_PROXY=1` and `HTTPS_PROXY`.
   */
  proxyUrl?: string;
  customFetch?: (url: string, init?: RequestInit) => Promise<Response>;
  defaultExpirationMinutes?: number;
  defaultTolerancePercentage?: number;
  customPriceProvider?: CustomPriceProvider;
  customPriceProviders?: Partial<Record<string, CustomPriceProvider>>;
  customBalanceFetcher?: CustomBalanceFetcher;
  customBalanceFetchers?: Partial<Record<string, CustomBalanceFetcher>>;
  /**
   * Confirmations a payment needs before it counts toward the balance. Default 1.
   * 0 also counts unconfirmed (mempool) transactions, which can still be double-spent.
   */
  minConfirmations?: number;
  /** Per-coin override of `minConfirmations`, keyed by coin symbol (BTC, LTC, DOGE, USDT_TRON, XMR; case-insensitive). */
  minConfirmationsByCoin?: Partial<Record<string, number>>;
  /**
   * When true, `createPaymentRequest` reads the derived address first and throws `AddressInUseError`
   * if it has already received funds (confirmed or not). Costs one balance read per request. Default false.
   */
  requireUnusedAddress?: boolean;
  /**
   * How long one HTTP request may take before it counts as failed, in milliseconds. Default 10000.
   * A timed-out request moves on to the next provider, like any other failure.
   */
  requestTimeoutMs?: number;
  /**
   * When a custom balance fetcher or price provider is set for a coin, it is the only source by default:
   * if it fails, the call throws, and no address or price request goes to a public API. Set this to
   * true to fall back to the built-in public APIs instead. Default false.
   */
  fallbackToPublicApis?: boolean;
}

export interface NeoPayEngineParams {
  keys: PaymentKeysConfig;
  options?: NeoPayOptions;
}

export interface CreatePaymentRequestParams {
  coin: CryptoType;
  index: number;
  fiatAmount: number;
  fiatCurrency?: string;
  /** Overrides `options.requireUnusedAddress` for this call. */
  requireUnusedAddress?: boolean;
}

export interface CreatePaymentRequestResult {
  address: string;
  cryptoType: CryptoType;
  expectedCryptoAmount: number;
  exchangeRate: number;
  fiatAmount: number;
  fiatCurrency: string;
  explorerUrl: string;
  derivationIndex?: number;
}

export interface VerifyPaymentStatusParams {
  coin: CryptoType;
  address: string;
  expectedCryptoAmount: number;
  createdAt?: Date | string | number;
  expirationMinutes?: number;
  tolerancePercentage?: number;
  /** Overrides `minConfirmations` and `minConfirmationsByCoin` for this call. */
  minConfirmations?: number;
}

/**
 * - PAID: the confirmed amount covers the order (within tolerance).
 * - CONFIRMING: the full amount has arrived but part of it is below the confirmation threshold. Never expires.
 * - PARTIALLY_PAID: less than the order has arrived, confirmed or not, and the order has not expired.
 * - EXPIRED: the expiry passed before the full amount arrived.
 * - PENDING: nothing has arrived yet.
 */
export type PaymentStatus = 'PENDING' | 'CONFIRMING' | 'PAID' | 'PARTIALLY_PAID' | 'EXPIRED';

export interface VerifyPaymentStatusResult {
  status: PaymentStatus;
  /**
   * Total ever received by the address, counting payments with at least `minConfirmations` confirmations.
   * It does not drop when funds are moved out of the address.
   */
  paidAmount: number;
  /** @deprecated Same value as `paidAmount`; it is a total received, not a balance. */
  currentBalance: number;
  /** Received but still below the confirmation threshold. 0 when the order is PAID or `minConfirmations` is 0. */
  pendingAmount: number;
  /** The confirmation threshold this check used. */
  minConfirmations: number;
  isPaid: boolean;
}
