import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { User, AuthContextType } from '../types/auth'
import type { Document, Project, UploadUrlResponse } from '../types'

// ── Module mocks (must be hoisted) ───────────────────────────────────────────

const mockUseAuth = vi.fn<() => AuthContextType>()

vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => mockUseAuth(),
}))

const mockShowToast = vi.fn()
vi.mock('../contexts/ToastContext', () => ({
  useToast: () => ({ showToast: mockShowToast }),
}))

const mockApiService = {
  getProject: vi.fn(),
  getProjectDocuments: vi.fn(),
  updateProject: vi.fn(),
  deleteProject: vi.fn(),
  deleteDocument: vi.fn(),
  generateUploadUrl: vi.fn(),
  confirmUpload: vi.fn(),
  getDownloadUrl: vi.fn(),
}

vi.mock('../services/api', () => ({
  apiService: mockApiService,
}))

// ── Dynamic import (after mocks are in place) ─────────────────────────────────
const { ProjectDetailPage } = await import('./ProjectDetailPage')
const { COMPANY_QUERY_KEY } = await import('../hooks/useCompany')

// ── Helpers ──────────────────────────────────────────────────────────────────

const PROJECT_ID = 42

const sampleProject: Project = {
  id: PROJECT_ID,
  companyId: 1,
  name: 'Test Project',
  description: 'A test project',
  status: 'Active',
  createdAt: '2025-01-01T00:00:00Z',
  documentCount: 0,
}

const sampleDocument: Document = {
  id: 1,
  projectId: PROJECT_ID,
  fileName: 'brief.pdf',
  fileExtension: '.pdf',
  fileSizeBytes: 2048,
  documentType: 'Brief',
  version: 1,
  isLatestVersion: true,
  uploadedBy: 'Jane Owner',
  createdAt: '2025-01-15T10:00:00Z',
}

function makeUser(role: User['role']): User {
  return {
    id: 1,
    email: 'user@test.com',
    firstName: 'Jane',
    lastName: 'Owner',
    role,
    companyId: 1,
    isActive: true,
    isEmailVerified: true,
  }
}

function makeAuthContext(role: User['role']): AuthContextType {
  const user = makeUser(role)
  return {
    user,
    token: 'fake-token',
    login: vi.fn(),
    register: vi.fn(),
    logout: vi.fn(),
    forgotPassword: vi.fn(),
    resetPassword: vi.fn(),
    markEmailVerified: vi.fn(),
    isAuthenticated: true,
    isLoading: false,
  }
}

