import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  AtSign,
  ChevronRight,
  Copy,
  DollarSign,
  QrCode,
  ScanLine,
  Search,
  Share2,
  X,
} from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { copyText } from '../clipboard';
import {
  CONTACTS,
  cleanTag,
  colorForTag,
  formatRaw,
  moneyAbs,
  pressBackspace,
  pressDigit,
  pressDot,
  rawToNumber,
  timeAgo,
} from '../data';
import { useStore } from '../store';
import type { Contact, MoneyRequest } from '../types';
import { BottomNav } from '../BottomNav';
import { Avatar, BotFace, LogoMark, Numpad, Sheet, SuccessView, cx } from '../ui';
import { ScannerFlow } from './ScannerFlow';

const SEND_NOTES = ['Dinner', 'Coffee', 'Rent', 'Thanks!'];
const REQUEST_NOTES = ['Movie tickets', 'Lunch', 'Gas', 'Utilities'];

/** "Sam Rivera" -> "Sam R." (like the "Anna S." label in the official payment sheet). */
function shortName(name: string): string {
  if (name.startsWith('$')) return name;
  const parts = name.trim().split(/\s+/);
  return parts.length > 1 ? `${parts[0]} ${parts[parts.length - 1][0]}.` : name;
}

interface PayFlowProps {
  preset?: Contact;
  presetAmount?: number;
  presetNote?: string;
  requestId?: string;
  startQr?: boolean;
  onClose: () => void;
  onOpenTransaction?: (txId: string) => void;
  onExit?: (target: 'home' | 'activity') => void;
  activityBadge?: number;
  payBadge?: number;
}

