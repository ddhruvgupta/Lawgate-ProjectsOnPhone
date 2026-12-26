import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, act, waitFor } from '@testing-library/react'
import type { User } from '../types/auth'

// ── Mocks ──────────────────────────────────────────────────────────────────────

// Prevent real API calls from the initial-mount effect
vi.mock('../services/api', () => ({
  apiService: {},
}))

// Import after mocks so the module picks up the mock
const { AuthProvider, useAuth } = await import('../contexts/AuthContext')

// ── Helpers ────────────────────────────────────────────────────────────────────

/** A minimal verified user fixture. */
const verifiedUser: User = {
  id: 1,
  email: 'alice@example.com',
  firstName: 'Alice',
  lastName: 'Smith',
  role: 'User',
  companyId: 1,
  isActive: true,
  isEmailVerified: true,
}

/** A minimal unverified user fixture. */
const unverifiedUser: User = {
  ...verifiedUser,
  isEmailVerified: false,
}

/** markEmailVerified from the probe's first render, to call after the session changes. */
let firstMarkEmailVerified: ((userId: number) => void) | null = null

/** Renders a probe component that exposes AuthContext values via test-ids. */
function AuthProbe() {
  const { user, token, isAuthenticated, markEmailVerified } = useAuth()
  firstMarkEmailVerified ??= markEmailVerified
  return (
    <div>
      <button onClick={() => markEmailVerified(1)}>verify user 1</button>
      <button onClick={() => markEmailVerified(2)}>verify user 2</button>
      <span data-testid="verified">{String(user?.isEmailVerified ?? 'null')}</span>
      <span data-testid="email">{user?.email ?? 'null'}</span>
      <span data-testid="token">{token ?? 'null'}</span>
      <span data-testid="authenticated">{String(isAuthenticated)}</span>
    </div>
  )
}

function renderAuthProvider(initialLocalStorage: Record<string, string> = {}) {
  // Seed localStorage before mounting
  Object.entries(initialLocalStorage).forEach(([k, v]) => localStorage.setItem(k, v))

  return render(
    <AuthProvider>
      <AuthProbe />
    </AuthProvider>,
  )
}

/** Dispatch a 'storage' event as if another tab wrote to localStorage. */
function dispatchStorageEvent(key: string, newValue: string | null) {
  const event = new StorageEvent('storage', { key, newValue })
  window.dispatchEvent(event)
}

// ── Tests ──────────────────────────────────────────────────────────────────────

describe('AuthContext — markEmailVerified', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    firstMarkEmailVerified = null
  })

  it("an in-flight verification for user 1 doesn't mark user 2 after another tab switches accounts", async () => {
    localStorage.setItem('token', 'tok1')
    localStorage.setItem('user', JSON.stringify(unverifiedUser)) // id 1
    renderAuthProvider()
    await waitFor(() => expect(screen.getByTestId('verified').textContent).toBe('false'))

    // Another tab signs in as user 2 while user 1's verify request is pending.
    const bob = { ...unverifiedUser, id: 2, email: 'bob@example.com' }
    localStorage.setItem('token', 'tok2')
    localStorage.setItem('user', JSON.stringify(bob))
    act(() => dispatchStorageEvent('user', JSON.stringify(bob)))
    await waitFor(() => expect(screen.getByTestId('email').textContent).toBe('bob@example.com'))

    // User 1's request completes, calling the function captured before the switch.
    act(() => firstMarkEmailVerified!(1))
    expect(screen.getByTestId('email').textContent).toBe('bob@example.com')
    expect(screen.getByTestId('verified').textContent).toBe('false')
    expect(JSON.parse(localStorage.getItem('user')!)).toMatchObject({ id: 2, isEmailVerified: false })

    // The same stale function still works for the user who is signed in now.
    act(() => firstMarkEmailVerified!(2))
    expect(screen.getByTestId('verified').textContent).toBe('true')
  })

  it('marks the signed-in user verified when the verified account is theirs', async () => {
    localStorage.setItem('token', 'tok123')
    localStorage.setItem('user', JSON.stringify(unverifiedUser)) // id 1
    renderAuthProvider()
    await waitFor(() => expect(screen.getByTestId('verified').textContent).toBe('false'))

    act(() => screen.getByText('verify user 1').click())

    await waitFor(() => expect(screen.getByTestId('verified').textContent).toBe('true'))
    expect(JSON.parse(localStorage.getItem('user')!).isEmailVerified).toBe(true)
  })

  it("leaves the signed-in user unverified when the link verified someone else's account", async () => {
    // Signed in as user 1, but the token belonged to user 2 (or the session switched
    // to user 1 while user 2's request was in flight). The server verified user 2 only.
    localStorage.setItem('token', 'tok123')
    localStorage.setItem('user', JSON.stringify(unverifiedUser)) // id 1
    renderAuthProvider()
    await waitFor(() => expect(screen.getByTestId('verified').textContent).toBe('false'))

    act(() => screen.getByText('verify user 2').click())

    expect(screen.getByTestId('verified').textContent).toBe('false')
    expect(JSON.parse(localStorage.getItem('user')!).isEmailVerified).toBe(false)
  })
})

