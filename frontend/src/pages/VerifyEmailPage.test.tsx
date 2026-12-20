import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { StrictMode } from 'react'
import { render, screen, waitFor, act, fireEvent } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import type { AuthContextType } from '../types/auth'

// ── Mocks ──────────────────────────────────────────────────────────────────────

const mockMarkEmailVerified = vi.fn()
const mockNavigate = vi.fn()
const mockVerifyEmail = vi.fn()

vi.mock('../services/api', () => ({
  apiService: { verifyEmail: mockVerifyEmail },
}))

vi.mock('../contexts/AuthContext', () => ({
  useAuth: vi.fn(),
}))

vi.mock('react-router-dom', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-router-dom')>()
  return { ...actual, useNavigate: () => mockNavigate }
})

// Import after mocks
import { useAuth } from '../contexts/AuthContext'
const { VerifyEmailPage } = await import('./VerifyEmailPage')

// ── Helpers ────────────────────────────────────────────────────────────────────

/** A successful verify-email response; userId is the account the token belonged to. */
const VERIFIED = { success: true, data: { userId: 7 } }

/** An axios-style HTTP error, as apiService rejects with for non-2xx responses. */
function httpError(status: number) {
  return Object.assign(new Error(`Request failed with status code ${status}`), {
    isAxiosError: true,
    response: { status },
  })
}

function mockAuth(overrides: Partial<AuthContextType> = {}) {
  vi.mocked(useAuth).mockReturnValue({
    user: null,
    token: null,
    markEmailVerified: mockMarkEmailVerified,
    isAuthenticated: false,
    isLoading: false,
    login: vi.fn(),
    register: vi.fn(),
    logout: vi.fn(),
    forgotPassword: vi.fn(),
    resetPassword: vi.fn(),
    ...overrides,
  } as AuthContextType)
}

function renderPage(token = 'valid-token', isAuthenticated = false) {
  mockAuth({ isAuthenticated })
  return render(
    <MemoryRouter initialEntries={[`/verify-email?token=${token}`]}>
      <VerifyEmailPage />
    </MemoryRouter>,
  )
}

// ── Tests ──────────────────────────────────────────────────────────────────────

