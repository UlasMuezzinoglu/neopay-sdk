/** Base class for every error NeoPay throws on purpose, so callers can tell them apart from their own. */
export class NeoPayError extends Error {
  constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}

/** The configuration or the arguments cannot work. Retrying the same call will not help. */
export class NeoPayConfigError extends NeoPayError {}

/**
 * No source could read the balance, so the payment status is unknown.
 * Leave the order as it is and check again later.
 */
export class BalanceUnavailableError extends NeoPayError {
  constructor(
    public readonly coin: string,
    public readonly address: string,
    public readonly causes: readonly string[]
  ) {
    super(
      `[NeoPay] Could not read the ${coin} balance of ${address}; the payment status is unknown, check again later. ` +
        `Causes: ${causes.length > 0 ? causes.join('; ') : 'no balance source configured'}`
    );
  }
}

/** No source returned a usable exchange rate in the requested fiat currency. */
export class ExchangeRateUnavailableError extends NeoPayError {
  constructor(
    public readonly coin: string,
    public readonly fiatCurrency: string,
    message: string
  ) {
    super(message);
  }
}

/**
 * The address derived for this index has already received funds, so a new order on it could be
 * marked paid by an old payment. Use a fresh index. Thrown only when `requireUnusedAddress` is on.
 */
export class AddressInUseError extends NeoPayConfigError {
  constructor(
    public readonly coin: string,
    public readonly index: number,
    public readonly address: string,
    public readonly receivedAmount: number
  ) {
    super(
      `[NeoPay] The ${coin} address for index ${index} (${address}) has already received ${receivedAmount}; use a fresh index for every order.`
    );
  }
}
