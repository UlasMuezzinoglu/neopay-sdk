import { BalanceUnavailableError, NeoPayConfigError } from '../errors.js';

export interface BalanceSource {
  name: string;
  read: () => Promise<number>;
}

/** Returns the first balance a source can read. When none can, throws BalanceUnavailableError listing each failure. */
export async function readFirstAvailableBalance(
  coin: string,
  address: string,
  sources: readonly BalanceSource[]
): Promise<number> {
  const causes: string[] = [];
  for (const source of sources) {
    try {
      const balance = await source.read();
      if (typeof balance === 'number' && Number.isFinite(balance) && balance >= 0) {
        return balance;
      }
      causes.push(`${source.name}: invalid balance ${String(balance)}`);
    } catch (err) {
      causes.push(`${source.name}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  throw new BalanceUnavailableError(coin, address, causes);
}

export function assertMinConfirmations(value: number): number {
  if (!Number.isInteger(value) || value < 0) {
    throw new NeoPayConfigError(`[NeoPay] minConfirmations must be a whole number of 0 or more, got ${value}`);
  }
  return value;
}