describe('VerifyEmailPage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    // shouldAdvanceTime: real time still ticks (so waitFor can poll),
    // while vi.advanceTimersByTime() gives manual control over the 2 s timer.
    vi.useFakeTimers({ shouldAdvanceTime: true })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('redirects an authenticated user to /dashboard after successful verification', async () => {
    mockVerifyEmail.mockResolvedValueOnce(VERIFIED)
    renderPage('valid-token', /* isAuthenticated */ true)

    // Await the API call to resolve and the success state to render
    await waitFor(() => expect(screen.getByText('Email Verified!')).toBeInTheDocument())
    // Passes the verified account's id; AuthContext only marks the signed-in user if it matches.
    expect(mockMarkEmailVerified).toHaveBeenCalledExactlyOnceWith(7)

    // Advance past the 2 s delay
    act(() => { vi.advanceTimersByTime(2000) })

    expect(mockNavigate).toHaveBeenCalledWith('/dashboard', { replace: true })
  })

  it('redirects an unauthenticated user to /login after successful verification', async () => {
    mockVerifyEmail.mockResolvedValueOnce(VERIFIED)
    renderPage('valid-token', /* isAuthenticated */ false)

    await waitFor(() => expect(screen.getByText('Email Verified!')).toBeInTheDocument())

    act(() => { vi.advanceTimersByTime(2000) })

    expect(mockNavigate).toHaveBeenCalledWith('/login', { replace: true })
  })

  it('does not navigate before the 2 s delay elapses', async () => {
    mockVerifyEmail.mockResolvedValueOnce(VERIFIED)
    renderPage('valid-token', true)

    await waitFor(() => expect(screen.getByText('Email Verified!')).toBeInTheDocument())

    act(() => { vi.advanceTimersByTime(1000) })

    expect(mockNavigate).not.toHaveBeenCalled()
  })

  it('clears the redirect timer when the component unmounts before the delay', async () => {
    mockVerifyEmail.mockResolvedValueOnce(VERIFIED)
    const { unmount } = renderPage('valid-token', true)

    await waitFor(() => expect(screen.getByText('Email Verified!')).toBeInTheDocument())

    unmount()

    // Even after the delay, navigate should NOT have been called on an unmounted component
    act(() => { vi.advanceTimersByTime(2000) })

    expect(mockNavigate).not.toHaveBeenCalled()
  })

  it('shows the unusable-link message when the API returns success: false', async () => {
    mockVerifyEmail.mockResolvedValueOnce({ success: false, message: 'Token expired' })
    renderPage()

    await waitFor(() => expect(screen.getByText("This link can't be used")).toBeInTheDocument())
    expect(mockNavigate).not.toHaveBeenCalled()
  })

  it('shows the unusable-link message when the API rejects the token (HTTP 400)', async () => {
    mockVerifyEmail.mockRejectedValueOnce(httpError(400))
    renderPage()

    await waitFor(() => expect(screen.getByText("This link can't be used")).toBeInTheDocument())
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument()
    expect(mockNavigate).not.toHaveBeenCalled()
  })

  it('treats a rate limit (HTTP 429) as temporary: the link may still be good, so offer a retry', async () => {
    // The auth rate limiter answers before the token is even looked at.
    mockVerifyEmail.mockRejectedValueOnce(httpError(429))
    renderPage()

    await waitFor(() => expect(screen.getByText("We couldn't verify your email just now")).toBeInTheDocument())
    expect(screen.queryByText("This link can't be used")).not.toBeInTheDocument()

    mockVerifyEmail.mockResolvedValueOnce(VERIFIED)
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(screen.getByText('Email Verified!')).toBeInTheDocument())
  })

  it.each([500, 503])('treats a server error (HTTP %i) as temporary and offers a retry', async (status) => {
    mockVerifyEmail.mockRejectedValueOnce(httpError(status))
    renderPage()

    await waitFor(() => expect(screen.getByText("We couldn't verify your email just now")).toBeInTheDocument())
    expect(screen.queryByText("This link can't be used")).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
  })

  it('does not mark anyone verified when the response does not say whose account it was', async () => {
    // e.g. an older API during a deploy; the success screen still shows.
    mockVerifyEmail.mockResolvedValueOnce({ success: true, data: null })
    renderPage('valid-token', true)

    await waitFor(() => expect(screen.getByText('Email Verified!')).toBeInTheDocument())
    expect(mockMarkEmailVerified).not.toHaveBeenCalled()
  })

  it('does not call a link unusable when the server never answered, and lets the user retry', async () => {
    // e.g. axios timeout during an F1 cold start / serverless DB resume
    mockVerifyEmail.mockRejectedValueOnce(new Error('timeout of 15000ms exceeded'))
    renderPage()

    await waitFor(() => expect(screen.getByText("We couldn't verify your email just now")).toBeInTheDocument())
    expect(screen.queryByText("This link can't be used")).not.toBeInTheDocument()

    mockVerifyEmail.mockResolvedValueOnce(VERIFIED)
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))

    await waitFor(() => expect(screen.getByText('Email Verified!')).toBeInTheDocument())
    expect(mockVerifyEmail).toHaveBeenCalledTimes(2)
    expect(mockVerifyEmail).toHaveBeenLastCalledWith('valid-token')
  })

  it('waits for the session to be restored before verifying', async () => {
    mockVerifyEmail.mockResolvedValue(VERIFIED)
    mockAuth({ isLoading: true })
    const { rerender } = render(
      <MemoryRouter initialEntries={['/verify-email?token=valid-token']}>
        <VerifyEmailPage />
      </MemoryRouter>,
    )
    expect(mockVerifyEmail).not.toHaveBeenCalled()

    // Session restored: now verify, and markEmailVerified runs against the restored user.
    mockAuth({ isLoading: false, isAuthenticated: true })
    rerender(
      <MemoryRouter initialEntries={['/verify-email?token=valid-token']}>
        <VerifyEmailPage />
      </MemoryRouter>,
    )
    await waitFor(() => expect(screen.getByText('Email Verified!')).toBeInTheDocument())
    expect(mockVerifyEmail).toHaveBeenCalledOnce()
    expect(mockMarkEmailVerified).toHaveBeenCalledExactlyOnceWith(7)
  })

  it('verifies only once under StrictMode (tokens are single-use)', async () => {
    mockVerifyEmail.mockResolvedValue(VERIFIED)
    mockAuth({ isAuthenticated: false })
    render(
      <StrictMode>
        <MemoryRouter initialEntries={['/verify-email?token=valid-token']}>
          <VerifyEmailPage />
        </MemoryRouter>
      </StrictMode>,
    )

    await waitFor(() => expect(screen.getByText('Email Verified!')).toBeInTheDocument())
    expect(mockVerifyEmail).toHaveBeenCalledOnce()
  })

  it('hides "send a new one" from a signed-in user who is already verified', async () => {
    mockVerifyEmail.mockResolvedValueOnce({ success: false })
    mockAuth({ isAuthenticated: true, user: { isEmailVerified: true } as AuthContextType['user'] })
    render(
      <MemoryRouter initialEntries={['/verify-email?token=used-token']}>
        <VerifyEmailPage />
      </MemoryRouter>,
    )

    await waitFor(() => expect(screen.getByText("This link can't be used")).toBeInTheDocument())
    expect(screen.queryByText(/Send a new one/)).not.toBeInTheDocument()
  })

  it('offers "send a new one" to a signed-out user', async () => {
    mockVerifyEmail.mockResolvedValueOnce({ success: false })
    renderPage('used-token', false)

    await waitFor(() => expect(screen.getByText("This link can't be used")).toBeInTheDocument())
    expect(screen.getByRole('link', { name: /Send a new one/ })).toHaveAttribute('href', '/resend-verification')
  })

  it('shows the unusable-link message immediately when no token is present in the URL', async () => {
    mockAuth({ isAuthenticated: false })
    render(
      <MemoryRouter initialEntries={['/verify-email']}>
        <VerifyEmailPage />
      </MemoryRouter>,
    )

    // The microtask-based state update resolves quickly
    await waitFor(() => expect(screen.getByText("This link can't be used")).toBeInTheDocument())
    expect(mockVerifyEmail).not.toHaveBeenCalled()
  })
})
