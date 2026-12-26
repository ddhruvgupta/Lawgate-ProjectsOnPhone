import React, { createContext, useContext, useState, useEffect, type ReactNode } from 'react';
import { apiService, SESSION_KEY } from '../services/api';
import type { AuthContextType, User, RegisterRequest } from '../types/auth';

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [token, setToken] = useState<string | null>(null);
  // Without the marker there is nothing to restore, so public pages render at once.
  const [isLoading, setIsLoading] = useState(() => localStorage.getItem(SESSION_KEY) !== null);

  // Restore the session on mount, and follow login, logout and email verification in
  // other tabs: they change the marker, which fires 'storage' here.
  useEffect(() => {
    const restore = () =>
      apiService
        .refreshSession()
        .catch(() => {
          // The marker changed but we can't tell whose session it is now, so stop showing the old one.
          setToken(null);
          setUser(null);
        })
        .finally(() => setIsLoading(false));
    const handleStorage = (e: StorageEvent) => {
      if (e.key !== SESSION_KEY) return;
      // Read the marker now: the event may be old, and another tab may have signed in since.
      if (localStorage.getItem(SESSION_KEY) === null) apiService.leaveSession();
      else restore();
    };

    // The Back button can bring back a page as it was, with the data of someone who has signed out.
    const handlePageShow = (e: PageTransitionEvent) => {
      if (e.persisted) window.location.reload();
    };

    apiService.onSessionRefreshed = (session) => {
      setToken(session.token);
      setUser(session.user);
    };
    window.addEventListener('storage', handleStorage);
    window.addEventListener('pageshow', handlePageShow);
    if (localStorage.getItem(SESSION_KEY) !== null) restore();

    return () => {
      apiService.onSessionRefreshed = null;
      window.removeEventListener('storage', handleStorage);
      window.removeEventListener('pageshow', handlePageShow);
    };
  }, []);

  const login = async (email: string, password: string) => {
    try {
      const response = await apiService.login({ email, password });

      if (response.success && response.data) {
        const { token: newToken, user: newUser } = response.data;
        setToken(newToken);
        setUser(newUser);
      } else {
        throw new Error(response.message || 'Login failed');
      }
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Login failed';
      const axiosMsg = (error as { response?: { data?: { message?: string } } })?.response?.data?.message;
      console.error('Login error:', error);
      throw new Error(axiosMsg || msg);
    }
  };

  const register = async (data: RegisterRequest) => {
    try {
      const response = await apiService.register(data);

      if (response.success && response.data) {
        const { token: newToken, user: newUser } = response.data;
        setToken(newToken);
        setUser(newUser);
      } else {
        throw new Error(response.message || 'Registration failed');
      }
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Registration failed';
      const axiosMsg = (error as { response?: { data?: { message?: string } } })?.response?.data?.message;
      console.error('Registration error:', error);
      throw new Error(axiosMsg || msg);
    }
  };

  const logout = () => apiService.logout();

  const forgotPassword = async (email: string) => {
    await apiService.forgotPassword(email);
  };

  const resetPassword = async (resetToken: string, newPassword: string, confirmPassword: string) => {
    const response = await apiService.resetPassword(resetToken, newPassword, confirmPassword);
    if (!response.success) {
      throw new Error(response.message || 'Password reset failed');
    }
  };

  // userId is the account the verification token belonged to. Only that user is
  // marked: someone signed in as B who opens A's link (or whose session switches
  // to B in another tab while A's request is in flight) must stay unverified.
  // Functional update so a caller holding an older render's copy of this
  // function (e.g. from before the session was restored) checks the current
  // user rather than a stale one.
  const markEmailVerified = (userId: number) => {
    setUser((prev) => (prev?.id === userId ? { ...prev, isEmailVerified: true } : prev));
    // Other tabs re-read the user from the server. Keeps the sign-in time, as it's the same session.
    const marker = localStorage.getItem(SESSION_KEY);
    if (marker !== null) localStorage.setItem(SESSION_KEY, `${marker.split('.')[0]}.${Date.now()}`);
  };

  const value: AuthContextType = {
    user,
    token,
    login,
    register,
    logout,
    forgotPassword,
    resetPassword,
    markEmailVerified,
    isAuthenticated: !!token && !!user,
    isLoading,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

// eslint-disable-next-line react-refresh/only-export-components
export const useAuth = () => {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
