import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, act, waitFor } from '@testing-library/react'
import type { User } from '../types/auth'

// ── Mocks ──────────────────────────────────────────────────────────────────────

const apiService = vi.hoisted(() => ({
  refreshSession: vi.fn(),
  leaveSession: vi.fn(),
  notifyUserChanged: vi.fn(),
  logout: vi.fn(),
  onSessionRefreshed: null as ((session: { token: string; user: User }) => void) | null,
}))
vi.mock('../services/api', () => ({ apiService, SESSION_KEY: 'session' }))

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
  const { user, token, isAuthenticated, isLoading, markEmailVerified, logout } = useAuth()
  firstMarkEmailVerified ??= markEmailVerified
  return (
    <div>
      <button onClick={() => markEmailVerified(1)}>verify user 1</button>
      <button onClick={() => markEmailVerified(2)}>verify user 2</button>
      <button onClick={() => logout().catch(() => {})}>log out</button>
      <span data-testid="loading">{String(isLoading)}</span>
      <span data-testid="verified">{String(user?.isEmailVerified ?? 'null')}</span>
      <span data-testid="email">{user?.email ?? 'null'}</span>
      <span data-testid="token">{token ?? 'null'}</span>
      <span data-testid="authenticated">{String(isAuthenticated)}</span>
    </div>
  )
}

/** The server's answer to the next refreshes: this user's session, or an HTTP error. */
function serverSession(answer: User | { status: number }) {
  apiService.refreshSession.mockImplementation(async () => {
    if ('status' in answer) throw Object.assign(new Error('refresh failed'), { isAxiosError: true, response: answer })
    apiService.onSessionRefreshed?.({ token: `tok${answer.id}`, user: answer })
  })
}

function renderAuthProvider() {
  return render(
    <AuthProvider>
      <AuthProbe />
    </AuthProvider>,
  )
}

/** Change the session marker as if another tab did it. */
function otherTabSets(newValue: string | null, key = 'session') {
  if (newValue === null) localStorage.removeItem(key)
  else localStorage.setItem(key, newValue)
  act(() => {
    window.dispatchEvent(new StorageEvent('storage', { key, newValue }))
  })
}

const text = (id: string) => screen.getByTestId(id).textContent

beforeEach(() => {
  vi.clearAllMocks()
  localStorage.clear()
  firstMarkEmailVerified = null
  apiService.logout.mockResolvedValue(undefined)
})

// ── Tests ──────────────────────────────────────────────────────────────────────

describe('AuthContext — restoring the session', () => {
  it('restores the user from the server without storing tokens or user data', async () => {
    localStorage.setItem('session', '1')
    serverSession(verifiedUser)
    renderAuthProvider()

    expect(text('loading')).toBe('true')
    await waitFor(() => expect(text('email')).toBe(verifiedUser.email))
    expect(text('authenticated')).toBe('true')
    expect(text('loading')).toBe('false')
    expect(Object.keys(localStorage)).toEqual(['session'])
  })

  it('makes no request and is not loading when there is no session', () => {
    renderAuthProvider()
    expect(text('loading')).toBe('false')
    expect(apiService.refreshSession).not.toHaveBeenCalled()
  })

  it.each([401, 503])('stops loading but keeps the marker on a %i', async (status) => {
    localStorage.setItem('session', '1')
    serverSession({ status })
    renderAuthProvider()

    await waitFor(() => expect(text('loading')).toBe('false'))
    expect(text('authenticated')).toBe('false')
    expect(localStorage.getItem('session')).toBe('1')
  })
})

describe('AuthContext — logout', () => {
  it('stays signed in when the server could not end the session', async () => {
    localStorage.setItem('session', '1')
    serverSession(verifiedUser)
    renderAuthProvider()
    await waitFor(() => expect(text('authenticated')).toBe('true'))

    apiService.logout.mockRejectedValueOnce(new Error('offline'))
    await act(async () => screen.getByText('log out').click())
    expect(text('authenticated')).toBe('true')
  })
})

describe('AuthContext — markEmailVerified', () => {
  beforeEach(async () => {
    localStorage.setItem('session', '1')
    serverSession(unverifiedUser) // id 1
    renderAuthProvider()
    await waitFor(() => expect(text('verified')).toBe('false'))
  })

  it("an in-flight verification for user 1 doesn't mark user 2 after another tab switches accounts", async () => {
    // Another tab signs in as user 2 while user 1's verify request is pending.
    serverSession({ ...unverifiedUser, id: 2, email: 'bob@example.com' })
    otherTabSets('2')
    await waitFor(() => expect(text('email')).toBe('bob@example.com'))

    // User 1's request completes, calling the function captured before the switch.
    act(() => firstMarkEmailVerified!(1))
    expect(text('verified')).toBe('false')

    // The same stale function still works for the user who is signed in now.
    act(() => firstMarkEmailVerified!(2))
    expect(text('verified')).toBe('true')
  })

  it('marks the signed-in user verified and tells other tabs', () => {
    act(() => screen.getByText('verify user 1').click())
    expect(text('verified')).toBe('true')
    expect(apiService.notifyUserChanged).toHaveBeenCalledOnce()
  })

  it("leaves the signed-in user unverified when the link verified someone else's account", () => {
    act(() => screen.getByText('verify user 2').click())
    expect(text('verified')).toBe('false')
  })
})

describe('AuthContext — cross-tab sync', () => {
  it('signs in when another tab signs in', async () => {
    renderAuthProvider()
    serverSession(verifiedUser)
    otherTabSets('1')
    await waitFor(() => expect(text('authenticated')).toBe('true'))
  })

  it('signs out when another tab signs out', async () => {
    localStorage.setItem('session', '1')
    serverSession(verifiedUser)
    renderAuthProvider()
    await waitFor(() => expect(text('authenticated')).toBe('true'))

    otherTabSets(null)
    // Reloads the page, which drops the cached data of the user who left.
    expect(apiService.leaveSession).toHaveBeenCalledOnce()
  })

  it('stops showing the old user when the new session cannot be read', async () => {
    localStorage.setItem('session', '1')
    serverSession(verifiedUser)
    renderAuthProvider()
    await waitFor(() => expect(text('authenticated')).toBe('true'))

    serverSession({ status: 503 })
    otherTabSets('2')
    await waitFor(() => expect(text('authenticated')).toBe('false'))
    expect(text('email')).toBe('null')
  })

  it('reloads a page that the Back button brought back', () => {
    const reload = vi.fn()
    vi.stubGlobal('location', { reload })
    renderAuthProvider()
    const show = (persisted: boolean) => window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted }))
    show(false)
    expect(reload).not.toHaveBeenCalled()
    show(true)
    expect(reload).toHaveBeenCalledOnce()
    vi.unstubAllGlobals()
  })

  it('follows the newer sign-in when a sign-out event arrives late', async () => {
    renderAuthProvider()
    serverSession(verifiedUser)
    localStorage.setItem('session', '2')
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: 'session', newValue: null }))
    })
    await waitFor(() => expect(text('authenticated')).toBe('true'))
    expect(apiService.leaveSession).not.toHaveBeenCalled()
  })

  it('ignores storage events for unrelated keys', () => {
    renderAuthProvider()
    otherTabSets('dark', 'theme')
    expect(apiService.refreshSession).not.toHaveBeenCalled()
  })
})
