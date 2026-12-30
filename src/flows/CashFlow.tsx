import { useRef, useState } from 'react';
import { ArrowDownToLine, ArrowUpFromLine, Landmark } from 'lucide-react';
import {
  formatRaw,
  moneyAbs,
  pressBackspace,
  pressDigit,
  pressDot,
  rawFromNumber,
  rawToNumber,
  round2,
} from '../data';
import { useStore } from '../store';
import { FlowHeader, Numpad, SheetScreen, SuccessView, cx } from '../ui';

function newIdempotencyKey(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
}

export function CashFlow({
  kind,
  onClose,
  onWithdrawalSubmitted,
  onOpenTransaction,
}: {
  kind: 'add' | 'out';
  onClose: () => void;
  onWithdrawalSubmitted?: (withdrawalId: string) => void;
  onOpenTransaction?: (txId: string) => void;
}) {
  const { balance, paymentMethods, addTestCredit, submitWithdrawal, notify } = useStore();
  const [raw, setRaw] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState<'form' | 'success'>('form');
  const [methodId, setMethodId] = useState<string>(
    paymentMethods.find((m) => !m.frozen)?.id || paymentMethods[0]?.id || '',
  );
  const idempotencyKeyRef = useRef<string>(newIdempotencyKey(kind === 'out' ? 'wd' : 'dep'));

  const isOut = kind === 'out';
  const amount = rawToNumber(raw);
  const maxAmount = round2(balance);
  const insufficient = isOut && amount > balance + 0.0001;
  const bankMethods = paymentMethods.filter((m) => m.kind === 'bank');
  const selectedMethod = bankMethods.find((m) => m.id === methodId) || null;
  const canSubmit = amount > 0 && !insufficient && !busy;

  const quickValues: Array<{ label: string; value: number; raw: string }> = isOut
    ? [
        { label: '$50', value: 50, raw: '50' },
        { label: '$100', value: 100, raw: '100' },
        { label: '$250', value: 250, raw: '250' },
        { label: 'Max', value: maxAmount, raw: rawFromNumber(maxAmount) },
      ]
    : [
        { label: '$50', value: 50, raw: '50' },
        { label: '$100', value: 100, raw: '100' },
        { label: '$250', value: 250, raw: '250' },
        { label: '$500', value: 500, raw: '500' },
      ];

  const changeRaw = (next: string | ((current: string) => string)) => {
    setError(null);
    setRaw(next);
  };

  const handleSubmit = async () => {
    if (!canSubmit) return;
    setError(null);
    setBusy(true);
    try {
      if (isOut) {
        const result = await submitWithdrawal({
          amount,
          destinationId: methodId,
          idempotencyKey: idempotencyKeyRef.current,
        });
        if (!result.ok) {
          setError(result.error);
          return;
        }
        onWithdrawalSubmitted?.(result.withdrawal.id);
        return;
      }

      const result = await addTestCredit(amount, idempotencyKeyRef.current);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setStep('success');
      notify('Money added.');
    } finally {
      setBusy(false);
    }
  };

  if (step === 'success') {
    return (
      <div className="flow-screen success-flow">
        <SuccessView
          title="Money added"
          subtitle="Your available balance has been updated."
          onDone={onClose}
        />
      </div>
    );
  }

  let balanceMessage = error
    ? error
    : isOut
      ? insufficient
        ? `Not enough cash. You have ${moneyAbs(balance)}.`
        : `Available ${moneyAbs(balance)}`
      : `Available balance ${moneyAbs(balance)}`;

  return (
    <SheetScreen>
      <FlowHeader title={isOut ? 'Withdraw' : 'Add money'} onClose={onClose} />
      <div className="flow-body cash-flow">
        <div className="bank-source">
          <span className="bank-logo" style={{ background: isOut ? '#1f2937' : '#00a819' }} aria-hidden="true">
            {isOut ? <ArrowUpFromLine size={18} color="#fff" /> : <ArrowDownToLine size={18} color="#fff" />}
          </span>
          <div className="bank-source-main">
            <strong>
              {isOut
                ? selectedMethod
                  ? `${selectedMethod.label} ••${selectedMethod.last4}`
                  : 'Withdrawal request'
                : 'Available balance'}
            </strong>
            <span>
              {isOut
                ? selectedMethod
                  ? 'Saved withdrawal destination'
                  : 'Internal request for review'
                : 'Internal wallet credit'}
            </span>
          </div>
          <Landmark size={18} className="muted" />
        </div>

        {isOut && bankMethods.length > 1 && (
          <div className="amount-quick cash-quick" role="group" aria-label="Choose a withdrawal destination">
            {bankMethods.map((method) => (
              <button
                key={method.id}
                type="button"
                className={cx('quick-amt', method.id === methodId && 'active')}
                onClick={() => {
                  setMethodId(method.id);
                  setError(null);
                }}
              >
                {method.label} ••{method.last4}
              </button>
            ))}
          </div>
        )}

        <div className="amount-display" aria-live="polite">
          <span className="amount-currency">$</span>
          <span
            className={cx(
              'amount-number',
              !raw && 'empty',
              formatRaw(raw).length > 8 && 'compact',
            )}
          >
            {raw ? formatRaw(raw) : '0'}
          </span>
        </div>
        <div
          className={cx('balance-line', (insufficient || error) && 'error')}
          role={error ? 'alert' : undefined}
        >
          {balanceMessage}
        </div>

        <div className="amount-quick cash-quick">
          {quickValues.map((item) => (
            <button
              key={item.label}
              type="button"
              disabled={isOut && item.value <= 0}
              className={cx('quick-amt', rawToNumber(raw) === item.value && 'active')}
              onClick={() => changeRaw(item.raw)}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="keypad-area">
          <Numpad
            onDigit={(digit) => changeRaw((current) => pressDigit(current, digit))}
            onDot={() => changeRaw((current) => pressDot(current))}
            onBackspace={() => changeRaw((current) => pressBackspace(current))}
          />
        </div>

        <div className="cash-submit">
          <button
            type="button"
            className="btn btn-black btn-block btn-lg"
            disabled={!canSubmit}
            onClick={handleSubmit}
          >
            {busy
              ? isOut
                ? 'Submitting...'
                : 'Adding...'
              : isOut
                ? 'Submit request'
                : 'Add money'}
            {amount > 0 ? ` ${moneyAbs(amount)}` : ''}
          </button>
          {isOut ? (
            <p className="fine-print center">
              Your request reserves this amount. You can cancel it while it is pending. No external bank
              transfer is sent.
            </p>
          ) : (
            <p className="fine-print center">
              Adds an internal credit to your available balance. It is not an external bank deposit.
            </p>
          )}
        </div>
      </div>
    </SheetScreen>
  );
}
