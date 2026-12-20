import React, { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams, useNavigate } from 'react-router-dom';
import { apiService } from '../services/api';
import { useAuth } from '../contexts/AuthContext';

type Status = 'verifying' | 'success' | 'error';

export const VerifyEmailPage: React.FC = () => {
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token') ?? '';
  const [status, setStatus] = useState<Status>('verifying');
  const { markEmailVerified, isAuthenticated } = useAuth();
  const navigate = useNavigate();
  const redirectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!token) {
      // Use a microtask to avoid setState synchronously inside the effect body
      Promise.resolve().then(() => setStatus('error'));
      return;
    }

    apiService
      .verifyEmail(token)
      .then((res) => {
        if (res.success) {
          markEmailVerified();
          setStatus('success');
          // Capture destination now, before the 2 s delay, so we aren't relying
          // on a stale closure captured at effect-creation time.
          const destination = isAuthenticated ? '/dashboard' : '/login';
          redirectTimerRef.current = setTimeout(() => {
            navigate(destination, { replace: true });
          }, 2000);
        } else {
          setStatus('error');
        }
      })
      .catch(() => setStatus('error'));

    return () => {
      if (redirectTimerRef.current !== null) {
        clearTimeout(redirectTimerRef.current);
      }
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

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

        {status === 'error' && (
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
              <Link
                to="/resend-verification"
                className="text-sm font-medium text-gray-500 hover:text-gray-700"
              >
                Link expired? Send a new one
              </Link>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
