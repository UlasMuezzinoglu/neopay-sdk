import { BIP32Factory } from 'bip32';
import * as ecc from 'tiny-secp256k1';
import { NeoPayEngine } from '../src/index.js';

const bip32 = BIP32Factory(ecc);

// Generate valid deterministic BIP32 xpub for demonstration
const seed = Buffer.from('000102030405060708090a0b0c0d0e0f', 'hex');
const rootNode = bip32.fromSeed(seed);
const DEMO_VALID_XPUB = rootNode.neutered().toBase58();

async function main() {
  console.log('====================================================');
  console.log('          NeoPay SDK Interactive Demo.              ');
  console.log('====================================================\n');

  // 1. Initialize NeoPay Engine
  const neopay = new NeoPayEngine({
    keys: {
      BTC: { xpub: DEMO_VALID_XPUB },
      USDT_TRON: { xpub: DEMO_VALID_XPUB },
    },
    options: {
      defaultExpirationMinutes: 60,
      defaultTolerancePercentage: 1, // 1% tolerance margin
      customPriceProviders: {
        BTC: async (coin, fiat) => 3050000, // Custom BTC price: 3,050,000 TRY
      },
      customBalanceFetchers: {
        BTC: async (coin, address) => 0.005, // Simulated balance fetcher returning 0.005 BTC
      },
    },
  });

  // 2. Create Payment Request for a 15,000 TRY Order
  console.log('1. Creating Payment Request (15,000 TRY in BTC)...');
  const paymentRequest = await neopay.createPaymentRequest({
    coin: 'BTC',
    index: 42,
    fiatAmount: 15000,
    fiatCurrency: 'TRY',
  });

  console.log('----------------------------------------------------');
  console.log('Derived Address      :', paymentRequest.address);
  console.log('Crypto Type          :', paymentRequest.cryptoType);
  console.log('Expected Amount      :', paymentRequest.expectedCryptoAmount, 'BTC');
  console.log('Exchange Rate        :', paymentRequest.exchangeRate, 'TRY');
  console.log('Explorer URL         :', paymentRequest.explorerUrl);
  console.log('Derivation Index     :', paymentRequest.derivationIndex);
  console.log('----------------------------------------------------\n');

  // 3. Verify Payment Status
  console.log('2. Verifying Payment Status...');
  const statusResult = await neopay.verifyPaymentStatus({
    coin: 'BTC',
    address: paymentRequest.address,
    expectedCryptoAmount: paymentRequest.expectedCryptoAmount,
    createdAt: new Date(),
    expirationMinutes: 60,
    tolerancePercentage: 1,
  });

  console.log('----------------------------------------------------');
  console.log('Current Balance      :', statusResult.currentBalance, 'BTC');
  console.log('Paid Amount          :', statusResult.paidAmount, 'BTC');
  console.log('Payment Status       :', statusResult.status);
  console.log('Is Paid?             :', statusResult.isPaid ? 'YES' : 'NO');
  console.log('----------------------------------------------------\n');

  console.log('====================================================');
  console.log('              Demo Successfully Ran!                ');
  console.log('====================================================');
}

main().catch((err) => {
  console.error('Demo execution failed:', err);
});
