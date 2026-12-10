import bs58checkImport from 'bs58check';

export interface Base58CheckCodec {
  encode(payload: Uint8Array): string;
  decode(value: string): Uint8Array;
}

function isCodec(value: unknown): value is Base58CheckCodec {
  if (typeof value !== 'object' || value === null) return false;
  const candidate: { encode?: unknown; decode?: unknown } = value;
  return typeof candidate.encode === 'function' && typeof candidate.decode === 'function';
}

/**
 * bs58check's codec, whichever shape the default import has. Node (plain ESM importing the package's
 * CommonJS entry, and the bundled CommonJS build) hands over the whole `exports` object, with the codec
 * under `default`; some loaders, such as vitest's, hand over the codec itself.
 */
export function resolveBs58check(imported: unknown): Base58CheckCodec {
  if (isCodec(imported)) return imported;
  const nested: unknown = typeof imported === 'object' && imported !== null ? Reflect.get(imported, 'default') : undefined;
  if (isCodec(nested)) return nested;
  throw new Error('[NeoPay] bs58check could not be loaded: no encode/decode on its export');
}

export const bs58check: Base58CheckCodec = resolveBs58check(bs58checkImport);
