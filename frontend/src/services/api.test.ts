import { describe, it, expect, vi, beforeEach } from 'vitest'
import { AxiosError, type AxiosAdapter, type InternalAxiosRequestConfig } from 'axios'
import { apiService, SESSION_KEY } from './api'

/** Fake server: `routes` maps a URL to a status and body, or a function of the request. */
type Reply = { status: number; data?: unknown }
let routes: Record<string, (config: InternalAxiosRequestConfig) => Reply | Promise<Reply>>
const calls: string[] = []

const adapter: AxiosAdapter = async (config) => {
  calls.push(config.url!)
  const { status, data } = await routes[config.url!](config)
  const response = { status, data, statusText: '', headers: {}, config }
  if (status >= 400) throw new AxiosError('failed', undefined, config, null, response)
  return response
}
const axiosInstance = (apiService as unknown as { api: { defaults: { adapter: AxiosAdapter } } }).api
axiosInstance.defaults.adapter = adapter

const session = (token: string, id = 1) => ({ status: 200, data: { success: true, data: { token, user: { id } } } })
const authorized = (token: string, data: unknown) => (config: InternalAxiosRequestConfig) =>
  config.headers.Authorization === `Bearer ${token}` ? { status: 200, data } : { status: 401 }

let location: { href: string }

beforeEach(() => {
  calls.length = 0
  Object.assign(apiService, { accessToken: null, userId: null, signInTime: '1', onSessionRefreshed: null })
  localStorage.clear()
  localStorage.setItem(SESSION_KEY, '1')
  document.body.hidden = false
  location = { href: '/projects' }
  vi.unstubAllGlobals()
  vi.stubGlobal('location', location) // jsdom can't navigate
})