describe('AuthContext — cross-tab storage sync', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
  })

  it('updates user.isEmailVerified when another tab writes a verified user to localStorage', async () => {
    // Start logged-in with an unverified user
    localStorage.setItem('token', 'tok123')
    localStorage.setItem('user', JSON.stringify(unverifiedUser))
    renderAuthProvider()

    // Wait for the initial mount effect to load the stored values
    await waitFor(() => expect(screen.getByTestId('verified').textContent).toBe('false'))

    // Another tab verifies email and writes updated user to localStorage
    const updated = { ...unverifiedUser, isEmailVerified: true }
    localStorage.setItem('user', JSON.stringify(updated))

    act(() => dispatchStorageEvent('user', JSON.stringify(updated)))

    await waitFor(() => expect(screen.getByTestId('verified').textContent).toBe('true'))
  })

  it('updates both token and user atomically when another tab logs in', async () => {
    renderAuthProvider() // start logged-out

    localStorage.setItem('token', 'new-token')
    localStorage.setItem('user', JSON.stringify(verifiedUser))

    // Simulate the token key being the last write (the event that triggers sync)
    act(() => dispatchStorageEvent('token', 'new-token'))

    await waitFor(() => {
      expect(screen.getByTestId('token').textContent).toBe('new-token')
      expect(screen.getByTestId('email').textContent).toBe(verifiedUser.email)
      expect(screen.getByTestId('authenticated').textContent).toBe('true')
    })
  })

  it('logs the user out in this tab when another tab clears localStorage (token → null)', async () => {
    localStorage.setItem('token', 'tok123')
    localStorage.setItem('user', JSON.stringify(verifiedUser))
    renderAuthProvider()

    await waitFor(() => expect(screen.getByTestId('authenticated').textContent).toBe('true'))

    // Another tab logs out — clears localStorage first, then fires the event
    localStorage.removeItem('token')
    localStorage.removeItem('user')

    act(() => dispatchStorageEvent('token', null))

    await waitFor(() => {
      expect(screen.getByTestId('token').textContent).toBe('null')
      expect(screen.getByTestId('email').textContent).toBe('null')
      expect(screen.getByTestId('authenticated').textContent).toBe('false')
    })
  })

  it('falls back to null user when localStorage contains corrupted JSON', async () => {
    localStorage.setItem('token', 'tok123')
    localStorage.setItem('user', JSON.stringify(verifiedUser))
    renderAuthProvider()

    await waitFor(() => expect(screen.getByTestId('email').textContent).toBe(verifiedUser.email))

    // Corrupt the stored user value
    localStorage.setItem('user', 'not-valid-json}}}')

    act(() => dispatchStorageEvent('user', 'not-valid-json}}}'))

    // User should be cleared; auth should reflect no valid user
    await waitFor(() => expect(screen.getByTestId('email').textContent).toBe('null'))
  })

  it('ignores storage events for unrelated keys', async () => {
    localStorage.setItem('token', 'tok123')
    localStorage.setItem('user', JSON.stringify(verifiedUser))
    renderAuthProvider()

    await waitFor(() => expect(screen.getByTestId('email').textContent).toBe(verifiedUser.email))

    act(() => dispatchStorageEvent('theme', 'dark'))

    // State should be unchanged
    expect(screen.getByTestId('email').textContent).toBe(verifiedUser.email)
    expect(screen.getByTestId('token').textContent).toBe('tok123')
  })
})
