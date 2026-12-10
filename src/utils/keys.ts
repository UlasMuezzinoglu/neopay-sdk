import type { BIP32Interface } from 'bip32';
import { NeoPayConfigError } from '../errors.js';

/**
 * Runs a bip32 key parse. A parse failure, or a private key where a public one belongs, becomes
 * NeoPayConfigError. The key itself never goes into the message.
 */
export function parseExtendedPublicKey(driver: string, coin: string, parse: () => BIP32Interface): BIP32Interface {
  let node: BIP32Interface;
  try {
    node = parse();
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    throw new NeoPayConfigError(
      `[NeoPay ${driver}] The ${coin} key is not a valid extended public key for this network (${reason}).`
    );
  }
  if (!node.isNeutered()) {
    throw new NeoPayConfigError(
      `[NeoPay ${driver}] The ${coin} key is a private key; pass the account's extended public key instead.`
    );
  }
  return node;
}