function renderPage(role: User['role'] = 'CompanyOwner') {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  mockUseAuth.mockReturnValue(makeAuthContext(role))

  const view = render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[`/projects/${PROJECT_ID}`]}>
        <Routes>
          <Route path="/projects/:id" element={<ProjectDetailPage />} />
          <Route path="/projects" element={<div>Projects List</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  )
  return { ...view, qc }
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('ProjectDetailPage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockApiService.getProject.mockResolvedValue(sampleProject)
    mockApiService.getProjectDocuments.mockResolvedValue([])
  })

  afterEach(() => {
    onlineManager.setOnline(true)
    vi.unstubAllGlobals()
  })

  // ── Helper to wait for project heading ───────────────────────────────────
  // Both the breadcrumb <span> and the <h1> contain "Test Project", so we use
  // the heading role to uniquely identify the h1.
  const waitForHeading = () => screen.findByRole('heading', { name: 'Test Project' })

  // ── Loading & rendering ──────────────────────────────────────────────────

  it('shows loading skeleton while project is fetching', () => {
    // Make the promise never resolve to keep loading state
    mockApiService.getProject.mockReturnValue(new Promise(() => {}))
    renderPage()
    // Skeleton divs have animate-pulse class — check at least one is present
    const skeleton = document.querySelector('.animate-pulse')
    expect(skeleton).toBeInTheDocument()
  })

  it('renders project name after loading', async () => {
    renderPage()
    await waitForHeading()
  })

  it('shows "Project not found" when API returns null', async () => {
    mockApiService.getProject.mockResolvedValue(null)
    renderPage()
    await screen.findByText(/Project not found/i)
  })

  // ── Documents list ───────────────────────────────────────────────────────

  it('shows empty state when there are no documents', async () => {
    mockApiService.getProjectDocuments.mockResolvedValue([])
    renderPage()
    await waitForHeading()
    await screen.findByText(/No documents yet/i)
  })

  it('renders document rows when documents exist', async () => {
    mockApiService.getProjectDocuments.mockResolvedValue([sampleDocument])
    renderPage()
    await screen.findByText('brief.pdf')
    // documentType is rendered inside a paragraph with other text, use regex
    expect(screen.getByText(/Brief/)).toBeInTheDocument()
    expect(screen.getByText(/Jane Owner/)).toBeInTheDocument()
  })

  // ── Upload button visibility ──────────────────────────────────────────────

  it('shows Upload button for CompanyOwner', async () => {
    renderPage('CompanyOwner')
    await waitForHeading()
    expect(screen.getByRole('button', { name: 'Upload Document' })).toBeInTheDocument()
  })

  it('shows Upload button for Admin', async () => {
    renderPage('Admin')
    await waitForHeading()
    expect(screen.getByRole('button', { name: 'Upload Document' })).toBeInTheDocument()
  })

  it('shows Upload button for User role', async () => {
    renderPage('User')
    await waitForHeading()
    expect(screen.getByRole('button', { name: 'Upload Document' })).toBeInTheDocument()
  })

  it('hides Upload button for Viewer role', async () => {
    renderPage('Viewer')
    await waitForHeading()
    expect(screen.queryByRole('button', { name: 'Upload Document' })).not.toBeInTheDocument()
  })

  // ── Upload modal ─────────────────────────────────────────────────────────

  it('opens upload modal when Upload button is clicked', async () => {
    renderPage()
    await waitForHeading()

    await userEvent.click(screen.getByRole('button', { name: 'Upload Document' }))

    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(screen.getByLabelText(/document type/i)).toBeInTheDocument()
  })

  it('closes upload modal when Cancel button is clicked', async () => {
    renderPage()
    await waitForHeading()
    await userEvent.click(screen.getByRole('button', { name: 'Upload Document' }))

    // Cancel button is inside the upload dialog footer
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })
  })

  // ── File size validation ──────────────────────────────────────────────────

  it('shows error when selected file exceeds 500 MB', async () => {
    renderPage()
    await waitForHeading()
    await userEvent.click(screen.getByRole('button', { name: 'Upload Document' }))

    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement
    const bigFile = new File(['x'], 'huge.pdf', { type: 'application/pdf' })
    Object.defineProperty(bigFile, 'size', { value: 501 * 1024 * 1024 })

    await userEvent.upload(fileInput, bigFile)

    // The error p has role="alert" with specific message text
    await screen.findByText('File must be 500 MB or smaller.')
  })

  // ── Successful upload flow ────────────────────────────────────────────────

  it('calls generateUploadUrl, XHR PUT, confirmUpload on successful upload', async () => {
    const uploadUrlResponse: UploadUrlResponse = {
      documentId: 99,
      uploadUrl: 'https://fake.blob/upload?sas=token',
      blobName: '42/uuid_brief.pdf',
      expiresAt: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
    }
    mockApiService.generateUploadUrl.mockResolvedValue(uploadUrlResponse)
    mockApiService.confirmUpload.mockResolvedValue(sampleDocument)

    // Mock XMLHttpRequest for the blob PUT (status 201 → onload resolves)
    interface MockXhrInstance {
      status: number
      upload: { onprogress: null }
      onload: (() => void) | null
      onerror: (() => void) | null
      open: ReturnType<typeof vi.fn>
      setRequestHeader: ReturnType<typeof vi.fn>
      send: ReturnType<typeof vi.fn>
    }
    const xhrInstance: MockXhrInstance = {
      status: 201,
      upload: { onprogress: null },
      onload: null,
      onerror: null,
      open: vi.fn(),
      setRequestHeader: vi.fn(),
      send: vi.fn(),
    }
    xhrInstance.send = vi.fn().mockImplementation(() => {
      setTimeout(() => { if (xhrInstance.onload) xhrInstance.onload() }, 0)
    })
    const capturedXhr = xhrInstance
    const MockXHR = vi.fn().mockImplementation(() => xhrInstance)
    vi.stubGlobal('XMLHttpRequest', MockXHR)

    renderPage()
    await waitForHeading()
    await userEvent.click(screen.getByRole('button', { name: 'Upload Document' }))

    // Select document type (the select has id="upload-doc-type", label text "Document Type")
    const typeSelect = screen.getByLabelText(/document type/i)
    await userEvent.selectOptions(typeSelect, '2') // Brief

    // Upload a valid file
    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement
    const file = new File(['pdf content'], 'brief.pdf', { type: 'application/pdf' })
    await userEvent.upload(fileInput, file)

    // Submit — button text is "Upload" (not "Upload Document")
    await userEvent.click(screen.getByRole('button', { name: 'Upload' }))

    await waitFor(() => {
      expect(mockApiService.generateUploadUrl).toHaveBeenCalledWith(
        expect.objectContaining({ projectId: PROJECT_ID, fileName: 'brief.pdf' })
      )
    })

    await waitFor(() => {
      expect(capturedXhr.open).toHaveBeenCalledWith('PUT', uploadUrlResponse.uploadUrl)
    })

    await waitFor(() => {
      expect(mockApiService.confirmUpload).toHaveBeenCalledWith(99)
    })

    await waitFor(() => {
      expect(mockShowToast).toHaveBeenCalledWith('Document uploaded successfully', 'success')
    })
  })

  it.each([
    ['the reason when the server refuses it',
      Object.assign(new Error('400'), { isAxiosError: true, response: { status: 400, data: { message: 'Company storage quota exceeded' } } }),
      'Company storage quota exceeded'],
    ['a general message otherwise', new Error('Server error'), 'Upload failed. Please try again.'],
  ])('when an upload fails, shows %s', async (_, error, message) => {
    mockApiService.generateUploadUrl.mockRejectedValue(error)

    renderPage()
    await waitForHeading()
    await userEvent.click(screen.getByRole('button', { name: 'Upload Document' }))

    const typeSelect = screen.getByLabelText(/document type/i)
    await userEvent.selectOptions(typeSelect, '2')

    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement
    const file = new File(['pdf'], 'brief.pdf', { type: 'application/pdf' })
    await userEvent.upload(fileInput, file)

    await userEvent.click(screen.getByRole('button', { name: 'Upload' }))

    await waitFor(() => {
      expect(mockShowToast).toHaveBeenCalledWith(message, 'error')
    })
  })

  it('shows error toast when blob PUT fails', async () => {
    const uploadUrlResponse: UploadUrlResponse = {
      documentId: 99,
      uploadUrl: 'https://fake.blob/upload?sas=token',
      blobName: '42/uuid_brief.pdf',
      expiresAt: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
    }
    mockApiService.generateUploadUrl.mockResolvedValue(uploadUrlResponse)

    // Mock XMLHttpRequest that returns 403 → onload rejects
    interface MockXhrInstance403 {
      status: number
      upload: { onprogress: null }
      onload: (() => void) | null
      onerror: (() => void) | null
      open: ReturnType<typeof vi.fn>
      setRequestHeader: ReturnType<typeof vi.fn>
      send: ReturnType<typeof vi.fn>
    }
    const xhrInstance403: MockXhrInstance403 = {
      status: 403,
      upload: { onprogress: null },
      onload: null,
      onerror: null,
      open: vi.fn(),
      setRequestHeader: vi.fn(),
      send: vi.fn(),
    }
    xhrInstance403.send = vi.fn().mockImplementation(() => {
      setTimeout(() => { if (xhrInstance403.onload) xhrInstance403.onload() }, 0)
    })
    const MockXHR = vi.fn().mockImplementation(() => xhrInstance403)
    vi.stubGlobal('XMLHttpRequest', MockXHR)

    renderPage()
    await waitForHeading()
    await userEvent.click(screen.getByRole('button', { name: 'Upload Document' }))

    const typeSelect = screen.getByLabelText(/document type/i)
    await userEvent.selectOptions(typeSelect, '3')

    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement
    const file = new File(['content'], 'motion.pdf', { type: 'application/pdf' })
    await userEvent.upload(fileInput, file)

    await userEvent.click(screen.getByRole('button', { name: 'Upload' }))

    await waitFor(() => {
      expect(mockShowToast).toHaveBeenCalledWith('Upload failed. Please try again.', 'error')
    })
  })

  // ── Download ──────────────────────────────────────────────────────────────

  it('calls getDownloadUrl when download button clicked', async () => {
    mockApiService.getProjectDocuments.mockResolvedValue([sampleDocument])
    mockApiService.getDownloadUrl.mockResolvedValue('https://fake.blob/brief.pdf?sas=read')

    renderPage()
    await screen.findByText('brief.pdf')

    // Download button has title="Download" (icon-only button)
    const downloadBtn = screen.getByTitle('Download')
    await userEvent.click(downloadBtn)

    await waitFor(() => {
      expect(mockApiService.getDownloadUrl).toHaveBeenCalledWith(sampleDocument.id, true)
    })
  })

  it('downloads in a hidden frame and shows a toast if storage returns an error page', async () => {
    mockApiService.getProjectDocuments.mockResolvedValue([sampleDocument])
    mockApiService.getDownloadUrl.mockResolvedValue('https://fake.blob/brief.pdf?sas=read')

    renderPage()
    await userEvent.click(await screen.findByTitle('Download'))

    const frame = await screen.findByTitle('Document download')
    expect(frame).toHaveAttribute('src', 'https://fake.blob/brief.pdf?sas=read')
    expect(mockShowToast).not.toHaveBeenCalled()

    fireEvent.load(frame)
    expect(mockShowToast).toHaveBeenCalledWith('Failed to download document', 'error')
    expect(screen.queryByTitle('Document download')).not.toBeInTheDocument()
  })

  it('keeps an earlier download running when another one starts', async () => {
    mockApiService.getProjectDocuments.mockResolvedValue([sampleDocument, { ...sampleDocument, id: 2, fileName: 'other.pdf' }])
    mockApiService.getDownloadUrl.mockImplementation((id: number) => Promise.resolve(`https://fake.blob/${id}`))

    renderPage()
    await userEvent.click((await screen.findAllByTitle('Download'))[0])
    const first = await screen.findByTitle('Document download')
    const firstUrl = first.getAttribute('src')
    await userEvent.click(screen.getAllByTitle('Download')[1])

    await waitFor(() => expect(screen.getAllByTitle('Document download')).toHaveLength(2))
    expect(first).toBeInTheDocument()
    expect(first).toHaveAttribute('src', firstUrl)

    // A failure removes only its own frame.
    fireEvent.load(screen.getAllByTitle('Document download')[1])
    expect(screen.getAllByTitle('Document download')).toEqual([first])
  })

  it('shows error toast when download fails', async () => {
    mockApiService.getProjectDocuments.mockResolvedValue([sampleDocument])
    mockApiService.getDownloadUrl.mockRejectedValue(new Error('Not found'))

    renderPage()
    await screen.findByText('brief.pdf')

    const downloadBtn = screen.getByTitle('Download')
    await userEvent.click(downloadBtn)

    await waitFor(() => {
      expect(mockShowToast).toHaveBeenCalledWith('Failed to get download link', 'error')
    })
  })

  // ── View ──────────────────────────────────────────────────────────────────

  it('opens the document in a new tab', async () => {
    mockApiService.getProjectDocuments.mockResolvedValue([sampleDocument])
    mockApiService.getDownloadUrl.mockResolvedValue('https://fake.blob/brief.pdf?sas=read')
    const tab = { opener: window, location: { href: '' }, close: vi.fn() }
    const open = vi.fn().mockReturnValue(tab)
    vi.stubGlobal('open', open)

    renderPage()
    await userEvent.click(await screen.findByTitle('Open in new tab'))

    await waitFor(() => expect(tab.location.href).toBe('https://fake.blob/brief.pdf?sas=read'))
    expect(open).toHaveBeenCalledWith('', '_blank')
    expect(tab.opener).toBeNull()
    expect(screen.getByText('brief.pdf')).toBeInTheDocument()
  })

  it('closes the new tab and shows an error when the link cannot be fetched', async () => {
    mockApiService.getProjectDocuments.mockResolvedValue([sampleDocument])
    mockApiService.getDownloadUrl.mockRejectedValue(new Error('Not found'))
    const tab = { opener: window, location: { href: '' }, close: vi.fn() }
    vi.stubGlobal('open', vi.fn().mockReturnValue(tab))

    renderPage()
    await userEvent.click(await screen.findByTitle('Open in new tab'))

    await waitFor(() => expect(mockShowToast).toHaveBeenCalledWith('Failed to get preview link', 'error'))
    expect(tab.close).toHaveBeenCalled()
  })

  it('tells the user when the browser blocks the new tab', async () => {
    mockApiService.getProjectDocuments.mockResolvedValue([sampleDocument])
    vi.stubGlobal('open', vi.fn().mockReturnValue(null))

    renderPage()
    await userEvent.click(await screen.findByTitle('Open in new tab'))

    expect(mockShowToast).toHaveBeenCalledWith(expect.stringContaining('blocked'), 'error')
    expect(mockApiService.getDownloadUrl).not.toHaveBeenCalled()
  })

  // ── Delete document ───────────────────────────────────────────────────────

  it('does not delete a document when the confirmation is cancelled', async () => {
    mockApiService.getProjectDocuments.mockResolvedValue([sampleDocument])

    renderPage()
    await userEvent.click(await screen.findByTitle('Delete'))
    await screen.findByRole('dialog')
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(mockApiService.deleteDocument).not.toHaveBeenCalled()
    expect(screen.getByText('brief.pdf')).toBeInTheDocument()
  })

  it('removes the row before the server replies, then shows a toast', async () => {
    mockApiService.getProjectDocuments.mockResolvedValueOnce([sampleDocument]).mockResolvedValue([])
    let finishDelete = () => {}
    mockApiService.deleteDocument.mockReturnValue(new Promise<void>((resolve) => { finishDelete = resolve }))

    renderPage()
    await userEvent.click(await screen.findByTitle('Delete'))
    await userEvent.click(await screen.findByRole('button', { name: 'Delete Document' }))

    await waitFor(() => expect(screen.queryByText('brief.pdf')).not.toBeInTheDocument())
    expect(mockApiService.deleteDocument).toHaveBeenCalledWith(sampleDocument.id)
    expect(mockShowToast).not.toHaveBeenCalled()

    finishDelete()
    await waitFor(() => expect(mockShowToast).toHaveBeenCalledWith('"brief.pdf" deleted', 'success'))
  })

  it('keeps the row hidden when the list reloads during a delete', async () => {
    mockApiService.getProjectDocuments.mockResolvedValue([sampleDocument, { ...sampleDocument, id: 2, fileName: 'other.pdf' }])
    mockApiService.deleteDocument.mockReturnValue(new Promise(() => {}))

    const { qc } = renderPage()
    await screen.findByText('brief.pdf')
    await userEvent.click(screen.getAllByTitle('Delete')[0])
    await userEvent.click(await screen.findByRole('button', { name: 'Delete Document' }))
    await waitFor(() => expect(screen.queryByText('brief.pdf')).not.toBeInTheDocument())

    // Same reload that a finished upload triggers; the server still lists the document.
    mockApiService.getProjectDocuments.mockResolvedValue([sampleDocument, { ...sampleDocument, id: 3, fileName: 'uploaded.pdf' }])
    await act(() => qc.invalidateQueries({ queryKey: ['documents', PROJECT_ID] }))

    await screen.findByText('uploaded.pdf')
    expect(screen.queryByText('brief.pdf')).not.toBeInTheDocument()
  })

  it('fails at once instead of waiting when offline', async () => {
    mockApiService.getProjectDocuments.mockResolvedValue([sampleDocument])
    mockApiService.deleteDocument.mockRejectedValue(new Error('Network Error'))

    renderPage()
    await userEvent.click(await screen.findByTitle('Delete'))
    onlineManager.setOnline(false)
    await userEvent.click(await screen.findByRole('button', { name: 'Delete Document' }))

    await waitFor(() => expect(mockShowToast).toHaveBeenCalledWith('Failed to delete "brief.pdf"', 'error'))
    expect(await screen.findByText('brief.pdf')).toBeInTheDocument()
  })

  it('refreshes the storage bar and project details after a delete', async () => {
    mockApiService.getProjectDocuments.mockResolvedValue([sampleDocument])
    mockApiService.deleteDocument.mockResolvedValue(undefined)

    const { qc } = renderPage()
    qc.setQueryData(COMPANY_QUERY_KEY, { storageUsedBytes: 2048 })
    await userEvent.click(await screen.findByTitle('Delete'))
    await userEvent.click(await screen.findByRole('button', { name: 'Delete Document' }))

    await waitFor(() => expect(qc.getQueryState(COMPANY_QUERY_KEY)?.isInvalidated).toBe(true))
    await waitFor(() => expect(mockApiService.getProject).toHaveBeenCalledTimes(2))
  })

  it('puts the row back and shows an error when delete fails', async () => {
    // The refetch never answers, so the row must come back without it.
    mockApiService.getProjectDocuments
      .mockResolvedValueOnce([sampleDocument])
      .mockReturnValue(new Promise(() => {}))
    mockApiService.deleteDocument.mockRejectedValue(new Error('Server error'))

    renderPage()
    await userEvent.click(await screen.findByTitle('Delete'))
    await userEvent.click(await screen.findByRole('button', { name: 'Delete Document' }))

    await waitFor(() => expect(mockShowToast).toHaveBeenCalledWith('Failed to delete "brief.pdf"', 'error'))
    expect(await screen.findByText('brief.pdf')).toBeInTheDocument()
  })

  it('hides the document delete button for roles the API refuses', async () => {
    mockApiService.getProjectDocuments.mockResolvedValue([sampleDocument])
    renderPage('User')
    await screen.findByText('brief.pdf')
    expect(screen.queryByTitle('Delete')).not.toBeInTheDocument()
  })
})