export function PayFlow({
  preset,
  presetAmount,
  presetNote,
  requestId,
  startQr,
  onClose,
  onOpenTransaction,
  onExit,
  activityBadge = 0,
  payBadge = 0,
}: PayFlowProps) {
  const {
    profile,
    balance,
    requests,
    declineRequest,
    cancelRequest,
    sendMoney,
    requestMoney,
    notify,
  } = useStore();

  const [contacts, setContacts] = useState<Contact[]>(CONTACTS);
  const [step, setStep] = useState<'keypad' | 'recipient' | 'qr'>(startQr ? 'qr' : 'keypad');
  const [mode, setMode] = useState<'send' | 'request'>('send');
  const [recipient, setRecipient] = useState<Contact | null>(preset ?? null);
  const [activeRequestId, setActiveRequestId] = useState<string | undefined>(requestId);
  const [query, setQuery] = useState('');
  const [raw, setRaw] = useState(presetAmount !== undefined ? presetAmount.toFixed(2) : '');
  const [note, setNote] = useState(presetNote ?? '');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [success, setSuccess] = useState<{
    amount: number;
    mode: 'send' | 'request';
    recipient: Contact;
    note: string;
    txId?: string;
    requestId?: string;
  } | null>(null);

  const amount = rawToNumber(raw);
  const isSend = mode === 'send';
  const insufficient = isSend && amount > balance + 0.0001;
  const noteSuggestions = isSend ? SEND_NOTES : REQUEST_NOTES;
  const incomingCount = requests.filter(
    (request) => request.direction === 'incoming' && request.status === 'pending',
  ).length;

  useEffect(() => {
    let active = true;
    fetch('/api/contacts', { credentials: 'same-origin', cache: 'no-store', headers: { accept: 'application/json' } })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!active || !data?.contacts) return;
        setContacts(data.contacts as Contact[]);
      })
      .catch(() => {
        /* the picker still accepts a custom $cashtag */
      });
    return () => {
      active = false;
    };
  }, []);

  const searchText = query.trim().replace(/^\$/, '').toLowerCase();
  const q = cleanTag(query);
  const filtered = searchText
    ? contacts.filter(
        (contact) =>
          contact.name.toLowerCase().includes(searchText) || contact.cashtag.includes(searchText),
      )
    : contacts;
  const canUseCustom =
    query.trim().length > 0 &&
    /^[a-z0-9_]{2,20}$/.test(q) &&
    !contacts.some((contact) => contact.cashtag === q);

  const choose = (contact: Contact) => {
    setRecipient(contact);
    setActiveRequestId(undefined);
    setQuery('');
    setStep('keypad');
  };

  const chooseCustom = () => {
    if (!/^[a-z0-9_]{2,20}$/.test(q)) return;
    choose({ id: `custom_${q}`, name: `$${q}`, cashtag: q, color: colorForTag(q) });
  };

  const submitSearch = () => {
    if (!q) return;
    const exact = contacts.find((contact) => contact.cashtag === q);
    if (exact) {
      choose(exact);
      return;
    }
    if (filtered.length === 1) {
      choose(filtered[0]);
      return;
    }
    if (/^[a-z0-9_]{2,20}$/.test(q)) chooseCustom();
  };

  const openPicker = () => {
    setQuery('');
    setStep('recipient');
  };

  const payRequest = (request: MoneyRequest) => {
    setRecipient({
      id: `req_${request.id}`,
      name: request.name,
      cashtag: request.cashtag,
      color: request.color,
    });
    setActiveRequestId(request.id);
    setRaw(request.amount.toFixed(2));
    setNote(request.note ?? '');
    setMode('send');
    setQuery('');
    setStep('keypad');
  };

  const startSend = () => {
    setMode('send');
    if (!(amount > 0)) {
      notify('Enter an amount first.');
      return;
    }
    if (!recipient) {
      openPicker();
      return;
    }
    if (amount > balance + 0.0001) {
      notify('Not enough cash for this payment.');
      return;
    }
    setConfirmOpen(true);
  };

  const startRequest = () => {
    setMode('request');
    if (!(amount > 0)) {
      notify('Enter an amount first.');
      return;
    }
    if (!recipient) {
      openPicker();
      return;
    }
    setConfirmOpen(true);
  };

  const confirm = async () => {
    if (!recipient || !(amount > 0)) return;
    const trimmedNote = note.trim() || undefined;
    if (mode === 'send') {
      const tx = await sendMoney({
        name: recipient.name,
        cashtag: recipient.cashtag,
        amount,
        note: trimmedNote ?? '',
        requestId: activeRequestId,
        avatarColor: recipient.color,
      });
      if (!tx) return;
      setConfirmOpen(false);
      setSuccess({
        amount,
        mode: 'send',
        recipient,
        note: trimmedNote ?? '',
        txId: tx.id,
        requestId: activeRequestId,
      });
    } else {
      const request = await requestMoney({
        name: recipient.name,
        cashtag: recipient.cashtag,
        amount,
        note: trimmedNote ?? '',
      });
      if (!request) return;
      setConfirmOpen(false);
      setSuccess({ amount, mode: 'request', recipient, note: trimmedNote ?? '' });
    }
  };

  const copyHandle = async () => {
    const ok = await copyText(`$${profile.cashtag}`);
    notify(ok ? 'Cashtag copied.' : 'Could not copy the cashtag.');
  };

  const shareLink = async () => {
    const paymentLink = `https://cash.app/pay/${profile.cashtag}`;
    try {
      if (navigator.share) {
        await navigator.share({
          title: 'Pay me on Cash App',
          text: `Pay $${profile.cashtag} on Cash App`,
          url: paymentLink,
        });
        return;
      }
    } catch {
      return;
    }
    const ok = await copyText(paymentLink);
    notify(ok ? 'Payment link copied.' : 'Could not copy the payment link.');
  };

  /* ----------------------------- Success ----------------------------- */
  if (success) {
    const who = success.recipient;
    const first = who.name.startsWith('$') ? who.name : who.name.split(' ')[0];
    const title =
      success.mode === 'send'
        ? success.requestId
          ? `You paid ${moneyAbs(success.amount)} to ${who.name}`
          : `You sent ${moneyAbs(success.amount)} to ${who.name}`
        : `You requested ${moneyAbs(success.amount)} from ${who.name}`;
    const subtitle =
      success.mode === 'send'
        ? success.requestId
          ? `You paid ${who.name}'s request.`
          : `The money is in ${first}'s account.`
        : `${first} will get a notification to pay you.`;
    const txId = success.txId;
    return (
      <div className="flow-screen success-flow">
        <SuccessView
          title={title}
          note={success.note || undefined}
          subtitle={subtitle}
          onDone={onClose}
          onReceipt={
            txId && onOpenTransaction ? () => onOpenTransaction(txId) : undefined
          }
        />
      </div>
    );
  }

  /* ---------------------------- QR + scan ---------------------------- */
  if (step === 'qr') {
    const paymentLink = `https://cash.app/pay/${profile.cashtag}`;
    return (
      <div className="flow-screen pay-flow">
        <div className="modal-sheet pay-sheet">
          <div className="sheet-handle" aria-hidden="true" />
          <header className="pay-head">
            <button
              type="button"
              className="round-btn"
              aria-label="Back"
              onClick={() => setStep('keypad')}
            >
              <ArrowLeft size={22} />
            </button>
            <h1 className="pay-head-title">QR code</h1>
            <button
              type="button"
              className="round-btn"
              aria-label="Scan a QR code"
              onClick={() => setScannerOpen(true)}
            >
              <ScanLine size={21} />
            </button>
          </header>

          <div className="flow-body qr-flow">
            <section className="qr-card">
              <div className="qr-card-head">
                <Avatar name={profile.name} color={profile.color} size={46} />
                <div className="qr-identity">
                  <strong>{profile.name}</strong>
                  <button type="button" className="cashtag-btn" onClick={copyHandle}>
                    ${profile.cashtag} <Copy size={13} />
                  </button>
                </div>
              </div>

              <button
                type="button"
                className="qr-tile"
                aria-label="Your payment QR code"
                onClick={() => notify('Share this code to get paid.')}
              >
                <QRCodeSVG
                  value={paymentLink}
                  size={168}
                  level="H"
                  bgColor="#ffffff"
                  fgColor="#000000"
                />
                <span className="qr-mark" aria-hidden="true">
                  <LogoMark size={26} />
                </span>
              </button>
              <p className="qr-hint">
                Scan to pay <span>${profile.cashtag}</span>
              </p>
            </section>

            <div className="qr-actions">
              <button
                type="button"
                className="btn btn-black btn-block btn-lg"
                onClick={() => setScannerOpen(true)}
              >
                <ScanLine size={18} /> Scan a code
              </button>
              <button type="button" className="btn btn-soft btn-block" onClick={shareLink}>
                <Share2 size={18} /> Share payment link
              </button>
            </div>

          </div>
        </div>

        {scannerOpen && (
          <ScannerFlow
            onClose={() => setScannerOpen(false)}
            onDetected={(contact) => {
              setScannerOpen(false);
              setRecipient(contact);
              setActiveRequestId(undefined);
              setMode('send');
              setStep('keypad');
            }}
          />
        )}
      </div>
    );
  }

  /* ------------------------- Recipient picker ------------------------ */
  if (step === 'recipient') {
    return (
      <div className="flow-screen pay-flow">
        <div className="modal-sheet pay-sheet">
          <div className="sheet-handle" aria-hidden="true" />
          <header className="pay-head">
            <button
              type="button"
              className="round-btn"
              aria-label="Back"
              onClick={() => setStep('keypad')}
            >
              <ArrowLeft size={22} />
            </button>
            <span />
            <button
              type="button"
              className="round-btn"
              aria-label="Your QR code"
              onClick={() => setStep('qr')}
            >
              <QrCode size={21} />
            </button>
          </header>

          <div className="flow-body recipient-flow">
            <div className="pay-pick-title">
              <h1>
                {isSend ? 'Pay' : 'Request'}
                {amount > 0 ? ` ${moneyAbs(amount)}` : ''} {isSend ? 'to' : 'from'}
              </h1>
              <p>Choose a recipient</p>
            </div>

            <form
              className="search-box"
              onSubmit={(event) => {
                event.preventDefault();
                submitSearch();
              }}
            >
              <Search size={18} />
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Name, $cashtag"
                aria-label="Search contacts or enter a cashtag"
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
              />
              {query && (
                <button
                  type="button"
                  className="clear-btn"
                  aria-label="Clear search"
                  onClick={() => setQuery('')}
                >
                  <X size={16} />
                </button>
              )}
              <button type="submit" className="sr-only" tabIndex={-1}>
                Continue
              </button>
            </form>

            {!searchText && requests.length > 0 && (
              <section className="picker-requests">
                <div className="recipient-heading">
                  <span>Requests</span>
                  {incomingCount > 0 && <span className="count-text">{incomingCount} to pay</span>}
                </div>
                <div className="request-list">
                  {requests.map((request) => (
                    <article className="request-card" key={request.id}>
                      <div className="request-top">
                        <Avatar name={request.name} color={request.color} size={42} />
                        <div className="request-info">
                          <strong>{request.name}</strong>
                          <span>
                            {request.direction === 'incoming'
                              ? 'Requested from you'
                              : 'You requested'}
                            {request.note ? ` • ${request.note}` : ''} • {timeAgo(request.date)}
                          </span>
                        </div>
                        <div className="request-amt">{moneyAbs(request.amount)}</div>
                      </div>
                      <div className="request-btns">
                        {request.direction === 'incoming' ? (
                          <>
                            <button
                              type="button"
                              className="mini-btn"
                              onClick={() => {
                                declineRequest(request.id);
                                notify(`Request from ${request.name} declined.`);
                              }}
                            >
                              Decline
                            </button>
                            <button
                              type="button"
                              className="mini-btn black"
                              onClick={() => payRequest(request)}
                            >
                              Pay {moneyAbs(request.amount)}
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              type="button"
                              className="mini-btn"
                              onClick={() => {
                                cancelRequest(request.id);
                                notify('Request canceled.');
                              }}
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              className="mini-btn light"
                              onClick={() => notify(`Reminder sent to ${request.name}.`)}
                            >
                              Remind
                            </button>
                          </>
                        )}
                      </div>
                    </article>
                  ))}
                </div>
              </section>
            )}

            <div className="recipient-heading">
              <span>{searchText ? 'Results' : 'Contacts'}</span>
            </div>

            <div className="recipient-list">
              {filtered.map((contact) => (
                <button
                  type="button"
                  className="person-row"
                  key={contact.id}
                  onClick={() => choose(contact)}
                >
                  <Avatar name={contact.name} color={contact.color} size={48} />
                  <span className="person-main">
                    <strong>{contact.name}</strong>
                    <span>${contact.cashtag}</span>
                  </span>
                  <ChevronRight size={18} className="chevron" />
                </button>
              ))}

              {canUseCustom && (
                <button type="button" className="person-row" onClick={chooseCustom}>
                  <span className="person-custom">
                    <AtSign size={20} />
                  </span>
                  <span className="person-main">
                    <strong>${q}</strong>
                    <span>Use this $Cashtag</span>
                  </span>
                  <ChevronRight size={18} className="chevron" />
                </button>
              )}

              {filtered.length === 0 && !canUseCustom && (
                <div className="empty-card">
                  <strong>No matches</strong>
                  <span>Try a name or type at least 2 characters of a $Cashtag.</span>
                </div>
              )}
            </div>

            <p className="fine-print">Only send money to people you trust.</p>
          </div>
        </div>
      </div>
    );
  }

  /* ------------------------------ Keypad ----------------------------- */
  return (
    <div className="flow-screen pay-flow pay-green cash-pay">
      <header className="pay-green-head cash-pay-head">
        <div className="cash-pay-side">
          <button
            type="button"
            className="cash-pay-circle"
            aria-label="Close payment"
            onClick={onClose}
          >
            <BotFace size={26} />
          </button>
          <button
            type="button"
            className="cash-pay-circle"
            aria-label="Show or scan QR code"
            onClick={() => setStep('qr')}
          >
            <QrCode size={22} />
          </button>
        </div>
        <span className="cash-pay-handle" aria-hidden="true" />
        <div className="cash-pay-side cash-pay-side-end">
          <button
            type="button"
            className="cash-pay-circle"
            aria-label="Search contacts"
            onClick={openPicker}
          >
            <Search size={23} />
          </button>
          <button
            type="button"
            className="cash-pay-avatar"
            aria-label={
              recipient ? `Recipient ${recipient.name}. Change recipient` : 'Choose recipient'
            }
            onClick={openPicker}
          >
            <Avatar
              name={recipient ? recipient.name : profile.name}
              color={recipient ? recipient.color : profile.color}
              size={46}
            />
          </button>
        </div>
      </header>

      <div className="pay-amount-wrap cash-pay-amount-wrap">
        <div className={cx('pay-amount', !raw && 'empty')} aria-live="polite">
          <span className="pay-currency">$</span>
          {raw ? formatRaw(raw) : '0'}
        </div>
        {recipient && (
          <button type="button" className="cash-pay-who" onClick={openPicker}>
            {isSend ? 'To' : 'From'} {shortName(recipient.name)}
          </button>
        )}
        <div className={cx('pay-error', insufficient && 'show')} role="alert">
          {insufficient ? `Not enough cash. You have ${moneyAbs(balance)}.` : ''}
        </div>
      </div>

      <div className="pay-keypad cash-pay-keypad">
        <Numpad
          onDigit={(digit) => setRaw((current) => pressDigit(current, digit))}
          onDot={() => setRaw((current) => pressDot(current))}
          onBackspace={() => setRaw((current) => pressBackspace(current))}
        />
      </div>

      <div className="cash-pay-actions">
        <button type="button" className="cash-pay-pill" onClick={startRequest}>
          Get paid
        </button>
        <button type="button" className="cash-pay-pill" onClick={startSend}>
          Pay
        </button>
      </div>

      {onExit && (
        <div className="cash-pay-nav">
          <BottomNav
            active="money"
            activePage={null}
            payMode
            tone="green"
            onHome={() => onExit('home')}
            onPay={() => {}}
            onActivity={() => onExit('activity')}
            activityBadge={activityBadge}
            payBadge={payBadge}
          />
        </div>
      )}

      {confirmOpen && recipient && (
        <Sheet onClose={() => setConfirmOpen(false)} className="review-sheet">
          <div className="review-head">
            <button
              type="button"
              className="round-btn subtle"
              aria-label="Back"
              onClick={() => setConfirmOpen(false)}
            >
              <ArrowLeft size={20} />
            </button>
          </div>
          <h2 className="review-title">
            {isSend ? 'Pay' : 'Request'} {moneyAbs(amount)} {isSend ? 'to' : 'from'}{' '}
            <span className="review-who">
              <Avatar name={recipient.name} color={recipient.color} size={26} />
              {recipient.name}
            </span>
          </h2>

          <label className="note-field">
            <input
              className="note-input"
              value={note}
              onChange={(event) => setNote(event.target.value.slice(0, 40))}
              placeholder={isSend ? 'Add a note (optional)' : 'What is it for?'}
              aria-label="Note"
              maxLength={40}
            />
          </label>
          <div className="note-chips">
            {noteSuggestions.map((suggestion) => (
              <button
                key={suggestion}
                type="button"
                className={cx('note-chip', note === suggestion && 'active')}
                onClick={() => setNote(note === suggestion ? '' : suggestion)}
              >
                {suggestion}
              </button>
            ))}
          </div>

          {isSend && (
            <div className="method-card">
              <span className="method-icon">
                <DollarSign size={18} />
              </span>
              <div className="method-copy">
                <strong>Cash balance</strong>
                <span>{moneyAbs(balance)} available</span>
              </div>
              <ChevronRight size={18} className="chevron" />
            </div>
          )}

          {isSend && activeRequestId && (
            <p className="sheet-copy center">This pays {recipient.name}&apos;s request.</p>
          )}

          <p className="review-rule center">
            {isSend
              ? "Payments can't be canceled once they're sent."
              : `${recipient.name} will get a request for ${moneyAbs(amount)}.`}
          </p>

          <button
            type="button"
            className="btn btn-black btn-block btn-lg"
            aria-label={
              isSend
                ? `Pay ${moneyAbs(amount)} to ${recipient.name}`
                : `Request ${moneyAbs(amount)} from ${recipient.name}`
            }
            disabled={insufficient || amount <= 0}
            onClick={confirm}
          >
            {isSend ? 'Pay' : 'Request'}
          </button>
        </Sheet>
      )}
    </div>
  );
}
