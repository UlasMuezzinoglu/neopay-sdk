import { describe, it, expect, vi } from 'vitest';
import { NeoPayEngine, type BalanceFetchContext } from '../src/index.js';

const ADDRESS = 'bc1qp5wfcq48h6d63wyy9qz0awtpfqwwv4sma86mhz';
const HOUR_AGO = () => Date.now() - 61 * 60_000;

/** A balance source that knows `confirmed` (at the threshold) and `seen` (at 0 confirmations). */
function engineWith(confirmed: number, seen: number, options: object = {}) {
  const fetcher = vi.fn(async (_coin: string, _address: string, context: BalanceFetchContext) =>
    context.minConfirmations === 0 ? seen : confirmed
  );
  const engine = new NeoPayEngine({ keys: {}, options: { customBalanceFetcher: fetcher, ...options } });
  return { engine, fetcher };
}

const verify = (engine: NeoPayEngine, extra: object = {}) =>
  engine.verifyPaymentStatus({ coin: 'BTC', address: ADDRESS, expectedCryptoAmount: 0.01, ...extra });

describe('payment status', () => {
  it('is PAID when the confirmed amount covers the order, without a second read', async () => {
    const { engine, fetcher } = engineWith(0.01, 0.01);
    const result = await verify(engine);
    expect(result).toMatchObject({ status: 'PAID', isPaid: true, paidAmount: 0.01, pendingAmount: 0, minConfirmations: 1 });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('is CONFIRMING when the full amount is seen but not yet confirmed', async () => {
    const { engine } = engineWith(0, 0.01);
    expect(await verify(engine)).toMatchObject({ status: 'CONFIRMING', isPaid: false, paidAmount: 0, pendingAmount: 0.01 });
  });

  it('stays CONFIRMING after the expiry: the customer paid in time for the network to see it', async () => {
    const { engine } = engineWith(0, 0.01);
    const result = await verify(engine, { createdAt: HOUR_AGO(), expirationMinutes: 60 });
    expect(result.status).toBe('CONFIRMING');
  });

  it('is EXPIRED when the expiry passed and less than the order was seen', async () => {
    const { engine } = engineWith(0.002, 0.004);
    const result = await verify(engine, { createdAt: HOUR_AGO(), expirationMinutes: 60 });
    expect(result).toMatchObject({ status: 'EXPIRED', paidAmount: 0.002, pendingAmount: 0.002 });
  });

  it('is PARTIALLY_PAID when an unconfirmed part payment is seen before the expiry', async () => {
    const { engine } = engineWith(0, 0.004);
    expect((await verify(engine)).status).toBe('PARTIALLY_PAID');
  });

  it('is PENDING when nothing has arrived', async () => {
    const { engine } = engineWith(0, 0);
    expect(await verify(engine)).toMatchObject({ status: 'PENDING', pendingAmount: 0 });
  });

  it('rounds the pending amount to the coin decimals', async () => {
    const { engine } = engineWith(0.005, 0.0072);
    expect((await verify(engine)).pendingAmount).toBe(0.0022);
  });

  it('reads once at 0 confirmations, where nothing is pending', async () => {
    const { engine, fetcher } = engineWith(0.004, 0.004, { minConfirmations: 0 });
    expect(await verify(engine)).toMatchObject({ status: 'PARTIALLY_PAID', pendingAmount: 0, minConfirmations: 0 });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('counts a full payment as PAID even when it is confirmed after the expiry', async () => {
    const { engine } = engineWith(0.01, 0.01);
    const result = await verify(engine, { createdAt: Date.now() - 3 * 86_400_000, expirationMinutes: 60 });
    expect(result.status).toBe('PAID');
  });
});
