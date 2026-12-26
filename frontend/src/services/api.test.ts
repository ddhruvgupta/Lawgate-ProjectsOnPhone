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

beforeEach(() => {
  calls.length = 0
  localStorage.clear()
  apiService.clearSession()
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
    localStorage.setItem(SESSION_KEY, '1')
    routes = { '/auth/refresh': () => ({ status: 503 }), '/projects': () => ({ status: 401 }) }
    await expect(apiService.getProjects()).rejects.toThrow()
    expect(localStorage.getItem(SESSION_KEY)).toBe('1')
  })

  it('logs out only after a running refresh, so its new cookie is the one cleared', async () => {
    let finishRefresh = () => {}
    routes = {
      '/auth/refresh': () => new Promise((resolve) => { finishRefresh = () => resolve(session('new')) }),
      '/auth/logout': () => ({ status: 200 }),
    }
    const refresh = apiService.refreshSession()
    const logout = apiService.logout()
    await vi.waitFor(() => expect(calls).toEqual(['/auth/refresh']))
    finishRefresh()
    await Promise.all([refresh, logout])
    expect(calls).toEqual(['/auth/refresh', '/auth/logout'])
  })
})
