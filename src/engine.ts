import { ICryptoDriver } from './drivers/base.driver.js';
import { BtcDriver } from './drivers/btc.driver.js';
import { LtcDriver } from './drivers/ltc.driver.js';
import { TronDriver } from './drivers/tron.driver.js';
import { XmrDriver } from './drivers/xmr.driver.js';
import { DogeDriver } from './drivers/doge.driver.js';
import { DEFAULT_FIAT_CURRENCY, DEFAULT_MIN_CONFIRMATIONS, normalizeFiatCurrency } from './drivers/base.driver.js';
import { assertRequestTimeout } from './utils/json.js';
import { assertMinConfirmations } from './utils/balance.js';
import { assertProxyConfig } from './utils/proxy.js';
import { AddressInUseError, NeoPayConfigError } from './errors.js';
import {
  assertAddress,
  assertDerivationIndex,
  assertExpirationMinutes,
  assertPositiveAmount,
  assertTolerancePercentage,
  parseCreatedAt,
} from './utils/validate.js';
import {
  CreatePaymentRequestParams,
  CreatePaymentRequestResult,
  CryptoType,
  NeoPayEngineParams,
  NeoPayOptions,
  PaymentKeysConfig,
  PaymentStatus,
  VerifyPaymentStatusParams,
  VerifyPaymentStatusResult,
} from './types/index.js';

export const DEFAULT_TOLERANCE_PERCENTAGE = 0; // Strict 100% payment required by default
export { DEFAULT_FIAT_CURRENCY };

export class NeoPayEngine {
  private keys: PaymentKeysConfig;
  private options: NeoPayOptions;
  private drivers: Map<string, ICryptoDriver> = new Map();

  constructor(params: NeoPayEngineParams) {
    this.keys = params.keys || {};
    this.options = params.options || {};
    assertProxyConfig(this.options);
    assertRequestTimeout(this.options.requestTimeoutMs);

    // Register built-in coin drivers
    this.registerDriver(new BtcDriver());
    this.registerDriver(new LtcDriver());
    this.registerDriver(new TronDriver());
    this.registerDriver(new XmrDriver());
    this.registerDriver(new DogeDriver());
  }

  /**
   * Registers or overrides a crypto driver implementation.
   */
  public registerDriver(driver: ICryptoDriver): void {
    const key = driver.cryptoType.trim().toUpperCase();
    this.drivers.set(key, driver);

    // Aliases
    if (key === 'USDT_TRON') {
      this.drivers.set('USDT', driver);
      this.drivers.set('TRON', driver);
    } else if (key === 'DOGE') {
      this.drivers.set('DOGECOIN', driver);
    }
  }

  /**
   * Returns registered driver for a given coin.
   */
  public getDriver(coin: CryptoType): ICryptoDriver {
    const key = coin.trim().toUpperCase();
    const driver = this.drivers.get(key);
    if (!driver) {
      throw new NeoPayConfigError(`[NeoPayEngine] No driver registered for crypto type: ${coin}`);
    }
    return driver;
  }

  /**
   * Generates payment address & expected crypto amount for an order.
   * Completely stateless & pure execution. Every order needs its own index: an address that
   * already received funds would count the old payment toward the new order.
   */
  public async createPaymentRequest(
    params: CreatePaymentRequestParams
  ): Promise<CreatePaymentRequestResult> {
    const { coin, index, fiatAmount } = params;
    assertDerivationIndex(index);
    assertPositiveAmount(fiatAmount, 'fiatAmount');
    // Validated here as well as in fetchExchangeRate, so a bad code fails before the unused-address read.
    const fiatCurrency = normalizeFiatCurrency(params.fiatCurrency ?? DEFAULT_FIAT_CURRENCY);
    const driver = this.getDriver(coin);

    const keyConfig = this.keys[coin] || this.keys[driver.cryptoType] || {};
    const address = await driver.deriveAddress(index, keyConfig, this.options);

    if (params.requireUnusedAddress ?? this.options.requireUnusedAddress ?? false) {
      // 0 confirmations, so a payment still in the mempool also marks the address as used.
      const received = await driver.fetchBalance(address, keyConfig, this.options, 0);
      if (received > 0) {
        throw new AddressInUseError(driver.cryptoType, index, address, received);
      }
    }

    const exchangeRate = await driver.fetchExchangeRate(fiatCurrency, this.options);
    const expectedCryptoAmount = driver.calculateCryptoAmount(fiatAmount, exchangeRate);
    if (!(expectedCryptoAmount > 0)) {
      throw new NeoPayConfigError(
        `[NeoPay] ${fiatAmount} ${fiatCurrency} rounds to 0 ${driver.cryptoType} at ${driver.decimals} decimals`
      );
    }
    const explorerUrl = driver.getExplorerUrl(address, this.options);

    return {
      address,
      cryptoType: coin,
      expectedCryptoAmount,
      exchangeRate,
      fiatAmount,
      fiatCurrency,
      explorerUrl,
      derivationIndex: index,
    };
  }

