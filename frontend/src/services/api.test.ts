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

const session = (token: string) => ({ status: 200, data: { success: true, data: { token, user: { id: 1 } } } })
const authorized = (token: string, data: unknown) => (config: InternalAxiosRequestConfig) =>
  config.headers.Authorization === `Bearer ${token}` ? { status: 200, data } : { status: 401 }

let location: { href: string }

beforeEach(() => {
  calls.length = 0
  apiService.clearSession()
  localStorage.clear()
  localStorage.setItem(SESSION_KEY, '1')
  location = { href: '/projects' }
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
})