describe('apiService session handling', () => {
  it('keeps the access token out of localStorage', async () => {
    routes = { '/auth/login': () => session('secret-token') }
    await apiService.login({ email: 'a@b.c', password: 'x' })
    expect(Object.keys(localStorage)).toEqual([SESSION_KEY])
    expect(JSON.stringify(localStorage)).not.toContain('secret-token')
  })

  it('refreshes once for concurrent 401s and retries each request', async () => {
    routes = {
      '/auth/refresh': () => session('new'),
      '/projects': authorized('new', ['p']),
      '/projects/1': authorized('new', 'one'),
    }
    const results = await Promise.all([apiService.getProjects(), apiService.getProject(1)])
    expect(results).toEqual([['p'], 'one'])
    expect(calls.filter((url) => url === '/auth/refresh')).toHaveLength(1)
  })

  it('keeps the session when the refresh fails for a reason other than 401', async () => {
    routes = { '/auth/refresh': () => ({ status: 503 }), '/projects': () => ({ status: 401 }) }
    await expect(apiService.getProjects()).rejects.toThrow()
    expect(localStorage.getItem(SESSION_KEY)).toBe('1')
    expect(location.href).toBe('/projects')
  })

  it('loads the login page on logout, so cached data does not reach the next user', async () => {
    routes = { '/auth/logout': () => ({ status: 200 }) }
    await apiService.logout()
    expect(localStorage.getItem(SESSION_KEY)).toBeNull()
    expect(location.href).toBe('/login')
  })

  it('ignores a refresh that finishes after another tab signed out', async () => {
    const onRefreshed = vi.fn()
    apiService.onSessionRefreshed = onRefreshed
    routes = {
      '/auth/refresh': () => {
        localStorage.removeItem(SESSION_KEY) // the other tab
        return session('stale')
      },
    }
    await expect(apiService.refreshSession()).rejects.toThrow('Signed out')
    expect(onRefreshed).not.toHaveBeenCalled()
  })

  it('refreshes again if another tab signed in meanwhile', async () => {
    const onRefreshed = vi.fn()
    apiService.onSessionRefreshed = onRefreshed
    routes = {
      '/auth/refresh': () => {
        if (calls.length > 1) return session('current')
        localStorage.setItem(SESSION_KEY, '2') // the other tab
        return session('stale')
      },
    }
    expect((await apiService.refreshSession()).token).toBe('current')
    expect(onRefreshed).toHaveBeenCalledOnce()
  })

  it('reloads the page on a 401 if someone was signed in, without signing out other tabs', async () => {
    routes = { '/auth/refresh': () => ({ status: 401 }) }
    await expect(apiService.refreshSession()).rejects.toThrow()
    expect(location.href).toBe('/projects') // nobody was signed in here, so nothing is cached

    routes = { '/auth/refresh': () => session('a') }
    await apiService.refreshSession()
    routes = { '/auth/refresh': () => ({ status: 401 }) }
    await expect(apiService.refreshSession()).rejects.toThrow()
    expect(location.href).toBe('/login')
    expect(localStorage.getItem(SESSION_KEY)).toBe('1')
  })

  it('reloads the page instead of showing another user the cached data', async () => {
    routes = { '/auth/refresh': () => session('a', 1) }
    await apiService.refreshSession()
    const onRefreshed = vi.fn()
    apiService.onSessionRefreshed = onRefreshed
    routes = { '/auth/refresh': () => session('b', 2) }
    await expect(apiService.refreshSession()).rejects.toThrow('Another user')
    expect(location.href).toBe('/dashboard')
    expect(onRefreshed).not.toHaveBeenCalled()
  })

  it('reloads the page when a different user signs in on it', async () => {
    routes = { '/auth/refresh': () => session('a', 1), '/auth/login': () => session('b', 2) }
    await apiService.refreshSession()
    await expect(apiService.login({ email: 'b@b.c', password: 'x' })).rejects.toThrow('Another user')
    expect(location.href).toBe('/dashboard')
    expect(document.body.hidden).toBe(true)
    expect(localStorage.getItem(SESSION_KEY)).not.toBe('1') // tells the other tabs
  })

  it('does not end a session that another tab started while the logout waited', async () => {
    vi.stubGlobal('navigator', {
      locks: {
        request: async (_name: string, run: () => Promise<unknown>) => {
          localStorage.setItem(SESSION_KEY, '2') // the other tab, which had the lock
          return run()
        },
      },
    })
    await apiService.logout()
    expect(calls).toEqual([])
    expect(localStorage.getItem(SESSION_KEY)).toBe('2')
    expect(location.href).toBe('/login')
  })

  it('does not end a session that another tab started before the logout, if this tab could not load it', async () => {
    routes = { '/auth/refresh': () => session('a', 1) }
    await apiService.refreshSession()
    localStorage.setItem(SESSION_KEY, '2') // the other tab
    routes = { '/auth/refresh': () => ({ status: 503 }) }
    await expect(apiService.refreshSession()).rejects.toThrow()
    calls.length = 0

    await apiService.logout()
    expect(calls).toEqual([])
    expect(localStorage.getItem(SESSION_KEY)).toBe('2')
  })

  it("keeps another tab's newer sign-in when telling tabs about a user change", async () => {
    vi.stubGlobal('navigator', {
      locks: {
        request: async (_name: string, run: () => Promise<unknown>) => {
          localStorage.setItem(SESSION_KEY, '2') // the other tab, which had the lock
          return run()
        },
      },
    })
    await apiService.notifyUserChanged()
    expect(localStorage.getItem(SESSION_KEY)).toMatch(/^2\.\d+$/)
  })

  it('still logs out if an email was verified in another tab while the logout waited', async () => {
    vi.stubGlobal('navigator', {
      locks: {
        request: async (_name: string, run: () => Promise<unknown>) => {
          localStorage.setItem(SESSION_KEY, '1.5') // notifyUserChanged in the other tab
          return run()
        },
      },
    })
    routes = { '/auth/logout': () => ({ status: 200 }) }
    await apiService.logout()
    expect(calls).toEqual(['/auth/logout'])
    expect(localStorage.getItem(SESSION_KEY)).toBeNull()
  })

  it('holds back requests that change the cookie while another one runs', async () => {
    let queue: Promise<unknown> = Promise.resolve()
    const request = (_name: string, run: () => Promise<unknown>) => (queue = queue.then(run))
    vi.stubGlobal('navigator', { locks: { request } })
    let answer!: (reply: Reply) => void
    routes = {
      '/auth/refresh': () => new Promise<Reply>((resolve) => (answer = resolve)),
      '/auth/logout': () => ({ status: 200 }),
    }
    const refresh = apiService.refreshSession()
    const logout = apiService.logout()
    await vi.waitFor(() => expect(answer).toBeDefined())
    expect(calls).toEqual(['/auth/refresh'])

    answer(session('a'))
    await Promise.all([refresh, logout])
    expect(calls).toEqual(['/auth/refresh', '/auth/logout'])
    expect(localStorage.getItem(SESSION_KEY)).toBeNull()
  })
})
