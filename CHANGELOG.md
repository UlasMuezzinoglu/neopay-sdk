# Changelog

## 2.0.1 (2026-12-10)

No code changes.

### Added

- `repository`, `homepage` and `bugs` in `package.json`: npm links the package to its public GitHub repository and issue tracker.

## 2.0.0 (2026-12-10)

Breaking changes that fix wrong payment states and prices.

### Fixed

- **Exchange rates in the wrong currency.** When CoinGecko failed, the Binance fallback used a fixed TRY pair (or a USDT pair for XMR) whatever fiat was requested, so a USD order for BTC was priced with the BTC/TRY rate and asked for about 1/39 of the amount. The fallback now uses the pair for the requested fiat, or a cross rate through USDT when both legs exist, and otherwise throws `ExchangeRateUnavailableError`.
- **Unreadable balances reported as 0.** Every driver returned 0 when its balance APIs failed, which could mark a paid order `PENDING` or `EXPIRED`. `fetchBalance` and `verifyPaymentStatus` now throw `BalanceUnavailableError`, with each provider's failure in `causes`.
- **Unconfirmed payments counted as paid.** BTC, LTC and DOGE counted mempool transactions, which can still be double-spent. A payment now needs 1 confirmation by default (see `minConfirmations`).
- **XMR balance silently 0.** XMR has no built-in balance source; without `customBalanceFetchers.XMR` the call now throws `NeoPayConfigError` instead of returning 0.
- **Invalid TRON testnet USDT contract.** The Nile USDT contract address had an invalid checksum, so testnet balances could never be read. It is now `TXYZopYRdj2D9XRtbG411XZZ3kM5VkAeBf`.
- **TRON requests bypassed `customFetch`.** TRON balances are now read over TronGrid's HTTP API through `customFetch`, like every other request.
- **API tokens in error messages.** A failed request whose error quoted its URL put the Blockcypher token into the error. Errors now name only the host. When a quoted message comes from the network layer, the request's query string (raw and decoded), token-shaped parameters and the TronGrid key header are redacted from it (best effort).
- **Addresses could rewrite request URLs.** Addresses are now URL-encoded, so a `?` or `#` in one cannot change the query that carries an API token.
- **Upper-case bech32 addresses.** BTC and LTC bech32 addresses are matched case-insensitively, so an address copied from a QR code in upper case is no longer read as unpaid.
- **DOGE `apiKey` rejected by the types.** `PaymentKeysConfig.DOGE` and `DOGECOIN` now accept the Blockcypher `apiKey` the driver already read.
- **Balances meant different things per coin.** TRON read the current USDT balance and the Dogechain fallback read the current DOGE balance, while BTC and LTC read the total received. Moving funds out of a payment address could turn a paid order back into unpaid. Every coin now reports the total ever received: TRON from TronGrid's TRC-20 transfer history, Dogechain from its `address/received` endpoint.
- **An unconfirmed full payment could expire.** With confirmations required, a customer who paid in time saw `PENDING` and then `EXPIRED`. Such orders are now `CONFIRMING`, which never expires.
- **Arguments were not validated.** A tolerance of 100% marked an empty address as paid, an expected amount of 0 was paid at once, a negative fiat amount produced a negative crypto amount, a hardened or fractional index produced bip32 errors, and an expiry without a valid `createdAt` silently never expired. All of these now throw `NeoPayConfigError` before any request; an amount that rounds to 0 at the coin's decimals throws it too, once the price is known.
- **Ltub keys were rejected.** The LTC driver looked for an `ltpub` prefix, which no key has, so `Ltub` keys failed with "Invalid network version".
- **XMR stagenet wallets could not derive addresses.** `network: 'testnet'` always meant Monero testnet, while the explorer links pointed at stagenet. The SDK now reads testnet or stagenet from the primary address and links to the matching explorer.
- **`proxyUrl` was ignored.** The option was documented but never applied, so requests went out directly. It now throws `NeoPayConfigError` unless `customFetch` is set; see "Proxies" in the README.
- **The CommonJS build broke every bs58check call.** Bundled to CommonJS, `bs58check` arrived as its whole `exports` object, so `encode` and `decode` were undefined under `require()`. DOGE `dgub` keys failed there: the old code swallowed the error and passed the key on unconverted. `scripts/smoke-dist.mjs` (`npm run test:dist`) now checks the built package in both formats and runs before every publish.
- **Requests could hang for minutes.** No request had a timeout, so one silent API stalled `verifyPaymentStatus`. Each request now gives up after `requestTimeoutMs` (default 10000 ms) and the next provider is tried.
- **A failing custom source fell back to public APIs silently.** A custom balance fetcher that failed sent the address to the public APIs, and a custom price provider that failed was replaced by the market rate, without telling the caller. A custom source is now the only source unless `fallbackToPublicApis` is set.
- **DOGE key errors.** An invalid key was passed on silently and a mainnet key on `testnet` failed with "Invalid network version"; both now throw `NeoPayConfigError` with an explanation.
- **Invalid and private keys.** A malformed BTC, LTC or TRON key threw a plain bip32 error, and an extended private key (`xprv`) was silently accepted for BTC, LTC and TRON, which invited keeping spending keys on the server. Both now throw `NeoPayConfigError`; the key never appears in the message.
- **Key types.** `tpub` and `vpub` were missing from the BTC key type and `tpub` from LTC, although the drivers accept them.
- **CommonJS consumers got the ESM type declarations.** The `exports` map pointed both `import` and `require` at `index.d.ts`; `require` now resolves `index.d.cts`.

