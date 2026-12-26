import React, { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { isAxiosError } from 'axios';
import { useAuth } from '../contexts/AuthContext';
import { apiService } from '../services/api';
import { APP_NAME } from '../constants/app';

type Status = 'idle' | 'sending' | 'sent' | 'error';

/**
 * /resend-verification — a public route, reachable logged in or not.
 *
 * - Logged in (dashboard "Resend email" banner): sends to the user's own
 *   address automatically on arrival.
 * - Logged out (login page, after "Email address not verified"): unverified
 *   users can't log in, so they enter their email here. It's prefilled when
 *   the login page passes it as route state `{ email }`.
 *
 * The API answers the same way whether or not the address is registered (to
 * prevent email enumeration), so the logged-out success message is neutral.
 */
export const ResendVerificationPage: React.FC = () => {
  const { user, isLoading: authLoading } = useAuth();
  const location = useLocation();
  const prefilledEmail = (location.state as { email?: string } | null)?.email ?? '';
  const loggedInEmail = user?.email ?? null;

  // On a hard refresh `user` is null until AuthContext restores the session,
  // so don't choose between auto-send and the form until it has loaded.
  if (authLoading) {
    return (
      <Shell>
        <p className="text-center text-sm text-gray-500">Loading…</p>
      </Shell>
    );
  }

  // Signed-in users are almost always verified already (login refuses unverified
  // users; only a just-registered user isn't). The API silently sends nothing
  // for them, so don't auto-send or claim a link went out.
  if (user?.isEmailVerified) {
    return (
      <Shell>
        <div className="bg-green-50 border border-green-200 text-green-800 px-4 py-4 rounded-lg text-sm">
          <p className="font-medium">Your email is already verified</p>
          <p className="mt-1">There's nothing more to do.</p>
          <p className="mt-3">
            <Link to="/dashboard" className="font-medium text-primary-600 hover:text-primary-500">
              Back to dashboard
            </Link>
          </p>
        </div>
      </Shell>
    );
  }

  // Keyed by the signed-in address: AuthContext follows login/logout in other
  // tabs, and a different user must get fresh state (a new auto-send, no
  // leftover "sent" confirmation). Requests from the old instance can't update
  // the new one.
  return (
    <ResendVerificationContent
      key={loggedInEmail ?? 'signed-out'}
      loggedInEmail={loggedInEmail}
      prefilledEmail={prefilledEmail}
    />
  );
};

// 429 comes from the API's shared rate limiter, not from anything the user typed.
const sendErrorMessage = (rateLimited: boolean) =>
  rateLimited
    ? 'Too many requests right now. Please wait a minute and try again.'
    : 'Could not send the email right now. Please try again in a minute.';

const Shell: React.FC<{ subtitle?: string; children: React.ReactNode }> = ({ subtitle, children }) => (
  <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-primary-50 to-primary-100 px-4">
    <div className="max-w-md w-full space-y-8 bg-white p-10 rounded-xl shadow-2xl">
      <div>
        <h2 className="mt-6 text-center text-3xl font-extrabold text-gray-900">
          {APP_NAME} — Verify your email
        </h2>
        {subtitle && <p className="mt-2 text-center text-sm text-gray-600">{subtitle}</p>}
      </div>
      {children}
    </div>
  </div>
);

const ResendVerificationContent: React.FC<{
  loggedInEmail: string | null;
  prefilledEmail: string;
}> = ({ loggedInEmail, prefilledEmail }) => {
  const [email, setEmail] = useState(prefilledEmail);
  // The address actually sent to; the confirmation shows this, not the field.
  const [submittedEmail, setSubmittedEmail] = useState('');
  const [status, setStatus] = useState<Status>('idle');
  const [rateLimited, setRateLimited] = useState(false);
  const autoSentRef = useRef(false);

  // State is only set in the promise callbacks, so this is safe to call from an effect.
  const request = (address: string) =>
    apiService
      .resendVerification(address)
      .then(() => setStatus('sent'))
      .catch((err: unknown) => {
        setRateLimited(isAxiosError(err) && err.response?.status === 429);
        setStatus('error');
      });

  const send = (address: string) => {
    setSubmittedEmail(address);
    setStatus('sending');
    request(address);
  };

  // Logged-in users: send once on arrival. No 'sending' state needed: 'idle'
  // already renders as "Sending…" when logged in.
  useEffect(() => {
    if (!loggedInEmail || autoSentRef.current) return;
    autoSentRef.current = true;
    request(loggedInEmail);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    send(email.trim());
  };

  const backLink = loggedInEmail
    ? { to: '/dashboard', label: 'Back to dashboard' }
    : { to: '/login', label: 'Back to sign in' };

  if (loggedInEmail && (status === 'idle' || status === 'sending')) {
    return (
      <Shell>
        <p className="text-center text-sm text-gray-500">Sending verification email…</p>
      </Shell>
    );
  }

  if (status === 'sent') {
    return (
      <Shell>
        <div className="bg-green-50 border border-green-200 text-green-800 px-4 py-4 rounded-lg text-sm">
          <p className="font-medium">Check your email</p>
          <p className="mt-1">
            {loggedInEmail ? (
              <>We sent a new verification link to <span className="font-mono">{loggedInEmail}</span>.</>
            ) : (
              <>If <span className="font-mono">{submittedEmail}</span> belongs to an account that still needs
              verifying, we've sent it a new verification link.</>
            )}{' '}
            The link expires in 24 hours. Check your spam folder if it doesn't arrive.
          </p>
          <p className="mt-3">
            <Link to={backLink.to} className="font-medium text-primary-600 hover:text-primary-500">
              {backLink.label}
            </Link>
          </p>
        </div>
      </Shell>
    );
  }

  if (loggedInEmail) {
    // Logged-in send failed; there's no form to retry from, so offer a button.
    return (
      <Shell>
        <div role="alert" className="bg-red-50 border border-red-200 text-red-700 px-4 py-4 rounded-lg text-sm">
          <p className="font-medium">Could not send email</p>
          <p className="mt-1">{sendErrorMessage(rateLimited)}</p>
          <div className="mt-3 flex gap-4">
            <button
              type="button"
              onClick={() => send(loggedInEmail)}
              className="font-medium text-red-700 underline"
            >
              Try again
            </button>
            <Link to={backLink.to} className="font-medium text-red-700 underline">
              {backLink.label}
            </Link>
          </div>
        </div>
      </Shell>
    );
  }

  const sending = status === 'sending';

  return (
    <Shell subtitle="Enter your email and we'll send you a new verification link.">
      <form className="space-y-6" onSubmit={handleSubmit}>
        {status === 'error' && (
          <div role="alert" className="bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded">
            {sendErrorMessage(rateLimited)}
          </div>
        )}

        <div>
          <label htmlFor="email" className="block text-sm font-medium text-gray-700 mb-1">
            Email address
          </label>
          <input
            id="email"
            name="email"
            type="email"
            autoComplete="email"
            required
            disabled={sending}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="appearance-none relative block w-full px-3 py-2 border border-gray-300 placeholder-gray-500 text-gray-900 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500 focus:border-transparent disabled:bg-gray-100 disabled:cursor-not-allowed"
            placeholder="Enter your email"
          />
        </div>

        <button
          type="submit"
          disabled={sending}
          className="group relative w-full flex justify-center py-3 px-4 border border-transparent text-sm font-medium rounded-lg text-white bg-primary-600 hover:bg-primary-700 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-primary-500 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
        >
          {sending ? 'Sending...' : 'Send verification link'}
        </button>

        <div className="text-center text-sm">
          <Link to={backLink.to} className="font-medium text-primary-600 hover:text-primary-500">
            {backLink.label}
          </Link>
        </div>
      </form>
    </Shell>
  );
};
