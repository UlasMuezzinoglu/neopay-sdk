import { NeoPayOptions } from '../types/index.js';
import { field, fetchJson, toNonNegativeNumber } from '../utils/json.js';

/** Esplora (mempool.space, litecoinspace.org) returns confirmed history 25 transactions per page. */
const ESPLORA_PAGE_SIZE = 25;
const ESPLORA_MAX_PAGES = 40;

/**
 * Total ever received by `address`, in base units (satoshis, litoshis), counting only
 * outputs with at least `minConfirmations` confirmations. 0 also counts the mempool.
 */
export async function fetchEsploraReceived(
  apiBase: string,
  address: string,
  minConfirmations: number,
  options?: NeoPayOptions
): Promise<number> {
  if (minConfirmations <= 1) {
    const stats = await fetchJson(`${apiBase}/address/${encodeURIComponent(address)}`, options);
    const confirmed = toNonNegativeNumber(
      field(field(stats, 'chain_stats'), 'funded_txo_sum'),
      'chain_stats.funded_txo_sum'
    );
    if (minConfirmations === 1) return confirmed;
    const pending = toNonNegativeNumber(
      field(field(stats, 'mempool_stats'), 'funded_txo_sum'),
      'mempool_stats.funded_txo_sum'
    );
    return confirmed + pending;
  }

  // Deeper thresholds need per-transaction block heights.
  const tipHeight = toNonNegativeNumber(await fetchJson(`${apiBase}/blocks/tip/height`, options), 'tip height');
  let received = 0;
  let lastSeenTxid: string | undefined;

  for (let page = 0; page < ESPLORA_MAX_PAGES; page++) {
    const suffix = lastSeenTxid ? `/${encodeURIComponent(lastSeenTxid)}` : '';
    const txs = await fetchJson(`${apiBase}/address/${encodeURIComponent(address)}/txs/chain${suffix}`, options);
    if (!Array.isArray(txs)) throw new Error('unexpected txs/chain response');

    for (const tx of txs) {
      const height = field(field(tx, 'status'), 'block_height');
      if (typeof height !== 'number' || tipHeight - height + 1 < minConfirmations) continue;
      const outputs = field(tx, 'vout');
      if (!Array.isArray(outputs)) throw new Error('unexpected vout');
      for (const output of outputs) {
        if (field(output, 'scriptpubkey_address') === address) {
          received += toNonNegativeNumber(field(output, 'value'), 'vout value');
        }
      }
    }

    if (txs.length < ESPLORA_PAGE_SIZE) return received;
    const txid = field(txs[txs.length - 1], 'txid');
    if (typeof txid !== 'string') throw new Error('unexpected txid');
    lastSeenTxid = txid;
  }

  throw new Error(
    `more than ${ESPLORA_PAGE_SIZE * ESPLORA_MAX_PAGES} confirmed transactions; use a custom balance fetcher`
  );
}