### Security

- Dependencies updated: `bitcoinjs-lib` 7.0.5, `tiny-secp256k1` 2.2.5, `monero-ts` 0.11.23, and `vitest` 5 for development. `npm audit` goes from 16 advisories (3 critical) to 0.
- `tronweb` removed. It was used only to turn a public key into a TRON address, and it brought in `ethers`, `axios` and `ws`, which carried the last open advisories. The address is now computed with `@noble/hashes` (keccak-256), already a dependency of `bip32` and `bitcoinjs-lib`; it matched TronWeb on 1,500 indexes across three keys.

### Added

- `minConfirmations` (default 1), `minConfirmationsByCoin` and a per-call `minConfirmations` on `verifyPaymentStatus`. On TRON, 1 or more counts only transfers TronGrid reports as confirmed, about a minute behind the chain head. Deeper BTC and LTC thresholds walk the address's confirmed history.
- Error classes: `NeoPayError`, `NeoPayConfigError`, `BalanceUnavailableError`, `ExchangeRateUnavailableError`, `AddressInUseError`.
- The `CONFIRMING` status, and `pendingAmount` and `minConfirmations` on the verify result. When the order is not yet covered, verify makes a second read at 0 confirmations to tell `CONFIRMING`, `PARTIALLY_PAID` and `EXPIRED` apart.
- `requireUnusedAddress` (option and per call): `createPaymentRequest` throws `AddressInUseError` when the derived address has already received funds.
- `MAX_DERIVATION_INDEX` (2³¹−1).
- `requestTimeoutMs` and `DEFAULT_REQUEST_TIMEOUT_MS`; `fallbackToPublicApis`; the `DEFAULT_FIAT_CURRENCY` export.
- Per-coin key types: `BtcKeyConfig`, `LtcKeyConfig`, `DogeKeyConfig`, `TronKeyConfig`, `XmrKeyConfig`.
- `npm run typecheck` also checks the tests, including compile-time checks of the key types.
- The package ships `README_TR.md`, `CHANGELOG.md` and `examples/demo.ts`.
- `LICENSE` (MIT, as `package.json` already declared) and a `prepublishOnly` script that typechecks, tests and builds, so a publish cannot ship without `dist`.
- Custom balance fetchers receive a third argument, `{ minConfirmations, network }`.
- Fiat currency codes are validated before any request.
- Custom price providers receive the fiat code in upper case (`TRY`, not `try`), and `createPaymentRequest` reports the code it priced in, trimmed and upper-cased.
- `minConfirmationsByCoin` keys are matched case-insensitively.
- A custom TRON balance fetcher can serve addresses TronGrid cannot read; without one, an invalid TRON address throws `NeoPayConfigError`.

### Removed

- The SoChain v2 DOGE provider (`SOCHAIN_DOGE_API_BASE_URL`); the API no longer exists.
- `XMR_MAINNET_DAEMON_NODES` and `XMR_TESTNET_DAEMON_NODES`, which nothing used.
- The `tronweb` dependency.

### Changed

- `PaymentStatus` gains `CONFIRMING`; exhaustive `switch` statements need a new case.
- `PARTIALLY_PAID` also counts unconfirmed part payments.
- `currentBalance` is deprecated in favour of `paidAmount` (same value: a total received).
- `getDriver` throws `NeoPayConfigError` (still an `Error`) for an unknown coin.
- The TRON balance reads the transfer history instead of the contract's `balanceOf`.
- XMR index 0 throws `NeoPayConfigError`: it is the primary address, which also receives the wallet's change. XMR indexes start at 1.
- A missing key in the key configuration throws `NeoPayConfigError` (still an `Error`) for every coin.
- `proxyUrl` is deprecated and throws without `customFetch`.
- A custom balance fetcher or price provider is the only source for its coin; set `fallbackToPublicApis: true` for the old fallback.
- `normalizeDogeXpub` throws `NeoPayConfigError` for an invalid or unsupported key instead of returning it unchanged.
- `monero-ts` is loaded on the first XMR derivation instead of on import.
- `engines` requires Node.js 22 or later; tested on 22.24, 24.24 and 26.7.
- `XMR_TESTNET_EXPLORER_BASE_URL` points at testnet.xmrchain.net; stagenet has `XMR_STAGENET_EXPLORER_BASE_URL`.

### Changed for custom drivers

- `SingleKeyConfig` lists every built-in key field, and its index signature is `unknown` instead of `any`: custom fields need a type check before use.
- `ICryptoDriver.fetchBalance` takes a fourth argument, `minConfirmations`.
- `BaseCryptoDriver` subclasses declare `binanceBaseAsset` (for example `'BTC'`) in place of `binanceSymbol`.
