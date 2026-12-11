# neopay-sdk (v2.0.1)

> **Stateless & Self-Hosted Multi-Crypto Payment SDK for Node.js / TypeScript**

[![CI](https://github.com/UlasMuezzinoglu/neopay-sdk/actions/workflows/ci.yml/badge.svg)](https://github.com/UlasMuezzinoglu/neopay-sdk/actions/workflows/ci.yml)
[![Türkçe README](https://img.shields.io/badge/Language-Türkçe-blue.svg)](https://unpkg.com/neopay-sdk@2/README_TR.md)

`neopay-sdk` is an open-source, database-independent, and cron-free TypeScript SDK designed for self-hosted cryptocurrency payment processing. It derives payment addresses directly from HD Wallet extended keys (`XPUB`, `ZPUB`, `Ltub`, `TPUB`, `VPUB`, `DGUB`, and Monero subaddresses from a view key), converts fiat amounts into live crypto values using real-time exchange rates, and performs pure on-chain balance verification—without relying on third-party payment processors.

---

## 📌 Key Features

- ⚡ **Stateless & Zero-Storage**: No internal database connections or schemas required. Order indices, amounts, and configurations are passed parametrically.
- 🕒 **Cron-Free Pure Execution**: No background workers or scheduled jobs. Provides pure synchronous/asynchronous methods (`createPaymentRequest` and `verifyPaymentStatus`) that integrate seamlessly into your existing API or queue architecture.
- 🔒 **Self-Hosted HD Wallet Derivation**: Direct address generation from extended public keys (account keys, see section 6). No spending keys are ever required or stored on your servers; Monero needs only the private view key, which can see incoming payments but cannot spend.
- 🌐 **Mainnet & Testnet Support**: Switch between live production networks and test networks (`network: 'testnet'`) with a single configuration flag.
- 🛡️ **Financial Security Guarantee**: Default payment tolerance is **0%** (Strict 100% full amount required). Prevents unexpected underpayment losses unless explicitly configured by the merchant.
- 🔌 **Pluggable Dependency Injection**: Built-in public sources for exchange rates (CoinGecko / Binance) and balances (Mempool, Litecoinspace, Blockcypher, Dogechain, TronGrid); replace them per coin with your own via `customPriceProviders` and `customBalanceFetchers`.
- 🛰️ **Custom Fetch & Proxies**: Supply a `customFetch` handler to route every request through your own HTTP client or proxy (see section 6).

---

## 🚀 Supported Cryptocurrencies

| Coin | Symbol | Address Type | Keys | Default Balance Source |
| :--- | :--- | :--- | :--- | :--- |
| **Bitcoin** | `BTC` | Native SegWit (`bc1q...` / `tb1q...`) | `XPUB`, `ZPUB`, `TPUB`, `VPUB` | Mempool.space API |
| **Litecoin** | `LTC` | Native SegWit (`ltc1q...` / `tltc1q...`) | `XPUB`, `ZPUB`, `Ltub`, `TPUB` | Litecoinspace.org & Blockcypher API |
| **TRON USDT** | `USDT_TRON` / `USDT` | TRC-20 Contract (`T...`) | TRON `XPUB` | TronGrid TRC-20 transfer history (Mainnet & Nile) |
| **Dogecoin** | `DOGE` / `DOGECOIN` | P2PKH (`D...` / `n...`) | `XPUB`, `DGUB`, `ZPUB`, `TPUB` | Blockcypher ➡️ Dogechain |
| **Monero** | `XMR` | Subaddress (`8...`; test: `7...` / `B...`), index ≥ 1 | Primary Address + View Key | None built in: pass `customBalanceFetchers.XMR` |

---

## 📦 Installation

Requires Node.js 22 or later (tested on 22, 24 and 26).

Install via npm:
```bash
npm install neopay-sdk
```

Install via yarn:
```bash
yarn add neopay-sdk
```

Install via pnpm:
```bash
pnpm add neopay-sdk
```

---

## 💡 Quick Start Guide

### 1. Configure Client (`src/config/NeoPayConfig.ts`)

```typescript
import { NeoPayEngine } from 'neopay-sdk';

export const neopay = new NeoPayEngine({
  keys: {
    BTC: { xpub: process.env.BTC_XPUB },
    USDT_TRON: { xpub: process.env.TRON_XPUB, apiKey: process.env.TRONGRID_API_KEY },
    LTC: { xpub: process.env.LTC_XPUB },
    DOGE: { xpub: process.env.DOGE_XPUB },
    XMR: { primaryAddress: process.env.XMR_ADDRESS, privateViewKey: process.env.XMR_VIEW_KEY },
  },
  options: {
    network: 'mainnet',               // 'mainnet' (default) or 'testnet'
    defaultExpirationMinutes: 60,      // Optional order timeout; verifyPaymentStatus then needs createdAt
    defaultTolerancePercentage: 0,     // Optional underpayment margin (0% default = strict 100%)
  },
});
```

### 2. Generate Payment Request

```typescript
const paymentRequest = await neopay.createPaymentRequest({
  coin: 'BTC',
  index: 42,           // Order derivation index
  fiatAmount: 15000,   // Order amount in fiat
  fiatCurrency: 'TRY', // Currency symbol ('TRY', 'USD', 'EUR', etc.)
});

console.log(paymentRequest);
/*
Output:
{
  address: "bc1qzerztyq69g5kf9fu444s52dqq0p4c4xq5x6elw",
  cryptoType: "BTC",
  expectedCryptoAmount: 0.00491803,
  exchangeRate: 3050000,
  fiatAmount: 15000,
  fiatCurrency: "TRY",
  explorerUrl: "https://mempool.space/address/bc1qzerztyq69g5kf9fu444s52dqq0p4c4xq5x6elw",
  derivationIndex: 42
}
*/
```

### 3. Verify Payment Status

```typescript
const statusResult = await neopay.verifyPaymentStatus({
  coin: 'BTC',
  address: paymentRequest.address,
  expectedCryptoAmount: paymentRequest.expectedCryptoAmount,
  createdAt: order.createdAt, // When the order was created; required when an expiry is set
  expirationMinutes: 60,  // Optional
  tolerancePercentage: 1,  // Optional (allows 1% underpayment margin)
});

console.log(statusResult);
/*
Output:
{
  status: "PAID",          // 'PENDING' | 'CONFIRMING' | 'PAID' | 'PARTIALLY_PAID' | 'EXPIRED'
  paidAmount: 0.005,       // total received, counting confirmed payments
  currentBalance: 0.005,   // deprecated alias of paidAmount
  pendingAmount: 0,        // arrived, below the confirmation threshold
  minConfirmations: 1,
  isPaid: true
}
*/
```

---

### 4. Confirmations and Errors

A payment counts toward the order once it has **1 confirmation** (the default). Unconfirmed (mempool) transactions can still be double-spent, so they only count when you opt in with `minConfirmations: 0`. Set the threshold globally, per coin, or per call:

```typescript
const neopay = new NeoPayEngine({
  keys: { ... },
  options: {
    minConfirmations: 1,                         // default for every coin
    minConfirmationsByCoin: { BTC: 3, LTC: 6 },  // per-coin override
  },
});

await neopay.verifyPaymentStatus({ coin: 'BTC', address, expectedCryptoAmount, minConfirmations: 6 }); // per call
```

On TRON, any threshold of 1 or more counts only the transfers TronGrid reports as confirmed, which trail the chain head by about a minute. The default DOGE providers can only check 0 or 1 confirmations; deeper thresholds need a custom balance fetcher.

A balance that cannot be read is never reported as 0. `verifyPaymentStatus` throws instead, so an API outage cannot turn a paid order into `PENDING` or `EXPIRED`:

```typescript
import { BalanceUnavailableError, NeoPayConfigError } from 'neopay-sdk';

try {
  const status = await neopay.verifyPaymentStatus({ ... });
} catch (err) {
  if (err instanceof BalanceUnavailableError) {
    // Status unknown: leave the order as it is and check again later. err.causes lists each provider's failure.
  } else if (err instanceof NeoPayConfigError) {
    // Invalid configuration or arguments: retrying will not help.
  }
}
```

`createPaymentRequest` throws `ExchangeRateUnavailableError` when no source returns a rate in the requested fiat currency. A rate quoted in another currency is never used.

**Timeouts.** Each HTTP request may take up to `requestTimeoutMs` (default 10000 ms). A request that times out counts as a failed provider: the next provider is tried, and when none answers, the call throws `BalanceUnavailableError` or `ExchangeRateUnavailableError`. The limit applies per request, and a deep BTC or LTC confirmation check can make up to 41 requests (the chain tip plus 40 history pages).

### 5. Statuses, Index Reuse and Validation

| Status | Meaning |
| :--- | :--- |
| `PAID` | The confirmed amount covers the order (within tolerance). |
| `CONFIRMING` | The full amount has arrived, but part of it is below the confirmation threshold. It never expires. |
| `PARTIALLY_PAID` | Less than the order has arrived (confirmed or not), and the order has not expired. |
| `EXPIRED` | The expiry passed before the full amount arrived. |
| `PENDING` | Nothing has arrived yet. |

**What the amount means.** `paidAmount` is the **total ever received** by the address, not its current balance, for every coin. Moving funds out of a payment address therefore never turns a paid order back into unpaid. `pendingAmount` is what has arrived but is still below the confirmation threshold.

**One index per order.** Because the amount is a total received, an index that is used twice counts the first order's payment toward the second. Store the index with the order and never reuse it. Set `requireUnusedAddress: true` (globally or per call) to have `createPaymentRequest` check the address first and throw `AddressInUseError` when it has already received funds. It costs one balance read per request.

**Late payments.** A full payment counts as `PAID` even when it is confirmed after the expiry, because the SDK cannot tell when a payment arrived without per-transaction timestamps. To refuse payments made at an expired rate, store the `EXPIRED` status on your side and treat anything paid afterwards as late. A payment already seen in time for the network shows `CONFIRMING`, never `EXPIRED`.

**`CONFIRMING` has no time limit.** The SDK keeps no state, so a payment that never confirms (for example, a transaction dropped from the mempool) stays `CONFIRMING`. Put your own upper limit on how long you wait. When the order is not yet covered, the check also reads the unconfirmed amount; if that read fails, the whole call throws `BalanceUnavailableError` rather than guessing between `CONFIRMING` and `EXPIRED`.

**Validation.** An argument that cannot work throws `NeoPayConfigError` before any request is made:
- in the constructor: `requestTimeoutMs` that is not a whole number from 1 to 2³¹−1, or `proxyUrl` without `customFetch`;
- `index` that is not a whole number from 0 to 2³¹−1 (for XMR, from 1);
- `fiatAmount` or `expectedCryptoAmount` that is not a positive number;
- a fiat currency code that is not 2 to 10 letters;
- `tolerancePercentage` below 0 or at 100 and above;
- `minConfirmations` that is not a whole number of 0 or more;
- `expirationMinutes` that is not positive;
- an expiry without `createdAt`, or a `createdAt` that is not a date;
- an empty address, an unknown coin, or a missing, invalid or private key (pass the extended public key, never an `xprv`).

An order whose crypto amount rounds to 0 at the coin's decimals also throws `NeoPayConfigError`, once the price has been fetched.

### 6. Keys, Networks and Proxies

**Which key to export.** Addresses are derived at `0/<index>` below the extended public key you pass, so pass an account key (for example `m/84'/0'/0'`), not a master key.
- BTC and LTC always derive native SegWit (P2WPKH) addresses, whatever the key's prefix (`xpub`, `zpub`, `Ltub`, `tpub`). Export the key of a native SegWit (BIP84) account: a wallet that tracks the key as a legacy account looks only for legacy addresses and will not show these payments.
- DOGE derives P2PKH addresses; on `testnet` it needs a `tpub`.
- Each coin's key object has its own type (`BtcKeyConfig`, `LtcKeyConfig`, `DogeKeyConfig`, `TronKeyConfig`, `XmrKeyConfig`), so a misspelt field is a compile error.
- XMR uses subaddresses of account 0 and needs only the private view key, which can see incoming payments but cannot spend. **XMR indexes start at 1**: index 0 is the primary address, which the wallet also uses for change, so it is refused.

**Test networks.** `network: 'testnet'` selects BTC testnet, LTC testnet, DOGE testnet, TRON Nile and, for XMR, testnet or stagenet: the SDK reads which one from the primary address (`9…`/`A…` testnet, `5…` stagenet). A mainnet wallet on `testnet`, or a test wallet on `mainnet`, throws `NeoPayConfigError`.

**XMR balances.** Pass `customBalanceFetchers.XMR` backed by a view-only wallet you run, such as `monero-wallet-rpc`: look up the subaddress with `get_address_index`, list its incoming transfers with `get_transfers`, and add up the amounts (in atomic units, 1e12 per XMR) that have at least `minConfirmations` confirmations. Make sure the wallet's subaddress lookahead (`set_subaddress_lookahead`) covers the indexes you issue. See the monero-wallet-rpc documentation for the details.

**Proxies.** Every request goes through `customFetch` when you set one, otherwise through Node.js's global `fetch`. To use a proxy, either pass a `customFetch` that routes through your proxy client, or run Node.js 24+ (or 22.21+) with `NODE_USE_ENV_PROXY=1` and `HTTPS_PROXY` set. The old `proxyUrl` option was never applied; setting it without `customFetch` now throws `NeoPayConfigError`.

### 7. Options Reference

| Option | Default | Meaning |
| :--- | :--- | :--- |
| `network` | `'mainnet'` | `'mainnet'` or `'testnet'` (section 6). |
| `minConfirmations` | `1` | Confirmations a payment needs before it counts; `0` also counts unconfirmed payments. |
| `minConfirmationsByCoin` | — | Per-coin `minConfirmations`, such as `{ BTC: 3 }`. |
| `defaultExpirationMinutes` | — | Expiry for every order; `verifyPaymentStatus` then needs `createdAt`. |
| `defaultTolerancePercentage` | `0` | Accepted underpayment, from 0 up to but not including 100. |
| `requireUnusedAddress` | `false` | `createPaymentRequest` refuses an address that has already received funds. |
| `requestTimeoutMs` | `10000` | How long one HTTP request may take. |
| `customFetch` | global `fetch` | Your own HTTP client, for proxies or tests. |
| `customPriceProvider` / `customPriceProviders` | — | Your exchange rate source, for all coins or per coin. |
| `customBalanceFetcher` / `customBalanceFetchers` | — | Your balance source, for all coins or per coin. |
| `fallbackToPublicApis` | `false` | Fall back to the public APIs when a custom source fails. |
| `proxyUrl` | — | Deprecated: never applied, and refused without `customFetch`. |

---

## 🔌 Custom Dependency Injections

**A custom source is the only source.** When you set a custom price provider or balance fetcher for a coin, the SDK uses only that source for the coin. If it fails, or returns something other than a positive price or a non-negative amount, the call throws, and no address or price request goes to a public API. Set `fallbackToPublicApis: true` to fall back to the built-in public APIs instead.

### Custom Price Provider
Override exchange rate fetching globally or per-coin using your own cache or oracle service:

```typescript
const neopay = new NeoPayEngine({
  keys: { ... },
  options: {
    customPriceProviders: {
      BTC: async (coin, fiatCurrency) => {
        // e.g. Fetch rate from local Redis cache or private exchange service
        return 3050000;
      },
    },
  },
});
```

### Custom Balance Fetcher
Query on-chain balances directly from your own self-hosted Full Node RPC:

```typescript
const neopay = new NeoPayEngine({
  keys: { ... },
  options: {
    customBalanceFetchers: {
      BTC: async (coin, address, { minConfirmations, network }) => {
        // e.g. Query your Bitcoin Core node RPC.
        // Return the total received by the address in whole coins,
        // counting only payments with at least minConfirmations confirmations.
        return 0.005;
      },
    },
  },
});
```

---

## 🛠 Demo

`examples/demo.ts` runs a full request-and-verify flow offline, with a custom price provider and balance fetcher. It ships with the package:

```bash
npx tsx node_modules/neopay-sdk/examples/demo.ts
```

---

## 📄 License

Distributed under the MIT License. See `LICENSE` for more information.
