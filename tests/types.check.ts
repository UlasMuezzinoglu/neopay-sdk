/**
 * Compile-time checks, run by `npm run typecheck` (tsconfig.test.json); vitest does not execute this file.
 * Each @ts-expect-error fails the typecheck if the line below it starts compiling.
 */
import type { PaymentKeysConfig, SingleKeyConfig } from '../src/index.js';

export const everySupportedKey: PaymentKeysConfig = {
  BTC: { xpub: 'x', zpub: 'x', tpub: 'x', vpub: 'x' },
  LTC: { xpub: 'x', zpub: 'x', tpub: 'x' },
  DOGE: { xpub: 'x', dgub: 'x', zpub: 'x', tpub: 'x', apiKey: 'k' },
  DOGECOIN: { dgub: 'x' },
  USDT_TRON: { xpub: 'x', apiKey: 'k' },
  XMR: { primaryAddress: 'a', privateViewKey: 'v' },
};

// @ts-expect-error a misspelt key field is rejected
export const typo: PaymentKeysConfig = { BTC: { xbub: 'x' } };

// @ts-expect-error XMR does not take an extended public key
export const xmrWithXpub: PaymentKeysConfig = { XMR: { xpub: 'x' } };

// @ts-expect-error key fields are strings
export const numericKey: PaymentKeysConfig = { BTC: { xpub: 1 } };

/** A custom driver's coin may carry its own fields, read as unknown. */
export const customCoin: PaymentKeysConfig = { SOL: { address: 'x' } };
export const customField: unknown = ({} as SingleKeyConfig).address;
// @ts-expect-error custom fields are unknown, not any
export const customFieldAsString: string = ({} as SingleKeyConfig).address;
