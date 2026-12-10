const BECH32_PREFIX = /^(bc|tb|bcrt|ltc|tltc|rltc)1/i;

/**
 * Bech32 addresses are case-insensitive and APIs return them in lower case, so they are
 * lower-cased for lookups and comparisons. Base58 addresses are case-sensitive and stay as given.
 */
export function normalizeAddress(address: string): string {
  const trimmed = address.trim();
  return BECH32_PREFIX.test(trimmed) ? trimmed.toLowerCase() : trimmed;
}
