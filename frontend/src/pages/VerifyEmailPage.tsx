import React, { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams, useNavigate } from 'react-router-dom';
import { isAxiosError } from 'axios';
import { apiService } from '../services/api';
import { useAuth } from '../contexts/AuthContext';

// invalid: the endpoint rejected the token (HTTP 400: used, expired or malformed).
// retry: anything else (no answer, cold start, 429 rate limit, 5xx); the link may still be good.
type Status = 'verifying' | 'success' | 'invalid' | 'retry';

export const VerifyEmailPage: React.FC = () => {
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token') ?? '';
  const [status, setStatus] = useState<Status>('verifying');
  const { markEmailVerified, isAuthenticated, isLoading: authLoading, user } = useAuth();
  const navigate = useNavigate();
  const redirectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const startedRef = useRef(false);

  // State is only set in promise callbacks, so this is safe to call from an effect.
  const verify = () =>
    apiService
      .verifyEmail(token)
      .then((res) => {
        if (!res.success) {
          setStatus('invalid');
          return;
        }
        // The token decides whose account was verified; markEmailVerified only
        // updates the signed-in user if it's that account.
        if (res.data?.userId != null) markEmailVerified(res.data.userId);
        setStatus('success');
        const destination = isAuthenticated ? '/dashboard' : '/login';
        redirectTimerRef.current = setTimeout(() => {
          navigate(destination, { replace: true });
        }, 2000);
      })
      .catch((err: unknown) => {
        setStatus(isAxiosError(err) && err.response?.status === 400 ? 'invalid' : 'retry');
      });

  // Wait for AuthContext to restore the session first. Email links open as a
  // hard page load, and before the restore `user` is null, so markEmailVerified
  // would do nothing and the "not verified" banner would stay. The ref stops a
  // second call (StrictMode re-runs effects in dev); tokens are single-use, so a
  // second call would fail and could overwrite the success.
  useEffect(() => {
    if (authLoading || startedRef.current) return;
    startedRef.current = true;
    if (!token) {
      // Use a microtask to avoid setState synchronously inside the effect body
      Promise.resolve().then(() => setStatus('invalid'));
      return;
    }
    verify();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authLoading, token]);

  useEffect(() => () => {
    if (redirectTimerRef.current !== null) {
      clearTimeout(redirectTimerRef.current);
    }
  }, []);

  const retry = () => {
    setStatus('verifying');
    verify();
  };

  // A signed-in user who is already verified has nothing to resend.
  const offerResend = !(isAuthenticated && user?.isEmailVerified);

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-primary-50 to-primary-100 px-4">
      <div className="max-w-md w-full bg-white p-10 rounded-xl shadow-2xl text-center space-y-4">
        {status === 'verifying' && (
          <>
            <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-primary-600 mx-auto" />
            <p className="text-gray-600">Verifying your email…</p>
          </>
        )}

        {status === 'success' && (
          <>
            <div className="text-green-500 text-5xl">✓</div>
            <h2 className="text-2xl font-bold text-gray-900">Email Verified!</h2>
            <p className="text-gray-600">Your email has been verified successfully.</p>
            <p className="text-sm text-gray-400">Redirecting you now…</p>
          </>
        )}

        {status === 'retry' && (
          <>
            <div className="text-amber-400 text-5xl">!</div>
            <h2 className="text-2xl font-bold text-gray-900">We couldn't verify your email just now</h2>
            <p className="text-gray-600">
              The server may be starting up or busy. Wait a moment, then try again.
            </p>
            <div className="flex flex-col gap-2 items-center mt-2">
              <button
                type="button"
                onClick={retry}
                className="text-sm font-medium text-primary-600 hover:text-primary-500"
              >
                Try again
              </button>
            </div>
          </>
        )}

        {status === 'invalid' && (
          <>
            <div className="text-amber-400 text-5xl">!</div>
            <h2 className="text-2xl font-bold text-gray-900">This link can't be used</h2>
            {/* Each link works once, so a second click (e.g. on an invitation
                already accepted) lands here even though the email is verified. */}
            <p className="text-gray-600">
              It may have already been used, or it has expired.
            </p>
            <p className="text-gray-600">
              If you've already verified your email or accepted your invitation, just sign in.
            </p>
            <div className="flex flex-col gap-2 items-center mt-2">
              <Link
                to="/login"
                className="text-sm font-medium text-primary-600 hover:text-primary-500"
              >
                Sign in
              </Link>
              {offerResend && (
                <Link
                  to="/resend-verification"
                  className="text-sm font-medium text-gray-500 hover:text-gray-700"
                >
                  Link expired? Send a new one
                </Link>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
};
