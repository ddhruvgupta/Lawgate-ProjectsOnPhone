import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import type { AuthContextType } from '../types/auth'
import type { User } from '../types'

// ── Mocks ──────────────────────────────────────────────────────────────────────

const mockResendVerification = vi.fn()

vi.mock('../services/api', () => ({
  apiService: { resendVerification: mockResendVerification },
}))

vi.mock('../contexts/AuthContext', () => ({
  useAuth: vi.fn(),
}))

// Import after mocks
import { useAuth } from '../contexts/AuthContext'
const { ResendVerificationPage } = await import('./ResendVerificationPage')

// ── Helpers ────────────────────────────────────────────────────────────────────

function mockAuth(overrides: Partial<AuthContextType> = {}) {
  vi.mocked(useAuth).mockReturnValue({
    user: null,
    token: null,
    markEmailVerified: vi.fn(),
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

const loggedInUser = { email: 'owner@example.com' } as User

function renderPage(state?: { email?: string }) {
  return render(
    <MemoryRouter initialEntries={[{ pathname: '/resend-verification', state }]}>
      <ResendVerificationPage />
    </MemoryRouter>,
  )
}

// ── Tests ──────────────────────────────────────────────────────────────────────

describe('ResendVerificationPage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockResendVerification.mockResolvedValue({ success: true })
  })

  describe('logged out', () => {
    it('shows an email form instead of failing', () => {
      mockAuth()
      renderPage()

      expect(screen.getByLabelText('Email address')).toBeInTheDocument()
      expect(screen.queryByText('Could not send email')).not.toBeInTheDocument()
      expect(mockResendVerification).not.toHaveBeenCalled()
    })

    it('prefills the email passed from the login page', () => {
      mockAuth()
      renderPage({ email: 'invitee@example.com' })

      expect(screen.getByLabelText('Email address')).toHaveValue('invitee@example.com')
    })

    it('sends to the entered address and shows a neutral confirmation', async () => {
      mockAuth()
      renderPage()

      await userEvent.type(screen.getByLabelText('Email address'), '  invitee@example.com ')
      await userEvent.click(screen.getByRole('button', { name: 'Send verification link' }))

      expect(mockResendVerification).toHaveBeenCalledWith('invitee@example.com')
      await waitFor(() => expect(screen.getByText('Check your email')).toBeInTheDocument())
      expect(screen.getByText(/belongs to an account that still needs/)).toBeInTheDocument()
      expect(screen.getByRole('link', { name: 'Back to sign in' })).toHaveAttribute('href', '/login')
    })

    it('locks the field while sending and confirms the address actually sent to', async () => {
      mockAuth()
      let resolveSend!: (v: unknown) => void
      mockResendVerification.mockReturnValueOnce(new Promise((r) => { resolveSend = r }))
      renderPage({ email: 'first@example.com' })

      await userEvent.click(screen.getByRole('button', { name: 'Send verification link' }))

      const input = screen.getByLabelText('Email address')
      expect(input).toBeDisabled()
      expect(screen.getByRole('button', { name: 'Sending...' })).toBeDisabled()

      resolveSend({ success: true })
      await waitFor(() => expect(screen.getByText('Check your email')).toBeInTheDocument())
      expect(screen.getByText('first@example.com')).toBeInTheDocument()
    })

    it('shows an error and keeps the form when the request fails', async () => {
      mockAuth()
      mockResendVerification.mockRejectedValueOnce(new Error('Network error'))
      renderPage({ email: 'invitee@example.com' })

      await userEvent.click(screen.getByRole('button', { name: 'Send verification link' }))

      await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Could not send the email'))
      expect(screen.getByLabelText('Email address')).toBeInTheDocument()
    })
  })

  describe('logged in', () => {
    it('sends to the user\'s own address automatically, once', async () => {
      mockAuth({ user: loggedInUser, isAuthenticated: true })
      renderPage()

      await waitFor(() => expect(screen.getByText('Check your email')).toBeInTheDocument())
      expect(mockResendVerification).toHaveBeenCalledTimes(1)
      expect(mockResendVerification).toHaveBeenCalledWith('owner@example.com')
      expect(screen.queryByLabelText('Email address')).not.toBeInTheDocument()
      expect(screen.getByRole('link', { name: 'Back to dashboard' })).toHaveAttribute('href', '/dashboard')
    })

    it('waits for the auth state to load before deciding', () => {
      mockAuth({ isLoading: true })
      renderPage()

      expect(screen.getByText('Loading…')).toBeInTheDocument()
      expect(screen.queryByLabelText('Email address')).not.toBeInTheDocument()
      expect(mockResendVerification).not.toHaveBeenCalled()
    })

    it('starts over for a different user when the session changes in another tab', async () => {
      mockAuth({ user: loggedInUser, isAuthenticated: true })
      const { rerender } = renderPage()
      await waitFor(() => expect(screen.getByText('Check your email')).toBeInTheDocument())

      // Another tab logs in as a different user; AuthContext updates in place.
      let resolveSecond!: (v: unknown) => void
      mockResendVerification.mockReturnValueOnce(new Promise((r) => { resolveSecond = r }))
      mockAuth({ user: { email: 'other@example.com' } as User, isAuthenticated: true })
      rerender(
        <MemoryRouter initialEntries={['/resend-verification']}>
          <ResendVerificationPage />
        </MemoryRouter>,
      )

      // No leftover confirmation: a fresh send for the new user is in flight.
      expect(screen.getByText('Sending verification email…')).toBeInTheDocument()
      expect(mockResendVerification).toHaveBeenLastCalledWith('other@example.com')

      resolveSecond({ success: true })
      await waitFor(() => expect(screen.getByText('other@example.com')).toBeInTheDocument())
      expect(mockResendVerification).toHaveBeenCalledTimes(2)
    })

    it('offers a retry when the automatic send fails', async () => {
      mockAuth({ user: loggedInUser, isAuthenticated: true })
      mockResendVerification.mockRejectedValueOnce(new Error('Network error'))
      renderPage()

      await waitFor(() => expect(screen.getByText('Could not send email')).toBeInTheDocument())
      await userEvent.click(screen.getByRole('button', { name: 'Try again' }))

      await waitFor(() => expect(screen.getByText('Check your email')).toBeInTheDocument())
      expect(mockResendVerification).toHaveBeenCalledTimes(2)
    })
  })
})
