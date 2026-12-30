import { useEffect, useState } from 'react';
import { ArrowLeft, ChevronRight, Search, X } from 'lucide-react';
import { useStore } from '../store';
import type { Contact, Transaction } from '../types';
import { Avatar, TxRow } from '../ui';

export function SearchFlow({
  onClose,
  onOpenTx,
  onSend,
}: {
  onClose: () => void;
  onOpenTx: (tx: Transaction) => void;
  onSend: (contact: Contact) => void;
}) {
  const { transactions } = useStore();
  const [query, setQuery] = useState('');
  const [contacts, setContacts] = useState<Contact[]>([]);

  useEffect(() => {
    let active = true;
    fetch('/api/contacts', { credentials: 'same-origin', cache: 'no-store', headers: { accept: 'application/json' } })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (active && data?.contacts) setContacts(data.contacts as Contact[]);
      })
      .catch(() => {
        /* search still covers activity */
      });
    return () => {
      active = false;
    };
  }, []);

  const raw = query.trim().toLowerCase();
  const tag = raw.replace(/^\$/, '');
  const people = raw
    ? contacts.filter(
        (contact) =>
          contact.name.toLowerCase().includes(tag) || contact.cashtag.includes(tag),
      )
    : [];
  const txs = raw
    ? transactions.filter(
        (tx) =>
          tx.title.toLowerCase().includes(raw) ||
          tx.subtitle.toLowerCase().includes(raw) ||
          (tx.note ?? '').toLowerCase().includes(raw) ||
          Math.abs(tx.amount).toFixed(2).includes(raw.replace(/^\$/, '')),
      )
    : [];
  const noResults = raw.length > 0 && people.length === 0 && txs.length === 0;

  return (
    <div className="flow-screen search-flow">
      <header className="search-head">
        <button type="button" className="round-btn" aria-label="Back" onClick={onClose}>
          <ArrowLeft size={22} />
        </button>
        <form
          className="search-field"
          onSubmit={(event) => {
            event.preventDefault();
          }}
        >
          <Search size={18} />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search people and activity"
            aria-label="Search people and activity"
            autoFocus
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
        </form>
      </header>

      <div className="flow-body search-body">
        {!raw && (
          <div className="search-hint">
            <strong>Search your activity</strong>
            <span>Try a name, a $cashtag, a note like “Coffee”, or an amount like “45”.</span>
          </div>
        )}

        {people.length > 0 && (
          <section className="search-section">
            <h2 className="search-label">People</h2>
            <div className="recipient-list">
              {people.map((contact) => (
                <button
                  type="button"
                  className="person-row"
                  key={contact.id}
                  onClick={() => onSend(contact)}
                >
                  <Avatar name={contact.name} color={contact.color} size={46} />
                  <span className="person-main">
                    <strong>{contact.name}</strong>
                    <span>${contact.cashtag}</span>
                  </span>
                  <ChevronRight size={18} className="chevron" />
                </button>
              ))}
            </div>
          </section>
        )}

        {txs.length > 0 && (
          <section className="search-section">
            <h2 className="search-label">Activity</h2>
            <div className="tx-list">
              {txs.map((tx) => (
                <TxRow key={tx.id} tx={tx} onClick={onOpenTx} />
              ))}
            </div>
          </section>
        )}

        {noResults && (
          <div className="empty-card">
            <strong>No results</strong>
            <span>Try a different name, cashtag, note, or amount.</span>
          </div>
        )}
      </div>
    </div>
  );
}
