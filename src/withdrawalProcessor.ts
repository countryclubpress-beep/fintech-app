import type { WithdrawalRecord, WithdrawalStatus } from './types';

/**
 * Simulated withdrawal provider.
 *
 * This project is a browser-only demo: it has no backend, no bank, and no
 * payment provider. This module is the separate, asynchronous simulation
 * layer that stands in for a provider. It is driven by a Web Worker
 * (`withdrawalWorker.ts`) so processing does not depend on a screen staying
 * open. Every record is marked `simulated: true`.
 */

export const SIMULATED_PROVIDER = 'simulated' as const;

/** Delay before the simulated provider starts processing. Not a promised time. */
export const SIMULATED_PROCESSING_DELAY_MS = 1400;

/** Delay before the simulated provider reports a final result. Not a promised time. */
export const SIMULATED_FINAL_DELAY_MS = 5600;

/** Simulated bank rule, so a declined transfer can be tested. */
export const SIMULATED_DECLINE_THRESHOLD = 2500;

export const SIMULATED_DECLINE_REASON =
  'The bank declined this transfer because the amount is $2,500.00 or more.';

export type SimulatedOutcome = 'paid' | 'declined';

export type WithdrawalUpdateStatus = 'processing' | 'completed' | 'failed' | 'reversed';

export const WITHDRAWAL_STATUS_LABEL: Record<WithdrawalStatus, string> = {
  pending: 'Pending',
  processing: 'Processing',
  completed: 'Completed',
  failed: 'Failed',
  reversed: 'Reversed',
  cancelled: 'Cancelled',
};

export function isActiveWithdrawal(status: WithdrawalStatus): boolean {
  return status === 'pending' || status === 'processing';
}

export function simulatedOutcome(amount: number): SimulatedOutcome {
  return amount >= SIMULATED_DECLINE_THRESHOLD ? 'declined' : 'paid';
}

export function simulatedFinalStatus(amount: number): 'completed' | 'failed' {
  return simulatedOutcome(amount) === 'declined' ? 'failed' : 'completed';
}

/** Absolute provider timeline, calculated from the submission time. */
export function simulatedTimeline(createdAt: string): { processingAt: number; finalAt: number } {
  const parsed = Date.parse(createdAt);
  const start = Number.isFinite(parsed) ? parsed : Date.now();
  return {
    processingAt: start + SIMULATED_PROCESSING_DELAY_MS,
    finalAt: start + SIMULATED_FINAL_DELAY_MS,
  };
}

/** Create a unique withdrawal reference, for example SIM-WD-K7M2QX. */
export function createWithdrawalReference(existing: Array<{ reference: string }> = []): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const bytes = new Uint8Array(6);
    const cryptoObj = globalThis.crypto;
    if (cryptoObj && typeof cryptoObj.getRandomValues === 'function') {
      cryptoObj.getRandomValues(bytes);
    } else {
      for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
    }
    let code = '';
    for (const byte of bytes) code += alphabet[byte % alphabet.length];
    const reference = `SIM-WD-${code}`;
    if (!existing.some((item) => item.reference === reference)) return reference;
  }
  return `SIM-WD-${Date.now().toString(36).toUpperCase()}`;
}

/** Create an idempotency key for one withdrawal submission. */
export function createIdempotencyKey(): string {
  const cryptoObj = globalThis.crypto;
  if (cryptoObj && typeof cryptoObj.randomUUID === 'function') {
    return `wd_${cryptoObj.randomUUID()}`;
  }
  return `wd_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
}

/**
 * Pure transition list for a record at a given time.
 * The worker uses the same timeline. This helper is only a fallback for
 * browsers where Web Workers are not available.
 */
export function dueSimulatedTransitions(
  record: Pick<WithdrawalRecord, 'status' | 'createdAt' | 'amount'>,
  now = Date.now(),
): Array<{ status: WithdrawalUpdateStatus; reason?: string }> {
  if (record.status !== 'pending' && record.status !== 'processing') return [];
  const { processingAt, finalAt } = simulatedTimeline(record.createdAt);
  const steps: Array<{ status: WithdrawalUpdateStatus; reason?: string }> = [];
  let current: WithdrawalStatus = record.status;

  if (current === 'pending' && now >= processingAt) {
    steps.push({ status: 'processing' });
    current = 'processing';
  }
  if (current === 'processing' && now >= finalAt) {
    const finalStatus = simulatedFinalStatus(record.amount);
    steps.push(
      finalStatus === 'failed'
        ? { status: 'failed', reason: SIMULATED_DECLINE_REASON }
        : { status: 'completed' },
    );
  }
  return steps;
}
