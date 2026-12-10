import { NeoPayOptions } from '../types/index.js';
import { field, fetchJson, toFiniteNumber, toNonNegativeNumber } from '../utils/json.js';

/**
 * Total received by `address` in base units from Blockcypher's balance endpoint.
 * `total_received` counts confirmed outputs only; at 0 confirmations a positive
 * `unconfirmed_balance` is added. The endpoint cannot check deeper thresholds.
 */
export async function fetchBlockcypherReceived(
  addrsBaseUrl: string,
  address: string,
  minConfirmations: number,
  options?: NeoPayOptions,
  apiKey?: string
): Promise<number> {
  if (minConfirmations > 1) {
    throw new Error('the Blockcypher balance endpoint cannot check more than 1 confirmation');
  }
  const query = apiKey ? `?token=${encodeURIComponent(apiKey.trim())}` : '';
  const data = await fetchJson(`${addrsBaseUrl}/${encodeURIComponent(address)}/balance${query}`, options);
  const confirmed = toNonNegativeNumber(field(data, 'total_received'), 'Blockcypher total_received');
  if (minConfirmations === 1) return confirmed;
  const unconfirmed = toFiniteNumber(field(data, 'unconfirmed_balance'), 'Blockcypher unconfirmed_balance');
  return confirmed + Math.max(0, unconfirmed);
}
