// Smoke test of the built package, in both formats consumers load: `node scripts/smoke-dist.mjs [distDir]`.
// The unit tests run against src/ only; this catches bundling and CommonJS interop faults.
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const dist = resolve(process.argv[2] ?? 'dist');
const require = createRequire(import.meta.url);
const formats = {
  esm: await import(pathToFileURL(resolve(dist, 'index.js')).href),
  cjs: require(resolve(dist, 'index.cjs')),
};

// BIP32 test vector 1: the master key and its m/44'/195'/0' child.
const XPUB = 'xpub661MyMwAqRbcFtXgS5sYJABqqG9YLmC4Q1Rdap9gSE8NqtwybGhePY2gZ29ESFjqJoCu1Rupje8YtGqsefD265TMg7usUDFdp6W1EGMcet8';
const TRON_XPUB = 'xpub6Bs4tgnLVqXrzkUc298sbaM8KKLtxhndvxiXNXfQkjUCaFA28YjLRfnF3sPfaV7ZSub5ui2USq45Tzto2Q1s8zoWW61rPy8DpqPNWS8ySE7';
const LTUB = 'Ltub2SSUS19CirucWFod2ZsYA2J4v4U76YiCXHdcQttnoiy5aGanFHCPDBX7utfG6f95u1cUbZJNafmvzNCzZZJTw1EmyFoL8u1gJbGM8ipu491';
const DGUB = 'dgub8kXBZ7ymNWy2S8Q3jNgVjFUm5ZJ3QLLaSTdAA89ukSv7Q6MSXwE14b7Nv6eDpE9JJXinTKc8LeLVu19uDPrm5uJuhpKNzV2kAgncwo6bNpP';
const TRON_ADDRESS = 'TJzXt1sZautjqXnpjQT4xSCBHNSYgBkDr3';
const USDT = 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t';

const transfers = async () =>
  new Response(
    JSON.stringify({
      success: true,
      data: [{ type: 'Transfer', to: TRON_ADDRESS, value: '5000000', token_info: { address: USDT, decimals: 6 } }],
      meta: {},
    }),
    { headers: { 'content-type': 'application/json' } }
  );

const { createWalletKeys, MoneroNetworkType } = await import('monero-ts');
const wallet = await createWalletKeys({ networkType: MoneroNetworkType.MAINNET });
const xmrKeys = { primaryAddress: await wallet.getPrimaryAddress(), privateViewKey: await wallet.getPrivateViewKey() };
const xmrExpected = await wallet.getAddress(0, 3);

const checks = {
  'BTC xpub': [(m) => new m.BtcDriver().deriveAddress(0, { xpub: XPUB }), 'bc1qp5wfcq48h6d63wyy9qz0awtpfqwwv4sma86mhz'],
  'LTC Ltub': [(m) => new m.LtcDriver().deriveAddress(0, { xpub: LTUB }), 'ltc1qp5wfcq48h6d63wyy9qz0awtpfqwwv4smemql0j'],
  'DOGE dgub = xpub': [(m) => new m.DogeDriver().deriveAddress(0, { dgub: DGUB }), (m) => new m.DogeDriver().deriveAddress(0, { xpub: XPUB })],
  'TRON address': [(m) => new m.TronDriver().deriveAddress(0, { xpub: TRON_XPUB }), 'TFQBxYkiAo4Ga453M9GcxWHFdMGjjs1LBN'],
  'TRON verify': [
    async (m) =>
      (await new m.NeoPayEngine({ keys: {}, options: { customFetch: transfers } }).verifyPaymentStatus({
        coin: 'USDT_TRON', address: TRON_ADDRESS, expectedCryptoAmount: 5,
      })).status,
    'PAID',
  ],
  'XMR subaddress': [(m) => new m.XmrDriver().deriveAddress(3, xmrKeys), xmrExpected],
};

let failed = 0;
for (const [format, mod] of Object.entries(formats)) {
  for (const [name, [run, expected]] of Object.entries(checks)) {
    const settle = async (fn) => {
      try {
        return await fn();
      } catch (err) {
        return `throws ${err.message}`;
      }
    };
    const want = await settle(() => (typeof expected === 'function' ? expected(mod) : expected));
    const actual = await settle(() => run(mod));
    const ok = actual === want;
    if (!ok) failed++;
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${format} ${name}${ok ? '' : `: got ${actual}, want ${want}`}`);
  }
}
process.exit(failed === 0 ? 0 : 1);
