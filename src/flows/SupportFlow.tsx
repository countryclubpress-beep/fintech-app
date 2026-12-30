import { useEffect, useRef, useState } from 'react';
import { Send } from 'lucide-react';
import { apiGet, apiSend } from '../api';
import { useStore } from '../store';
import { FlowHeader } from '../ui';

interface SupportMessage {
  id: string;
  sender: string;
  body: string;
  createdAt: string;
}

export function SupportFlow({ onClose }: { onClose: () => void }) {
  const store = useStore();
  const [messages, setMessages] = useState<SupportMessage[]>([]);
  const [text, setText] = useState('');
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  const load = async () => {
    try {
      const data = await apiGet('/api/support');
      setMessages(data.messages || []);
      await apiSend('POST', '/api/support/read');
      await store.refresh();
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load support messages.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    const timer = window.setInterval(load, 5000);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  const handleSend = async () => {
    const body = text.trim();
    if (!body || sending) return;
    setSending(true);
    try {
      const result = await apiSend('POST', '/api/support/messages', { body });
      setMessages((prev) => [...prev, result.message]);
      setText('');
      await apiSend('POST', '/api/support/read');
      await store.refresh();
    } catch (err) {
      store.notify(err instanceof Error ? err.message : 'Could not send your message.');
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="flow-screen">
      <FlowHeader title="Support" onClose={onClose} />
      <div
        className="flow-body"
        style={{ display: 'flex', flexDirection: 'column', gap: 10, paddingBottom: 8 }}
      >
        {loading ? (
          <p style={{ color: '#6b6b70', fontSize: 14 }}>Loading messages...</p>
        ) : messages.length === 0 ? (
          <p style={{ color: '#6b6b70', fontSize: 14 }}>
            Send a message and our support team will reply here.
          </p>
        ) : (
          messages.map((message) => {
            const fromUser = message.sender === 'user';
            return (
              <div
                key={message.id}
                style={{
                  alignSelf: fromUser ? 'flex-end' : 'flex-start',
                  maxWidth: '82%',
                  padding: '10px 12px',
                  borderRadius: 16,
                  background: fromUser ? '#000' : '#f2f2f4',
                  color: fromUser ? '#fff' : '#000',
                }}
              >
                <div style={{ fontSize: 14, lineHeight: 1.45, whiteSpace: 'pre-wrap' }}>
                  {message.body}
                </div>
                <div
                  style={{
                    marginTop: 4,
                    fontSize: 11,
                    opacity: 0.7,
                    textAlign: fromUser ? 'right' : 'left',
                  }}
                >
                  {new Date(message.createdAt).toLocaleTimeString([], {
                    hour: 'numeric',
                    minute: '2-digit',
                  })}
                </div>
              </div>
            );
          })
        )}
        {error && (
          <p style={{ color: '#d70015', fontSize: 13 }} role="alert">
            {error}
          </p>
        )}
        <div ref={bottomRef} />
      </div>
      <div
        style={{
          display: 'flex',
          gap: 8,
          padding: '8px 16px calc(12px + var(--safe-bottom))',
          borderTop: '1px solid rgba(0,0,0,0.06)',
          background: '#fff',
        }}
      >
        <input
          value={text}
          onChange={(event) => setText(event.target.value.slice(0, 2000))}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey) {
              event.preventDefault();
              handleSend();
            }
          }}
          placeholder="Write a message..."
          style={{
            flex: 1,
            height: 44,
            border: 0,
            borderRadius: 22,
            padding: '0 14px',
            background: '#f2f2f4',
            fontSize: 14,
            outline: 'none',
          }}
        />
        <button
          type="button"
          onClick={handleSend}
          disabled={!text.trim() || sending}
          style={{
            width: 44,
            height: 44,
            border: 0,
            borderRadius: 22,
            background: '#000',
            color: '#fff',
            display: 'grid',
            placeItems: 'center',
            opacity: !text.trim() || sending ? 0.45 : 1,
          }}
          aria-label="Send message"
        >
          <Send size={18} />
        </button>
      </div>
    </div>
  );
}