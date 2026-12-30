import { useEffect, useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { apiSend, errorMessage } from './api';
import { LogoMark, cx } from './ui';

type Phase = 'checking' | 'recovery' | 'verified' | 'error';

function readLinkParams() {
  const search = new URLSearchParams(window.location.search);
  const hash = new URLSearchParams(window.location.hash.replace(/^#/, ''));
  const pick = (key: string) => search.get(key) || hash.get(key) || '';
  return {
    code: pick('code'),
    token_hash: pick('token_hash') || search.get('token') || '',
    type: pick('type'),
    access_token: hash.get('access_token') || '',
    refresh_token: hash.get('refresh_token') || '',
    error: pick('error_description') || pick('error'),
  };
}

// Handles Supabase Auth email links: password recovery and email verification.
// The link tokens are exchanged for an HttpOnly cookie session, then removed
// from the address bar.
export function ResetPassword() {
  const [phase, setPhase] = useState<Phase>('checking');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    (async () => {
      const params = readLinkParams();
      if (params.error) {
        if (active) {
          setPhase('error');
          setError('This link is invalid or has expired. Request a new email and try again.');
        }
        return;
      }
      const payload: Record<string, string> = {};
      if (params.code) payload.code = params.code;
      if (params.token_hash) {
        payload.token_hash = params.token_hash;
        payload.type = params.type || 'recovery';
      }
      if (params.access_token && params.refresh_token) {
        payload.access_token = params.access_token;
        payload.refresh_token = params.refresh_token;
        payload.type = params.type || 'recovery';
      }
      if (Object.keys(payload).length === 0) {
        if (active) {
          setPhase('error');
          setError('Open the link from your email to continue.');
        }
        return;
      }
      try {
        const result = await apiSend('POST', '/api/auth/session', payload);
        window.history.replaceState(null, '', '/reset-password');
        if (!active) return;
        setPhase(result?.recovery ? 'recovery' : 'verified');
      } catch (e) {
        if (!active) return;
        setPhase('error');
        setError(errorMessage(e, 'This link is invalid or has expired. Request a new email and try again.'));
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const savePassword = async () => {
    if (busy) return;
    setError(null);
    setNotice(null);
    if (password !== confirm) {
      setError('The passwords do not match.');
      return;
    }
    setBusy(true);
    try {
      await apiSend('POST', '/api/auth/reset-password', { password });
      setPassword('');
      setConfirm('');
      setNotice('Your password was set. You are signed in.');
      setPhase('verified');
    } catch (e) {
      setError(errorMessage(e, 'Could not set the password. Try again.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="signin-screen">
      <div className="signin-glow" aria-hidden="true" />
      <div className="signin-inner">
        <div className="signin-brand">
          <LogoMark size={60} />
        </div>

        {phase === 'checking' && (
          <div className="signin-copy">
            <h1>Checking your link...</h1>
            <p>One moment. We are verifying the link from your email.</p>
          </div>
        )}

        {phase === 'recovery' && (
          <>
            <div className="signin-copy">
              <h1>Set a new password.</h1>
              <p>Choose a new password with at least 8 characters, letters and numbers.</p>
            </div>
            <form
              className="auth-form"
              onSubmit={(event) => {
                event.preventDefault();
                savePassword();
              }}
            >
              <label className="field">
                <span className="field-label">New password</span>
                <input
                  className="field-input"
                  type="password"
                  value={password}
                  onChange={(event) => {
                    setPassword(event.target.value);
                    setError(null);
                  }}
                  placeholder="At least 8 characters, letters and numbers"
                  autoComplete="new-password"
                />
              </label>
              <label className="field">
                <span className="field-label">Confirm new password</span>
                <input
                  className="field-input"
                  type="password"
                  value={confirm}
                  onChange={(event) => {
                    setConfirm(event.target.value);
                    setError(null);
                  }}
                  placeholder="Type the password again"
                  autoComplete="new-password"
                />
              </label>
              {error && (
                <div className="error-text" role="alert">
                  {error}
                </div>
              )}
              <button type="submit" className={cx('btn btn-black btn-block btn-lg')} disabled={busy}>
                {busy ? 'Saving...' : 'Save new password'}
              </button>
            </form>
          </>
        )}

        {phase === 'verified' && (
          <div className="signin-copy">
            <h1>You are verified.</h1>
            <p>{notice || 'Your email is verified and you are signed in.'}</p>
            <button
              type="button"
              className={cx('btn btn-black btn-block btn-lg')}
              onClick={() => {
                window.location.href = '/';
              }}
            >
              Continue to the app
            </button>
          </div>
        )}

        {phase === 'error' && (
          <div className="signin-copy">
            <h1>Link not valid.</h1>
            <p>{error || 'This link is invalid or has expired.'}</p>
            <button
              type="button"
              className={cx('btn btn-black btn-block btn-lg')}
              onClick={() => {
                window.location.href = '/';
              }}
            >
              Go to sign in
            </button>
          </div>
        )}

        <p className="signin-note">
          <ShieldCheck size={14} /> Links are verified by Supabase Auth on the server.
        </p>
      </div>
    </div>
  );
}
