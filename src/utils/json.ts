import { NeoPayConfigError } from '../errors.js';
import { NeoPayOptions } from '../types/index.js';
import { fetchWithProxy } from './proxy.js';

/** Milliseconds one HTTP request may take before it counts as failed. */
export const DEFAULT_REQUEST_TIMEOUT_MS = 10_000;
/** setTimeout fires at once for delays above this, so longer timeouts cannot be honoured. */
const MAX_TIMEOUT_MS = 2 ** 31 - 1;

export function assertRequestTimeout(value: number | undefined): void {
  if (value !== undefined && (typeof value !== 'number' || !Number.isInteger(value) || value <= 0 || value > MAX_TIMEOUT_MS)) {
    throw new NeoPayConfigError(`[NeoPay] requestTimeoutMs must be a whole number from 1 to ${MAX_TIMEOUT_MS}, got ${value}`);
  }
}

/** Reads `key` from a parsed JSON object; undefined for anything that is not an object. */
export function field(value: unknown, key: string): unknown {
  if (typeof value !== 'object' || value === null) return undefined;
  return (value as Record<string, unknown>)[key];
}

/** A finite number from a JSON number or numeric string. Anything else throws, naming `label`. */
export function toFiniteNumber(value: unknown, label: string): number {
  const parsed = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (typeof parsed !== 'number' || !Number.isFinite(parsed)) {
    throw new Error(`unexpected ${label}: ${JSON.stringify(value) ?? 'missing'}`);
  }
  return parsed;
}

export function toNonNegativeNumber(value: unknown, label: string): number {
  const parsed = toFiniteNumber(value, label);
  if (parsed < 0) throw new Error(`unexpected ${label}: ${parsed}`);
  return parsed;
}

/** Token-shaped fragments a third-party error message might quote: query parameters and the TronGrid header. */
const SECRET_PATTERNS: readonly RegExp[] = [
  /\b((?:token|api[_-]?key|apikey|access[_-]?token)=)[^&\s#"']+/gi,
  /(TRON-PRO-API-KEY["']?\s*[:=]\s*["']?)[^\s"',}]+/gi,
];

function decodeOrSame(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/**
 * Best-effort removal of API tokens from an error message we did not write: the request's
 * query string (raw and decoded), then anything shaped like a token parameter or the TronGrid key header.
 */
export function redactSecrets(message: string, url: string): string {
  const { search } = new URL(url);
  let redacted = message;
  if (search) {
    for (const form of new Set([search, decodeOrSame(search)])) {
      redacted = redacted.split(form).join('?[redacted]');
    }
  }
  for (const pattern of SECRET_PATTERNS) {
    redacted = redacted.replace(pattern, '$1[redacted]');
  }
  return redacted;
}

/**
 * Fetches and parses JSON within `options.requestTimeoutMs`. Every error names the host but never
 * the query string, so API tokens never end up in error messages or logs. On timeout the request is
 * aborted, and the call rejects even when a customFetch ignores the abort signal.
 */
export async function fetchJson(url: string, options?: NeoPayOptions, init: RequestInit = {}): Promise<unknown> {
  const host = new URL(url).host;
  const timeoutMs = options?.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const error = new Error(`request to ${host} timed out after ${timeoutMs} ms`);
      reject(error);
      controller.abort(error);
    }, timeoutMs);
  });
  try {
    return await Promise.race([readJson(url, host, options, { ...init, signal: controller.signal }), timedOut]);
  } finally {
    clearTimeout(timer);
  }
}

async function readJson(url: string, host: string, options: NeoPayOptions | undefined, init: RequestInit): Promise<unknown> {
  let response: Response;
  try {
    response = await fetchWithProxy(url, init, options);
  } catch (err) {
    throw new Error(`request to ${host} failed: ${redactSecrets(err instanceof Error ? err.message : String(err), url)}`);
  }
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} from ${host}`);
  }
  try {
    return (await response.json()) as unknown;
  } catch {
    throw new Error(`invalid JSON from ${host}`);
  }
}
