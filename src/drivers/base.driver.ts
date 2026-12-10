import { CryptoType, NeoPayOptions, SingleKeyConfig } from '../types/index.js';
import { ExchangeRateUnavailableError, NeoPayConfigError } from '../errors.js';
import { BalanceSource, assertMinConfirmations, readFirstAvailableBalance } from '../utils/balance.js';
import { field, fetchJson, toFiniteNumber } from '../utils/json.js';

export interface ICryptoDriver {
  readonly cryptoType: CryptoType;
  readonly decimals: number;

  /**
   * Derives payment address for the given index.
   */
  deriveAddress(index: number, keyConfig?: SingleKeyConfig, options?: NeoPayOptions): Promise<string> | string;

  /**
   * Returns block explorer URL for given payment address.
   */
  getExplorerUrl(address: string, options?: NeoPayOptions): string;

  /**
   * Returns the amount received by `address`, counting payments with at least `minConfirmations`
   * confirmations (default 1). Throws BalanceUnavailableError when no source can read it.
   */
  fetchBalance(
    address: string,
    keyConfig?: SingleKeyConfig,
    options?: NeoPayOptions,
    minConfirmations?: number
  ): Promise<number>;

  /**
   * Fetches live exchange rate for this cryptocurrency in fiat currency.
   */
  fetchExchangeRate(fiatCurrency?: string, options?: NeoPayOptions): Promise<number>;

  /**
   * Calculates expected crypto amount given fiat amount and exchange rate.
   */
  calculateCryptoAmount(fiatAmount: number, exchangeRate: number): number;
}

export const DEFAULT_FIAT_CURRENCY = 'TRY';
export const DEFAULT_MIN_CONFIRMATIONS = 1;
export const COINGECKO_SIMPLE_PRICE_URL = 'https://api.coingecko.com/api/v3/simple/price';
export const BINANCE_TICKER_PRICE_URL = 'https://api.binance.com/api/v3/ticker/price';

const FIAT_CURRENCY_PATTERN = /^[A-Z]{2,10}$/;

export function normalizeFiatCurrency(fiatCurrency: string): string {
  const normalized = fiatCurrency.trim().toUpperCase();
  if (!FIAT_CURRENCY_PATTERN.test(normalized)) {
    throw new NeoPayConfigError(`[NeoPay] Invalid fiat currency code: ${JSON.stringify(fiatCurrency)}`);
  }
  return normalized;
}

/** Last price of a Binance pair, or undefined when the pair is not listed or the request fails. */
async function fetchBinancePrice(symbol: string, options?: NeoPayOptions): Promise<number | undefined> {
  try {
    const data = await fetchJson(`${BINANCE_TICKER_PRICE_URL}?symbol=${symbol}`, options);
    const price = toFiniteNumber(field(data, 'price'), 'Binance price');
    return price > 0 ? price : undefined;
  } catch {
    return undefined;
  }
}

export abstract class BaseCryptoDriver implements ICryptoDriver {
  public abstract readonly cryptoType: CryptoType;
  public abstract readonly decimals: number;
  protected abstract readonly coinGeckoId: string;
  /** The coin's ticker on Binance, such as BTC. Pairs are built from it for the requested fiat. */
  protected abstract readonly binanceBaseAsset: string;

  public abstract deriveAddress(index: number, keyConfig?: SingleKeyConfig, options?: NeoPayOptions): Promise<string> | string;
  public abstract getExplorerUrl(address: string, options?: NeoPayOptions): string;
  public abstract fetchBalance(
    address: string,
    keyConfig?: SingleKeyConfig,
    options?: NeoPayOptions,
    minConfirmations?: number
  ): Promise<number>;

  /** Keys under which `customBalanceFetchers` may hold this coin's fetcher. */
  protected get balanceFetcherKeys(): readonly string[] {
    return [this.cryptoType.trim().toUpperCase()];
  }

