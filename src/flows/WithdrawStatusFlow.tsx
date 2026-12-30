import { useState } from 'react';
import { Check, Clock, RotateCcw, X } from 'lucide-react';
import { fullDate, moneyAbs, plainCopy } from '../data';
import { useStore } from '../store';
import { WITHDRAWAL_STATUS_LABEL, isActiveWithdrawal } from '../withdrawalProcessor';
import { FlowHeader, cx } from '../ui';

type StepState = 'idle' | 'active' | 'done' | 'error';

function StepMarker({ state }: { state: StepState }) {
  if (state === 'done') return <Check size={13} strokeWidth={3} />;
  if (state === 'active') return <span className="wd-spinner sm" />;
  if (state === 'error') return <X size={13} strokeWidth={3} />;
  return <span className="wd-step-dot" />;
}

function shortTime(iso: string): string {
  return new Date(iso).toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function WithdrawStatusFlow({
  id,
  onClose,
  onViewReceipt,
  onWithdrawAgain,
}: {
  id: string;
  onClose: () => void;
  onViewReceipt?: (transactionId: string) => void;
  onWithdrawAgain?: () => void;
}) {
  const { withdrawals, cancelWithdrawal, notify } = useStore();
  const [cancelling, setCancelling] = useState(false);
  const record = withdrawals.find((item) => item.id === id);

  if (!record) {
    return (
      <div className="flow-screen withdraw-flow">
        <FlowHeader title="Withdrawal" onBack={onClose} />
        <div className="flow-body withdraw-body">
          <div className="wd-empty">
            <strong>Withdrawal not found</strong>
            <span>This withdrawal record is not available.</span>
          </div>
          <button type="button" className="btn btn-black btn-block btn-lg" onClick={onClose}>
            Back to Home
          </button>
        </div>
      </div>
    );
  }

  const { status } = record;
  const internal = record.provider === 'internal_request';
  const active = isActiveWithdrawal(status);
  const completed = status === 'completed';
  const failed = status === 'failed';
  const reversed = status === 'reversed';
  const cancelled = status === 'cancelled';
  const failureReason = record.failureReason ? plainCopy(record.failureReason) : undefined;

  let headline = 'Withdrawal submitted';
  let message = 'Your request is queued. Processing starts automatically.';
  if (internal) {
    if (status === 'pending') {
      headline = 'Request pending';
      message =
        'Your internal withdrawal request is awaiting review. The amount is reserved and no external bank transfer has been sent.';
    } else if (cancelled) {
      headline = 'Request cancelled';
      message = `${moneyAbs(record.amount)} is back in your available balance. No external bank transfer was sent.`;
    } else if (failed) {
      headline = 'Request failed';
      message = `${failureReason ?? 'The request could not be completed.'} ${moneyAbs(record.amount)} is back in your available balance.`;
    } else if (completed) {
      headline = 'Request completed';
      message = `${moneyAbs(record.amount)} was processed for ${record.destination}.`;
    }
  } else if (status === 'processing') {
    headline = 'Processing withdrawal';
    message = 'Waiting for confirmation from your bank. You can leave this screen.';
  } else if (completed) {
    headline = 'Withdrawal completed';
    message = `${moneyAbs(record.amount)} was sent to ${record.destination}.`;
  } else if (failed) {
    headline = 'Withdrawal failed';
    message = `${failureReason ?? 'Your bank declined this transfer.'} ${moneyAbs(record.amount)} is back in your available balance.`;
  } else if (reversed) {
    headline = 'Withdrawal reversed';
    message = `${moneyAbs(record.amount)} is back in your available balance. Your bank returned this transfer.`;
  }

  const processingStep: StepState = status === 'pending' ? 'idle' : active ? 'active' : 'done';
  const finalLabel = internal
    ? cancelled
      ? 'Request cancelled — funds returned'
      : completed
        ? 'Request completed'
        : failed
          ? 'Request failed — funds returned'
          : 'Awaiting review'
    : completed
      ? 'Withdrawal completed'
      : failed
        ? 'Withdrawal failed — funds returned'
        : reversed
          ? 'Withdrawal reversed — funds returned'
          : 'Awaiting confirmation';
  const finalStep: StepState = active
    ? internal
      ? status === 'pending'
        ? 'active'
        : 'active'
      : status === 'pending'
        ? 'idle'
        : 'active'
    : failed || cancelled
      ? 'error'
      : 'done';

  const steps: Array<{ label: string; state: StepState }> = [
    { label: internal ? 'Request submitted' : 'Withdrawal submitted', state: 'done' },
    {
      label: internal ? 'Request review' : 'Processing withdrawal',
      state: internal ? (status === 'pending' ? 'active' : 'done') : processingStep,
    },
    { label: finalLabel, state: finalStep },
  ];

  const handleCancel = async () => {
    if (cancelling) return;
    setCancelling(true);
    const result = await cancelWithdrawal(record.id);
    if (!result.ok) notify(result.error);
    else notify('Withdrawal request cancelled.');
    setCancelling(false);
  };

  return (
    <div className="flow-screen withdraw-flow">
      <FlowHeader title="Withdrawal" onBack={onClose} />
      <div className="flow-body withdraw-body">
        <div className={cx('wd-hero', `is-${status === 'cancelled' ? 'failed' : status}`)}>
          <div className="wd-indicator" aria-hidden="true">
            {completed ? (
              <Check size={36} strokeWidth={3} />
            ) : failed || cancelled ? (
              <X size={34} strokeWidth={2.8} />
            ) : reversed ? (
              <RotateCcw size={30} strokeWidth={2.4} />
            ) : status === 'pending' ? (
              <Clock size={30} strokeWidth={2.2} />
            ) : (
              <span className="wd-spinner" />
            )}
          </div>
          <div className="wd-amount">{moneyAbs(record.amount)}</div>
          <h1 className="wd-headline" role="status" aria-live="polite">
            {headline}
          </h1>
          <p className="wd-message">{message}</p>
          {active && (
            <>
              <div className="wd-progress" role="progressbar" aria-label="Withdrawal status">
                <span />
              </div>
              <div className="wd-status-line">
                <span className="wd-dot" aria-hidden="true" />
                Status: {WITHDRAWAL_STATUS_LABEL[status]} • updates automatically
              </div>
            </>
          )}
        </div>

        <ol className="wd-steps" aria-label="Withdrawal progress">
          {steps.map((step) => (
            <li key={step.label} className={cx('wd-step', `is-${step.state}`)}>
              <span className="wd-step-marker" aria-hidden="true">
                <StepMarker state={step.state} />
              </span>
              <span>{step.label}</span>
            </li>
          ))}
        </ol>

        <div className="wd-summary">
          <div className="kv-row">
            <span>Status</span>
            <strong>
              <span className={cx('wd-pill', `is-${status === 'cancelled' ? 'failed' : status}`)}>
                {WITHDRAWAL_STATUS_LABEL[status]}
              </span>
            </strong>
          </div>
          <div className="kv-row">
            <span>Amount</span>
            <strong>{moneyAbs(record.amount)}</strong>
          </div>
          <div className="kv-row">
            <span>{internal ? 'Request type' : 'Destination'}</span>
            <strong>
              {internal ? 'Internal withdrawal request' : record.destination}
            </strong>
          </div>
          <div className="kv-row">
            <span>Reference</span>
            <strong className="mono">{record.reference}</strong>
          </div>
          <div className="kv-row">
            <span>Submitted</span>
            <strong>{fullDate(record.createdAt)}</strong>
          </div>
          {failureReason && !active && (
            <div className="kv-row">
              <span>Reason</span>
              <strong>{failureReason}</strong>
            </div>
          )}
        </div>

        {internal && active && (
          <p className="wd-leave-note">
            No external bank account is linked to this request. Funds stay reserved until the request
            is reviewed or you cancel it.
          </p>
        )}

        <details className="wd-history">
          <summary>Status history</summary>
          <ul className="wd-history-list">
            {record.events.map((event, index) => (
              <li key={`${event.at}-${index}`}>
                <strong>{plainCopy(event.message)}</strong>
                <span>
                  {WITHDRAWAL_STATUS_LABEL[event.status]} • {shortTime(event.at)}
                </span>
              </li>
            ))}
          </ul>
        </details>

        {active && !internal && (
          <p className="wd-leave-note">
            You can close this screen. Processing keeps running and the status updates when you
            come back.
          </p>
        )}
      </div>

      <div className="wd-footer">
        <div className="wd-actions">
          {completed && record.transactionId && onViewReceipt && (
            <button
              type="button"
              className="btn btn-soft btn-block"
              onClick={() => onViewReceipt(record.transactionId as string)}
            >
              View receipt
            </button>
          )}
          {failed && !internal && onWithdrawAgain && (
            <button type="button" className="btn btn-soft btn-block" onClick={onWithdrawAgain}>
              Try another withdrawal
            </button>
          )}
          {internal && status === 'pending' && (
            <button
              type="button"
              className="btn btn-soft btn-block"
              disabled={cancelling}
              onClick={handleCancel}
            >
              {cancelling ? 'Cancelling...' : 'Cancel request'}
            </button>
          )}
          <button type="button" className="btn btn-black btn-block btn-lg" onClick={onClose}>
            {active ? 'Back to Home' : 'Done'}
          </button>
        </div>
      </div>
    </div>
  );
}
