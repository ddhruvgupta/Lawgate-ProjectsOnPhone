import { expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { Project } from '../types'

const mockUseAuth = vi.fn()
vi.mock('../contexts/AuthContext', () => ({ useAuth: () => mockUseAuth() }))
vi.mock('../contexts/ToastContext', () => ({ useToast: () => ({ showToast: vi.fn() }) }))

const project: Project = {
  id: 1,
  companyId: 1,
  name: 'Smith v. Jones',
  description: '',
  status: 'Active',
  createdAt: '2026-01-01T12:00:00Z',
  documentCount: 0,
}
vi.mock('../services/api', () => ({ apiService: { getProjects: async () => [project] } }))

const { ProjectsPage } = await import('./ProjectsPage')

it.each([
  ['Admin', true, true],
  ['User', true, false],
  ['Viewer', false, false],
])('offers a %s only what the API allows', async (role, canCreate, canDelete) => {
  mockUseAuth.mockReturnValue({ user: { id: 1, role } })
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={['/projects?new=1']}>
        <ProjectsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  )

  await screen.findByText('Smith v. Jones')
  // ?new=1 opens the form, which hides the page behind it from assistive technology.
  expect(screen.queryByRole('dialog') !== null).toBe(canCreate)
  expect(screen.queryAllByRole('button', { name: 'New Project', hidden: true }).length > 0).toBe(canCreate)
  expect(screen.queryByRole('button', { name: 'Delete Smith v. Jones', hidden: true }) !== null).toBe(canDelete)
})
