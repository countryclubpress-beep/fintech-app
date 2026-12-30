import { useEffect, useRef, useState } from 'react';
import { Check, QrCode } from 'lucide-react';
import type { Contact } from '../types';
import { FlowHeader, cx } from '../ui';

export function ScannerFlow({
  onClose,
  onDetected,
}: {
  onClose: () => void;
  onDetected: (contact: Contact) => void;
}) {
  const [status, setStatus] = useState<'scanning' | 'found'>('scanning');
  const timer = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timer.current) window.clearTimeout(timer.current);
    };
  }, []);

  const handleScan = () => {
    if (status === 'found') return;
    setStatus('found');
    timer.current = window.setTimeout(() => {
      onDetected({
        id: 'merchant_bluebottle',
        name: 'Blue Bottle Coffee',
        cashtag: 'bluebottle',
        color: '#2563EB',
      });
    }, 900);
  };

  return (
    <div className="flow-screen scanner-flow">
      <FlowHeader title="Scan to pay" onClose={onClose} />
      <div className="flow-body scanner-body">
        <div className={cx('scanner-frame', status === 'found' && 'found')}>
          <span className="scan-corner tl" />
          <span className="scan-corner tr" />
          <span className="scan-corner bl" />
          <span className="scan-corner br" />
          {status === 'scanning' && <span className="scan-line" />}
          {status === 'scanning' ? (
            <QrCode size={92} strokeWidth={0.9} className="scanner-ghost" />
          ) : (
            <div className="scanner-found">
              <span className="scanner-found-check">
                <Check size={34} strokeWidth={3} />
              </span>
              <strong>Code found</strong>
            </div>
          )}
        </div>

        <h2>{status === 'found' ? 'Blue Bottle Coffee' : 'Point at a code'}</h2>
        <p className="scanner-copy">
          {status === 'found'
            ? 'Opening a payment to $bluebottle…'
            : 'Line up a Cash App QR code inside the frame, or scan a code below.'}
        </p>

        <div className="scanner-footer">
          <button
            type="button"
            className="btn btn-green btn-block btn-lg"
            disabled={status === 'found'}
            onClick={handleScan}
          >
            {status === 'found' ? 'Scanning…' : 'Scan a code'}
          </button>
        </div>
      </div>
    </div>
  );
}
