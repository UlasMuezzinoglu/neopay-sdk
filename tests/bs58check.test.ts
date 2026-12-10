import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import { resolveBs58check, bs58check } from '../src/utils/bs58check.js';

describe('bs58check interop', () => {
  it('reads the codec from the CommonJS export, where it sits under default', () => {
    const cjsExports: unknown = createRequire(import.meta.url)('bs58check');
    const codec = resolveBs58check(cjsExports);
    const payload = new Uint8Array([0x41, ...new Array<number>(20).fill(7)]);
    expect(codec.decode(codec.encode(payload))).toEqual(payload);
  });

  it('reads the codec from the ESM default import as is', () => {
    expect(resolveBs58check(bs58check)).toBe(bs58check);
  });

  it('fails loudly on anything else', () => {
    expect(() => resolveBs58check({ default: {} })).toThrow(/could not be loaded/);
  });
});
