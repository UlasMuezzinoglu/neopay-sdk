import { describe, it, expect, vi } from 'vitest';
import { NeoPayEngine, NeoPayConfigError, fetchWithProxy } from '../src/index.js';

describe('proxyUrl', () => {
  it('fails fast instead of silently sending requests without the proxy', () => {
    expect(() => new NeoPayEngine({ keys: {}, options: { proxyUrl: 'socks5://127.0.0.1:9050' } })).toThrow(NeoPayConfigError);
    expect(() => new NeoPayEngine({ keys: {}, options: { proxyUrl: 'http://proxy:8080' } })).toThrow(/customFetch|NODE_USE_ENV_PROXY/);
  });

  it('is allowed next to customFetch, which owns the routing', async () => {
    const customFetch = vi.fn(async () => new Response('{}'));
    expect(() => new NeoPayEngine({ keys: {}, options: { proxyUrl: 'http://proxy:8080', customFetch } })).not.toThrow();
    await fetchWithProxy('https://example.invalid/', {}, { proxyUrl: 'http://proxy:8080', customFetch });
    expect(customFetch).toHaveBeenCalledOnce();
  });

  it('is refused by fetchWithProxy too', async () => {
    await expect(fetchWithProxy('https://example.invalid/', {}, { proxyUrl: 'http://proxy:8080' })).rejects.toBeInstanceOf(NeoPayConfigError);
  });
});
