import { useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { apiSend, errorMessage } from './api';
import { useStore } from './store';
import { Avatar, LogoMark, cx } from './ui';

type Mode = 'signin' | 'register' | 'forgot';

export function SignIn() {
  const { signIn, register, notify } = useStore();
  const [mode, setMode] = useState<Mode>('signin');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [cashtag, setCashtag] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pendingEmail, setPendingEmail] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [resendBusy, setResendBusy] = useState(false);

  const switchMode = (next: Mode) => {
    setMode(next);
    setError(null);
    setNotice(null);
    setPendingEmail(null);
  };

  const resendVerification = async (targetEmail: string) => {
    if (!targetEmail || resendBusy) return;
    setResendBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result = await apiSend('POST', '/api/auth/resend-verification', { email: targetEmail });
      setNotice(result?.message || 'If the account needs verification, a new link has been sent.');
    } catch (e) {
      setError(errorMessage(e, 'Could not send the email. Try again.'));
    } finally {
      setResendBusy(false);
    }
  };

  const submit = async () => {
    if (busy) return;
    setError(null);
    setNotice(null);
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail) {
      setError('Enter your email address.');
      return;
    }
    if (mode === 'forgot') {
      setBusy(true);
      try {
        const result = await apiSend('POST', '/api/auth/forgot-password', { email: cleanEmail });
        setNotice(result?.message || 'If an account exists for that email, a password reset link has been sent.');
      } catch (e) {
        setError(errorMessage(e, 'Could not send the reset email. Try again.'));
      } finally {
        setBusy(false);
      }
      return;
    }
    if (!password) {
      setError('Enter your password.');
      return;
    }
    setBusy(true);
    try {
      if (mode === 'signin') {
        const result = await signIn({ email: cleanEmail, password });
        if (!result.ok) {
          setError(result.error || 'Could not sign in.');
          if (result.code === 'email_not_verified') setPendingEmail(cleanEmail);
          return;
        }
        setPassword('');
        notify('Signed in.');
      } else {
        if (!fullName.trim()) {
          setError('Enter your full name.');
          return;
        }
        const result = await register({
          fullName: fullName.trim(),
          email: cleanEmail,
          password,
          ...(cashtag.trim() ? { cashtag: cashtag.trim().replace(/^[$]/, '').toLowerCase() } : {}),
        });
        if (!result.ok) {
          setError(result.error || 'Could not create the account.');
          return;
        }
        if (result.needsEmailVerification) {
          setPassword('');
          setPendingEmail(result.email || cleanEmail);
          return;
        }
        setPassword('');
        notify('Account created.');
      }
    } finally {
      setBusy(false);
    }
  };

  if (pendingEmail) {
    return (
      <div className="signin-screen">
        <div className="signin-glow" aria-hidden="true" />
        <div className="signin-inner">
          <div className="signin-brand">
            <LogoMark size={60} />
          </div>
          <div className="signin-copy">
            <h1>Check your email.</h1>
            <p>
              We sent a verification link to <strong>{pendingEmail}</strong>. Open the link in that
              email to verify your account, then sign in.
            </p>
          </div>
          {notice && (
            <p className="signin-note" role="status">
              {notice}
            </p>
          )}
          {error && (
            <div className="error-text" role="alert">
              {error}
            </div>
          )}
          <button
            type="button"
            className={cx('btn btn-black btn-block btn-lg')}
            disabled={resendBusy}
            onClick={() => resendVerification(pendingEmail)}
          >
            {resendBusy ? 'Sending...' : 'Resend email'}
          </button>
          <button
            type="button"
            className="auth-switch text-btn"
            onClick={() => switchMode('signin')}
          >
            Back to sign in
          </button>
          <p className="signin-note">
            <ShieldCheck size={14} /> Email verification and sessions are handled by Supabase Auth.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="signin-screen">
      <div className="signin-glow" aria-hidden="true" />
      <div className="signin-inner">
        <div className="signin-brand">
          <LogoMark size={60} />
        </div>
        <div className="signin-copy">
          <h1>
            {mode === 'signin'
              ? 'Welcome back.'
              : mode === 'register'
                ? 'Create your account.'
                : 'Reset your password.'}
          </h1>
          <p>
            {mode === 'signin'
              ? 'Log in to your account. Your balance is right where you left it.'
              : mode === 'register'
                ? 'Sign up with your email to open your own account and wallet.'
                : 'Enter your email. We will send a reset link if an account exists for it.'}
          </p>
        </div>

        <form
          className="auth-form"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          {mode === 'register' && (
            <>
              <label className="field">
                <span className="field-label">Full name</span>
                <input
                  className="field-input"
                  value={fullName}
                  onChange={(event) => {
                    setFullName(event.target.value.slice(0, 60));
                    setError(null);
                  }}
                  placeholder="Your name"
                  autoComplete="name"
                  maxLength={60}
                />
              </label>
              <label className="field">
                <span className="field-label">$Cashtag (optional)</span>
                <div className="input-prefix">
                  <span>$</span>
                  <input
                    value={cashtag}
                    onChange={(event) => {
                      setCashtag(
                        event.target.value
                          .replace(/[^a-zA-Z0-9_]/g, '')
                          .toLowerCase()
                          .slice(0, 20),
                      );
                      setError(null);
                    }}
                    placeholder="generated from your name"
                    autoComplete="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    maxLength={20}
                  />
                </div>
              </label>
            </>
          )}

          <label className="field">
            <span className="field-label">Email</span>
            <input
              className="field-input"
              type="email"
              value={email}
              onChange={(event) => {
                setEmail(event.target.value.slice(0, 254));
                setError(null);
                setNotice(null);
              }}
              placeholder="you@example.com"
              autoComplete="email"
              autoCapitalize="none"
              spellCheck={false}
            />
          </label>

          {mode !== 'forgot' && (
            <label className="field">
              <span className="field-label">Password</span>
              <input
                className="field-input"
                type="password"
                value={password}
                onChange={(event) => {
                  setPassword(event.target.value);
                  setError(null);
                }}
                placeholder={mode === 'register' ? 'At least 8 characters, letters and numbers' : 'Your password'}
                autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
              />
            </label>
          )}

          {mode === 'signin' && (
            <button
              type="button"
              className="auth-switch text-btn"
              onClick={() => switchMode('forgot')}
            >
              Forgot password?
            </button>
          )}

          {notice && (
            <p className="signin-note" role="status">
              {notice}
            </p>
          )}

          {error && (
            <div className="error-text" role="alert">
              {error}
            </div>
          )}

          <button type="submit" className={cx('btn btn-black btn-block btn-lg')} disabled={busy}>
            {busy
              ? mode === 'signin'
                ? 'Signing in...'
                : mode === 'register'
                  ? 'Creating account...'
                  : 'Sending...'
              : mode === 'signin'
                ? 'Sign in'
                : mode === 'register'
                  ? 'Create account'
                  : 'Send reset link'}
          </button>
        </form>

        {mode === 'forgot' ? (
          <button
            type="button"
            className="auth-switch text-btn"
            onClick={() => switchMode('signin')}
          >
            Back to sign in
          </button>
        ) : (
          <button
            type="button"
            className="auth-switch text-btn"
            onClick={() => switchMode(mode === 'signin' ? 'register' : 'signin')}
          >
            {mode === 'signin' ? 'New here? Create an account' : 'Already have an account? Sign in'}
          </button>
        )}

        <p className="signin-note">
          <ShieldCheck size={14} /> Your password is checked on the server and never stored in
          this browser.
        </p>
      </div>
    </div>
  );
}

export function SignInPreview() {
  return <Avatar name="Cash App" color="#00A86B" size={52} />;
}
