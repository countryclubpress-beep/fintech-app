import {
  SIMULATED_DECLINE_REASON,
  simulatedFinalStatus,
  simulatedTimeline,
  type WithdrawalUpdateStatus,
} from './withdrawalProcessor';

/**
 * Simulated withdrawal processor (Web Worker).
 *
 * The worker owns the processing schedule. It runs on its own thread, so it
 * keeps running when the user closes the withdrawal screen or moves to
 * another tab of the app. Records and money changes are applied by the store.
 * If the tab is closed, the store sends the active record again on the next
 * load and the worker catches up from the saved submission time.
 */

interface WithdrawalJob {
  id: string;
  amount: number;
  createdAt: string;
  status: 'pending' | 'processing';
}

type IncomingMessage =
  | { type: 'withdrawal:process'; job: WithdrawalJob }
  | { type: 'withdrawal:cancel'; id: string };

interface OutgoingUpdate {
  type: 'withdrawal:update';
  id: string;
  status: WithdrawalUpdateStatus;
  at: string;
  reason?: string;
}

interface WorkerScope {
  onmessage: ((event: MessageEvent<IncomingMessage>) => void) | null;
  postMessage: (message: OutgoingUpdate) => void;
}

const scope = self as unknown as WorkerScope;
const timers = new Map<string, number[]>();

function clearJob(id: string) {
  const list = timers.get(id);
  if (!list) return;
  list.forEach((timer) => clearTimeout(timer));
  timers.delete(id);
}

function addTimer(id: string, run: () => void, wait: number) {
  const timer = setTimeout(run, Math.max(0, wait)) as unknown as number;
  const list = timers.get(id) ?? [];
  list.push(timer);
  timers.set(id, list);
}

function schedule(job: WithdrawalJob) {
  clearJob(job.id);
  const { processingAt, finalAt } = simulatedTimeline(job.createdAt);
  const now = Date.now();

  const emitFinal = () => {
    const status = simulatedFinalStatus(job.amount);
    const at = new Date().toISOString();
    scope.postMessage(
      status === 'failed'
        ? {
            type: 'withdrawal:update',
            id: job.id,
            status: 'failed',
            at,
            reason: SIMULATED_DECLINE_REASON,
          }
        : { type: 'withdrawal:update', id: job.id, status: 'completed', at },
    );
    clearJob(job.id);
  };

  const scheduleFinal = () => {
    addTimer(job.id, emitFinal, finalAt - Date.now());
  };

  if (job.status === 'pending') {
    addTimer(
      job.id,
      () => {
        scope.postMessage({
          type: 'withdrawal:update',
          id: job.id,
          status: 'processing',
          at: new Date().toISOString(),
        });
        scheduleFinal();
      },
      processingAt - now,
    );
  } else {
    scheduleFinal();
  }
}

scope.onmessage = (event) => {
  const data = event.data;
  if (!data || typeof data !== 'object') return;
  if (data.type === 'withdrawal:process') schedule(data.job);
  else if (data.type === 'withdrawal:cancel') clearJob(data.id);
};
