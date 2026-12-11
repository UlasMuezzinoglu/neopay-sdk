# neopay-sdk (v2.0.1)

> **Node.js ve TypeScript İçin Durumsuz (Stateless) ve Bağımsız Çoklu Kripto Ödeme SDK'sı**

[![CI](https://github.com/UlasMuezzinoglu/neopay-sdk/actions/workflows/ci.yml/badge.svg)](https://github.com/UlasMuezzinoglu/neopay-sdk/actions/workflows/ci.yml)
[![English README](https://img.shields.io/badge/Language-English-blue.svg)](https://www.npmjs.com/package/neopay-sdk)

`neopay-sdk`, Node.js ve TypeScript ortamında çalışan, veritabanı (DB) veya dahili cron bağımlılığı bulunmayan, tamamen durumsuz (Stateless), 3. parti ödeme işlemcisi olmadan doğrudan cihaz cüzdanları (HD Wallet `XPUB`, `ZPUB`, `Ltub`, `TPUB`, `VPUB`, `DGUB` ve view key'den Monero subaddress) üzerinden kripto ödeme adresi türeten, canlı kur çevrimi yapan ve on-chain bakiye doğrulaması sağlayan açık kaynaklı bir kütüphanedir.

---

## 📌 Öne Çıkan Özellikler

- ⚡ **Stateless & Zero-Storage**: Kütüphane içerisinde veritabanı bağlantısı veya şema bulunmaz. Sipariş indeksleri, tutarlar ve ayarlar tamamen parametrik iletilir.
- 🕒 **Cron Bağımsızlığı & Saf Metodlar**: Arka plan işi veya zamanlanmış görev çalıştırmaz. Geliştiricinin kendi uygulamasından tetikleyebileceği `createPaymentRequest` ve `verifyPaymentStatus` saf (pure) metodlarını sunar.
- 🔒 **Doğrudan HD Cüzdan Türetimi**: 3. parti ödeme işlemcisi olmadan kendi extended public key'lerinizle (hesap anahtarları, bkz. bölüm 6) güvenli ödeme adresleri türetir. Harcama yetkisi veren hiçbir özel anahtar istenmez ve sunucularınızda saklanmaz; Monero yalnızca gelen ödemeleri görebilen, harcama yapamayan private view key ister.
- 🌐 **Mainnet & Testnet Desteği**: Tek bir opsiyonla (`network: 'testnet'`) canlı ve test ağları arasında geçiş yapabilme yeteneği.
- 🛡️ **Finansal Güvenlik Güvencesi**: Varsayılan tolerans marjı **%0**'dır. Kullanıcı açıkça tolerans belirtmedikçe %100 tam ödeme zorunludur.
- 🔌 **Esnek Servis Enjeksiyonu**: Dahili public kur (CoinGecko / Binance) ve bakiye servisleri (Mempool, Litecoinspace, Blockcypher, Dogechain, TronGrid) hazırdır; `customPriceProviders` ve `customBalanceFetchers` ile coin bazında kendi kaynaklarınızla değiştirilebilir.
- 🛰️ **Custom Fetch ve Proxy**: `customFetch` ile bütün istekler kendi HTTP istemciniz veya proxy'niz üzerinden geçirilebilir (bkz. bölüm 6).

---

## 🚀 Desteklenen Kripto Paralar

| Kripto Para | Sembol | Adres Tipi | Desteklenen Anahtarlar | Dahili Bakiye Servisi |
| :--- | :--- | :--- | :--- | :--- |
| **Bitcoin** | `BTC` | Native SegWit (`bc1q...` / `tb1q...`) | `XPUB`, `ZPUB`, `TPUB`, `VPUB` | Mempool.space API |
| **Litecoin** | `LTC` | Native SegWit (`ltc1q...` / `tltc1q...`) | `XPUB`, `ZPUB`, `Ltub`, `TPUB` | Litecoinspace.org & Blockcypher API |
| **TRON USDT** | `USDT_TRON` / `USDT` | TRC-20 Kontratı (`T...`) | TRON `XPUB` | TronGrid TRC-20 transfer geçmişi (Mainnet & Nile) |
| **Dogecoin** | `DOGE` / `DOGECOIN` | P2PKH (`D...` / `n...`) | `XPUB`, `DGUB`, `ZPUB`, `TPUB` | Blockcypher ➡️ Dogechain |
| **Monero** | `XMR` | Subaddress (`8...`; test: `7...` / `B...`), index ≥ 1 | Primary Address + View Key | Dahili servis yok: `customBalanceFetchers.XMR` verilmeli |

---

## 📦 Kurulum

Node.js 22 veya üzeri gerekir (22, 24 ve 26'da test edildi).

npm ile kurulum:
```bash
npm install neopay-sdk
```

yarn ile kurulum:
```bash
yarn add neopay-sdk
```

pnpm ile kurulum:
```bash
pnpm add neopay-sdk
```

---

## 💡 Hızlı Başlangıç Rehberi

### 1. İstemciyi (Client) Yapılandırma (`src/config/NeoPayConfig.ts`)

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
    network: 'mainnet',               // 'mainnet' (varsayılan) veya 'testnet'
    defaultExpirationMinutes: 60,      // Sipariş süresi (Opsiyonel); verilirse verifyPaymentStatus createdAt ister
    defaultTolerancePercentage: 0,     // Tolerans marjı % (Varsayılan %0 - Tam ödeme zorunlu)
  },
});
```

### 2. Ödeme Adresi ve Kripto Tutarı Oluşturma

```typescript
const paymentRequest = await neopay.createPaymentRequest({
  coin: 'BTC',
  index: 42,           // Sipariş indeks numarası
  fiatAmount: 15000,   // Ürün tutarı
  fiatCurrency: 'TRY', // Para birimi (TRY, USD, EUR vb.)
});

console.log(paymentRequest);
/*
Çıktı:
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

### 3. Ödeme Durumunu Doğrulama (Pure Function)

```typescript
const statusResult = await neopay.verifyPaymentStatus({
  coin: 'BTC',
  address: paymentRequest.address,
  expectedCryptoAmount: paymentRequest.expectedCryptoAmount,
  createdAt: order.createdAt, // Siparişin oluşturulma zamanı; süre verildiyse zorunlu
  expirationMinutes: 60,  // Opsiyonel
  tolerancePercentage: 1,  // Opsiyonel (%1 tolerans)
});

console.log(statusResult);
/*
Çıktı:
{
  status: "PAID",          // 'PENDING' | 'CONFIRMING' | 'PAID' | 'PARTIALLY_PAID' | 'EXPIRED'
  paidAmount: 0.005,       // onaylı ödemelerle toplam gelen
  currentBalance: 0.005,   // paidAmount ile aynı (kullanımdan kalkacak)
  pendingAmount: 0,        // gelmiş ama onay eşiğinin altında
  minConfirmations: 1,
  isPaid: true
}
*/
```

---

### 4. Onaylar ve Hatalar

Bir ödeme, **1 onay** aldığında (varsayılan) siparişe sayılır. Onaylanmamış (mempool) işlemler hâlâ geri çekilebildiği için yalnızca `minConfirmations: 0` ile açıkça istenirse sayılır. Eşik genel olarak, coin bazında veya çağrı bazında ayarlanabilir:

```typescript
const neopay = new NeoPayEngine({
  keys: { ... },
  options: {
    minConfirmations: 1,                         // tüm coinler için varsayılan
    minConfirmationsByCoin: { BTC: 3, LTC: 6 },  // coin bazında
  },
});

await neopay.verifyPaymentStatus({ coin: 'BTC', address, expectedCryptoAmount, minConfirmations: 6 }); // çağrı bazında
```

TRON'da 1 ve üzeri her eşik, yalnızca TronGrid'in onaylı saydığı transferleri sayar; bunlar zincirin yaklaşık bir dakika gerisinden gelir. Dahili DOGE servisleri yalnızca 0 veya 1 onayı kontrol edebilir; daha yüksek eşik için özel bakiye sorgulayıcı gerekir.

Okunamayan bir bakiye asla 0 olarak raporlanmaz. `verifyPaymentStatus` bu durumda hata fırlatır; böylece bir API kesintisi ödenmiş bir siparişi `PENDING` veya `EXPIRED` yapamaz:

```typescript
import { BalanceUnavailableError, NeoPayConfigError } from 'neopay-sdk';

try {
  const status = await neopay.verifyPaymentStatus({ ... });
} catch (err) {
  if (err instanceof BalanceUnavailableError) {
    // Durum bilinmiyor: siparişe dokunmayın, daha sonra tekrar kontrol edin. err.causes her servisin hatasını listeler.
  } else if (err instanceof NeoPayConfigError) {
    // Ayar veya parametre hatalı: tekrar denemek işe yaramaz.
  }
}
```

`createPaymentRequest`, istenen fiat para biriminde kur dönen bir kaynak bulamazsa `ExchangeRateUnavailableError` fırlatır. Başka bir para biriminden verilen kur asla kullanılmaz.

**Zaman aşımı.** Her HTTP isteği en fazla `requestTimeoutMs` (varsayılan 10000 ms) sürebilir. Zaman aşımına uğrayan istek başarısız bir servis sayılır: sıradaki servise geçilir, hiçbiri yanıt vermezse çağrı `BalanceUnavailableError` veya `ExchangeRateUnavailableError` fırlatır. Sınır istek başınadır; BTC veya LTC'de derin onay kontrolü 41 isteğe kadar çıkabilir (zincir ucu ve 40 geçmiş sayfası).

### 5. Durumlar, Index Tekrarı ve Doğrulama

| Durum | Anlamı |
| :--- | :--- |
| `PAID` | Onaylı tutar siparişi karşılıyor (tolerans dahilinde). |
| `CONFIRMING` | Tutarın tamamı geldi, ama bir kısmı henüz onay eşiğinin altında. Süresi asla dolmaz. |
| `PARTIALLY_PAID` | Siparişten azı geldi (onaylı ya da onaysız) ve süresi dolmadı. |
| `EXPIRED` | Tutarın tamamı gelmeden süre doldu. |
| `PENDING` | Henüz hiçbir şey gelmedi. |

**Tutarın anlamı.** `paidAmount`, bütün coinlerde adresin şu anki bakiyesi değil, adrese **bugüne kadar gelen toplam** tutardır. Bu yüzden ödeme adresindeki parayı başka bir cüzdana aktarmak, ödenmiş bir siparişi asla ödenmemiş hale getirmez. `pendingAmount`, gelmiş ama henüz onay eşiğinin altında kalan tutardır.

**Her siparişe bir index.** Tutar toplam gelen olduğu için iki kez kullanılan bir index, ilk siparişin ödemesini ikinci siparişe de sayar. Index'i siparişle birlikte saklayın ve asla tekrar kullanmayın. `requireUnusedAddress: true` (genel veya çağrı bazında) verilirse `createPaymentRequest` önce adresi kontrol eder; adres daha önce para almışsa `AddressInUseError` fırlatır. Her istekte bir bakiye sorgusu ekler.

**Geç ödemeler.** Tam ödeme, süre dolduktan sonra onaylansa bile `PAID` sayılır; çünkü SDK işlem bazında zaman bilgisi olmadan bir ödemenin ne zaman geldiğini bilemez. Süresi dolmuş kurdan yapılan ödemeleri reddetmek için `EXPIRED` durumunu kendi tarafınızda saklayın ve sonrasında gelen ödemeyi geç ödeme olarak ele alın. Ağın zamanında gördüğü bir ödeme `CONFIRMING` görünür, asla `EXPIRED` olmaz.

**`CONFIRMING` için süre sınırı yoktur.** SDK durum tutmadığı için hiç onaylanmayan bir ödeme (örneğin mempool'dan düşen bir işlem) `CONFIRMING` olarak kalır. Ne kadar bekleyeceğinize kendi tarafınızda bir üst sınır koyun. Sipariş henüz karşılanmadığında kontrol onaysız tutarı da okur; bu okuma başarısız olursa, `CONFIRMING` ile `EXPIRED` arasında tahmin yürütmek yerine çağrının tamamı `BalanceUnavailableError` fırlatır.

**Doğrulama.** İşe yaramayacak bir parametre, hiçbir istek atılmadan `NeoPayConfigError` fırlatır:
- constructor'da: 1 ile 2³¹−1 arasında tam sayı olmayan `requestTimeoutMs`, ya da `customFetch` olmadan verilmiş `proxyUrl`;
- 0 ile 2³¹−1 arasında tam sayı olmayan `index` (XMR'da 1'den başlar);
- pozitif sayı olmayan `fiatAmount` veya `expectedCryptoAmount`;
- 2 ile 10 harf arasında olmayan fiat para birimi kodu;
- 0'ın altında veya 100 ve üzeri `tolerancePercentage`;
- 0 veya üzeri tam sayı olmayan `minConfirmations`;
- pozitif olmayan `expirationMinutes`;
- `createdAt` olmadan verilmiş süre, ya da tarih olmayan bir `createdAt`;
- boş adres, bilinmeyen coin, ya da eksik, geçersiz veya özel anahtar (extended public key verin, asla `xprv` vermeyin).

Kripto tutarı coinin ondalık hassasiyetinde 0'a yuvarlanan bir sipariş de, kur çekildikten sonra `NeoPayConfigError` fırlatır.

### 6. Anahtarlar, Ağlar ve Proxy

**Hangi anahtar verilmeli.** Adresler, verdiğiniz extended public key'in altında `0/<index>` yolunda türetilir; bu yüzden master key değil, hesap anahtarı (örneğin `m/84'/0'/0'`) verin.
- BTC ve LTC, anahtarın ön ekinden (`xpub`, `zpub`, `Ltub`, `tpub`) bağımsız olarak her zaman native SegWit (P2WPKH) adres türetir. Native SegWit (BIP84) hesabının anahtarını verin: anahtarı legacy hesap olarak izleyen bir cüzdan yalnızca legacy adreslere bakar ve bu ödemeleri göstermez.
- DOGE, P2PKH adres türetir; `testnet`'te `tpub` ister.
- Her coinin anahtar nesnesinin kendi tipi vardır (`BtcKeyConfig`, `LtcKeyConfig`, `DogeKeyConfig`, `TronKeyConfig`, `XmrKeyConfig`); yanlış yazılmış bir alan derleme hatası verir.
- XMR, 0 numaralı hesabın subaddress'lerini kullanır ve yalnızca private view key ister; bu anahtar gelen ödemeleri görür ama harcama yapamaz. **XMR index'leri 1'den başlar**: index 0 ana adrestir ve cüzdan para üstünü de oraya gönderdiği için reddedilir.

**Test ağları.** `network: 'testnet'`; BTC testnet, LTC testnet, DOGE testnet, TRON Nile ve XMR için testnet ya da stagenet seçer. Hangisi olduğunu SDK ana adresten anlar (`9…`/`A…` testnet, `5…` stagenet). `testnet` ayarında mainnet cüzdanı ya da `mainnet` ayarında test cüzdanı verilirse `NeoPayConfigError` fırlatılır.

**XMR bakiyeleri.** Kendi çalıştırdığınız view-only bir cüzdana (örneğin `monero-wallet-rpc`) bağlanan bir `customBalanceFetchers.XMR` verin: subaddress'i `get_address_index` ile bulun, gelen transferlerini `get_transfers` ile listeleyin ve en az `minConfirmations` onayı olan tutarları toplayın (atomik birim; 1 XMR = 1e12). Cüzdanın subaddress lookahead ayarının (`set_subaddress_lookahead`) verdiğiniz index'leri kapsadığından emin olun. Ayrıntılar için monero-wallet-rpc belgelerine bakın.

**Proxy.** `customFetch` verildiyse bütün istekler ondan, verilmediyse Node.js'in global `fetch`'inden geçer. Proxy kullanmak için ya proxy istemcinizi kullanan bir `customFetch` verin, ya da Node.js 24+ (veya 22.21+) sürümünü `NODE_USE_ENV_PROXY=1` ve `HTTPS_PROXY` ile çalıştırın. Eski `proxyUrl` seçeneği hiç uygulanmıyordu; `customFetch` olmadan verilirse artık `NeoPayConfigError` fırlatır.

### 7. Ayarlar

| Ayar | Varsayılan | Anlamı |
| :--- | :--- | :--- |
| `network` | `'mainnet'` | `'mainnet'` veya `'testnet'` (bölüm 6). |
| `minConfirmations` | `1` | Bir ödemenin sayılması için gereken onay; `0` onaysız ödemeleri de sayar. |
| `minConfirmationsByCoin` | — | Coin bazında `minConfirmations`, örneğin `{ BTC: 3 }`. |
| `defaultExpirationMinutes` | — | Bütün siparişler için süre; bu durumda `verifyPaymentStatus` `createdAt` ister. |
| `defaultTolerancePercentage` | `0` | Kabul edilen eksik ödeme yüzdesi; 0 dahil, 100 hariç. |
| `requireUnusedAddress` | `false` | `createPaymentRequest`, daha önce para almış bir adresi reddeder. |
| `requestTimeoutMs` | `10000` | Tek bir HTTP isteğinin en fazla süresi. |
| `customFetch` | global `fetch` | Proxy veya test için kendi HTTP istemciniz. |
| `customPriceProvider` / `customPriceProviders` | — | Bütün coinler veya coin bazında kendi kur kaynağınız. |
| `customBalanceFetcher` / `customBalanceFetchers` | — | Bütün coinler veya coin bazında kendi bakiye kaynağınız. |
| `fallbackToPublicApis` | `false` | Özel kaynak hata verirse public API'lere geçer. |
| `proxyUrl` | — | Kullanımdan kalktı: hiç uygulanmıyordu, `customFetch` olmadan reddedilir. |

---

## 🔌 Harici Servis Enjeksiyonları (Dependency Injection)

**Özel kaynak tek kaynaktır.** Bir coin için özel kur sağlayıcı veya bakiye sorgulayıcı verdiğinizde SDK o coin için yalnızca o kaynağı kullanır. Kaynak hata verirse ya da pozitif bir kur veya negatif olmayan bir tutar dışında bir şey döndürürse çağrı hata fırlatır ve hiçbir adres veya kur isteği public API'lere gitmez. Bunun yerine dahili public API'lere geçilmesini istiyorsanız `fallbackToPublicApis: true` verin.

### Özel Kur Sağlayıcı (Custom Price Provider)
İster tüm coinler için genel, ister coin bazlı özel kur sağlayıcı tanımlayabilirsiniz:

```typescript
const neopay = new NeoPayEngine({
  keys: { ... },
  options: {
    customPriceProviders: {
      BTC: async (coin, fiatCurrency) => {
        // Örn: Kendi Redis cache'inizden veya özel FX servisinizden kur dönme
        return 3050000;
      },
    },
  },
});
```

### Özel Bakiye Sorgulayıcı (Custom Balance Fetcher)
Kendi Full Node'unuzdan bakiye sorgulamak isterseniz:

```typescript
const neopay = new NeoPayEngine({
  keys: { ... },
  options: {
    customBalanceFetchers: {
      BTC: async (coin, address, { minConfirmations, network }) => {
        // Örn: Kendi Bitcoin Node RPC'nizden bakiye sorgulama.
        // Adrese toplam gelen tutarı coin cinsinden dönün;
        // yalnızca en az minConfirmations onaylı ödemeleri sayın.
        return 0.005;
      },
    },
  },
});
```

---

## 🛠 Demo

`examples/demo.ts`, özel kur sağlayıcı ve bakiye sorgulayıcıyla tam bir ödeme isteği ve doğrulama akışını internet bağlantısı olmadan çalıştırır. Paketle birlikte gelir:

```bash
npx tsx node_modules/neopay-sdk/examples/demo.ts
```

---

## 📄 Lisans

Bu proje MIT Lisansı altında açık kaynak olarak sunulmaktadır. Ayrıntılar için `LICENSE` dosyasına bakın.