  /**
   * Universal exchange rate fetcher with custom price provider support & fallback APIs.
   * Every fallback returns a rate in the requested fiat or nothing: a rate in another
   * currency is never returned, because it would price the order wrongly.
   */
  public async fetchExchangeRate(
    fiatCurrency: string = DEFAULT_FIAT_CURRENCY,
    options?: NeoPayOptions
  ): Promise<number> {
    const fiat = normalizeFiatCurrency(fiatCurrency);
    const normalizedCrypto = this.cryptoType.trim().toUpperCase();

    // 1. Custom Price Provider Injection (Coin-specific or Global)
    const customProvider =
      options?.customPriceProviders?.[normalizedCrypto] ||
      options?.customPriceProvider;

    if (customProvider) {
      let failure: string;
      try {
        const customPrice = await customProvider(this.cryptoType, fiat);
        if (typeof customPrice === 'number' && Number.isFinite(customPrice) && customPrice > 0) {
          return customPrice;
        }
        failure = `returned ${JSON.stringify(customPrice) ?? String(customPrice)}`;
      } catch (err) {
        failure = `failed: ${err instanceof Error ? err.message : String(err)}`;
      }
      if (!options?.fallbackToPublicApis) {
        throw new ExchangeRateUnavailableError(
          this.cryptoType,
          fiat,
          `[NeoPay ${this.constructor.name}] The custom price provider for ${this.cryptoType}/${fiat} ${failure}. ` +
            'Set fallbackToPublicApis to use the public price APIs instead.'
        );
      }
    }

    // 2. CoinGecko API
    try {
      const vs = fiat.toLowerCase();
      const data = await fetchJson(
        `${COINGECKO_SIMPLE_PRICE_URL}?ids=${encodeURIComponent(this.coinGeckoId)}&vs_currencies=${vs}`,
        options
      );
      const price = toFiniteNumber(field(field(data, this.coinGeckoId), vs), 'CoinGecko price');
      if (price > 0) {
        return price;
      }
    } catch {
      // Fall back to Binance.
    }

    // 3. Binance: the direct pair, or a cross rate through USDT when both legs exist
    const binancePrice = await this.fetchBinanceRate(fiat, options);
    if (binancePrice !== undefined) {
      return binancePrice;
    }

    // 4. Exception if all fail
    throw new ExchangeRateUnavailableError(
      this.cryptoType,
      fiat,
      `[NeoPay ${this.constructor.name}] Failed to fetch live exchange rate for ${this.cryptoType}/${fiat}. External price APIs were unreachable or do not list this pair, and no custom price provider returned a valid rate.`
    );
  }

  private async fetchBinanceRate(fiat: string, options?: NeoPayOptions): Promise<number | undefined> {
    const base = this.binanceBaseAsset.trim().toUpperCase();
    const direct = await fetchBinancePrice(`${base}${fiat}`, options);
    if (direct !== undefined || base === 'USDT') {
      return direct;
    }

    const priceInUsdt = await fetchBinancePrice(`${base}USDT`, options);
    if (priceInUsdt === undefined) {
      return undefined;
    }
    const usdtInFiat = await fetchBinancePrice(`USDT${fiat}`, options);
    return usdtInFiat === undefined ? undefined : priceInUsdt * usdtInFiat;
  }

  /**
   * Reads the balance from the custom fetcher alone, or, without one, from `providers` in order.
   * With `fallbackToPublicApis` the providers follow a failing custom fetcher.
   * Throws NeoPayConfigError when there is no source at all (`noSourceMessage`), and
   * BalanceUnavailableError when every source fails. Never reports an unread balance as 0.
   */
  protected async readBalance(
    address: string,
    options: NeoPayOptions | undefined,
    minConfirmations: number,
    providers: readonly BalanceSource[],
    noSourceMessage = `no balance source is configured for ${this.cryptoType}`
  ): Promise<number> {
    assertMinConfirmations(minConfirmations);
    const custom = this.customBalanceSource(address, options, minConfirmations);
    const sources = !custom ? providers : options?.fallbackToPublicApis ? [custom, ...providers] : [custom];
    if (sources.length === 0) {
      throw new NeoPayConfigError(`[NeoPay ${this.constructor.name}] ${noSourceMessage}`);
    }
    return readFirstAvailableBalance(this.cryptoType, address, sources);
  }

  private customBalanceSource(
    address: string,
    options: NeoPayOptions | undefined,
    minConfirmations: number
  ): BalanceSource | undefined {
    const fetcher =
      this.balanceFetcherKeys.map((key) => options?.customBalanceFetchers?.[key]).find(Boolean) ??
      options?.customBalanceFetcher;
    if (!fetcher) {
      return undefined;
    }
    const context = { minConfirmations, network: options?.network ?? 'mainnet' } as const;
    return { name: 'customBalanceFetcher', read: () => fetcher(this.cryptoType, address, context) };
  }

  /**
   * Universal crypto amount calculator using driver decimals.
   */
  public calculateCryptoAmount(fiatAmount: number, exchangeRate: number): number {
    const rawCryptoAmount = fiatAmount / exchangeRate;
    return Number(rawCryptoAmount.toFixed(this.decimals));
  }
}
