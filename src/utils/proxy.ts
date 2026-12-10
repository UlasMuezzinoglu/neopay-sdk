import { NeoPayConfigError } from '../errors.js';
import { NeoPayOptions } from '../types/index.js';

/**
 * `proxyUrl` was documented but never applied, so requests went out directly. It is refused unless
 * `customFetch` is set, because a caller relying on it for privacy must not be routed around it silently.
 */
export function assertProxyConfig(options?: NeoPayOptions): void {
  if (options?.proxyUrl !== undefined && !options.customFetch) {
    throw new NeoPayConfigError(
      '[NeoPay] proxyUrl is not supported, and requests would bypass it. Pass a customFetch that routes through ' +
        'your proxy, or run Node.js with NODE_USE_ENV_PROXY=1 and HTTPS_PROXY set.'
    );
  }
}

/**
 * Performs an HTTP request through `customFetch` when one is set, otherwise through the global fetch.
 */
export async function fetchWithProxy(
  url: string,
  fetchOptions: RequestInit = {},
  sdkOptions?: NeoPayOptions
): Promise<Response> {
  assertProxyConfig(sdkOptions);
  if (sdkOptions?.customFetch) {
    return await sdkOptions.customFetch(url, fetchOptions);
  }
  return await fetch(url, fetchOptions);
}
