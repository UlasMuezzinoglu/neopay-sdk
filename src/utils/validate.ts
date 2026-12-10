import { NeoPayConfigError } from '../errors.js';

/** BIP32 indexes at and above 2^31 are hardened and cannot be derived from a public key. */
export const MAX_DERIVATION_INDEX = 2 ** 31 - 1;

function fail(message: string): never {
  throw new NeoPayConfigError(`[NeoPay] ${message}`);
}

export function assertDerivationIndex(index: number): void {
  if (!Number.isInteger(index) || index < 0 || index > MAX_DERIVATION_INDEX) {
    fail(`index must be a whole number from 0 to ${MAX_DERIVATION_INDEX}, got ${index}`);
  }
}

export function assertPositiveAmount(value: number, name: string): void {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    fail(`${name} must be a positive number, got ${value}`);
  }
}

/** 100% or more would accept an empty address as paid. */
export function assertTolerancePercentage(value: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value >= 100) {
    fail(`tolerancePercentage must be at least 0 and below 100, got ${value}`);
  }
  return value;
}

export function assertExpirationMinutes(value: number | undefined): void {
  if (value !== undefined && (typeof value !== 'number' || !Number.isFinite(value) || value <= 0)) {
    fail(`expirationMinutes must be a positive number when set, got ${value}`);
  }
}

export function parseCreatedAt(value: Date | string | number): number {
  const ms = new Date(value).getTime();
  if (Number.isNaN(ms)) {
    fail(`createdAt is not a valid date: ${JSON.stringify(value)}`);
  }
  return ms;
}

export function assertAddress(address: string): void {
  if (typeof address !== 'string' || address.trim() === '') {
    fail('address must be a non-empty string');
  }
}