  /**
   * Reads what the address has received and evaluates the payment status
   * (PENDING | CONFIRMING | PAID | PARTIALLY_PAID | EXPIRED). Completely stateless.
   * Throws BalanceUnavailableError when the amount cannot be read, so an outage never looks like "not paid".
   */
  public async verifyPaymentStatus(
    params: VerifyPaymentStatusParams
  ): Promise<VerifyPaymentStatusResult> {
    const { coin, address, expectedCryptoAmount, createdAt } = params;
    assertAddress(address);
    assertPositiveAmount(expectedCryptoAmount, 'expectedCryptoAmount');
    const tolerancePercentage = assertTolerancePercentage(
      params.tolerancePercentage ?? this.options.defaultTolerancePercentage ?? DEFAULT_TOLERANCE_PERCENTAGE
    );
    const expirationMinutes = params.expirationMinutes ?? this.options.defaultExpirationMinutes;
    assertExpirationMinutes(expirationMinutes);
    const createdAtMs = createdAt === undefined ? undefined : parseCreatedAt(createdAt);
    if (expirationMinutes !== undefined && createdAtMs === undefined) {
      throw new NeoPayConfigError('[NeoPay] expirationMinutes is set, so createdAt is required to evaluate the expiry');
    }

    const driver = this.getDriver(coin);
    const keyConfig = this.keys[coin] || this.keys[driver.cryptoType] || {};
    const minConfirmations = this.resolveMinConfirmations(coin, driver, params.minConfirmations);
    const minAcceptableAmount = expectedCryptoAmount * (1 - tolerancePercentage / 100);

    const paidAmount = await driver.fetchBalance(address, keyConfig, this.options, minConfirmations);
    const result = { paidAmount, currentBalance: paidAmount, minConfirmations };
    if (paidAmount >= minAcceptableAmount) {
      return { ...result, status: 'PAID', isPaid: true, pendingAmount: 0 };
    }

    // Not covered yet: also read what has arrived without confirmations, to tell CONFIRMING apart.
    const seenAmount =
      minConfirmations === 0
        ? paidAmount
        : Math.max(paidAmount, await driver.fetchBalance(address, keyConfig, this.options, 0));
    const pendingAmount = Number((seenAmount - paidAmount).toFixed(driver.decimals));
    const expired =
      expirationMinutes !== undefined &&
      createdAtMs !== undefined &&
      Date.now() - createdAtMs >= expirationMinutes * 60_000;

    let status: PaymentStatus;
    if (seenAmount >= minAcceptableAmount) {
      status = 'CONFIRMING';
    } else if (expired) {
      status = 'EXPIRED';
    } else if (seenAmount > 0) {
      status = 'PARTIALLY_PAID';
    } else {
      status = 'PENDING';
    }
    return { ...result, status, isPaid: false, pendingAmount };
  }

  /**
   * The call's value, else the coin's (keys matched case-insensitively, the symbol as called
   * before the driver's own), else the global one, else DEFAULT_MIN_CONFIRMATIONS.
   */
  private resolveMinConfirmations(coin: CryptoType, driver: ICryptoDriver, override?: number): number {
    const entries = Object.entries(this.options.minConfirmationsByCoin ?? {});
    const forCoin = (name: string) =>
      entries.find(([key, value]) => value !== undefined && key.trim().toUpperCase() === name)?.[1];
    const value =
      override ??
      forCoin(coin.trim().toUpperCase()) ??
      forCoin(driver.cryptoType.trim().toUpperCase()) ??
      this.options.minConfirmations ??
      DEFAULT_MIN_CONFIRMATIONS;
    return assertMinConfirmations(value);
  }
}
