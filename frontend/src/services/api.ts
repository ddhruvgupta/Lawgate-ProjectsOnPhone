import axios, { isAxiosError, type AxiosInstance, type AxiosError } from 'axios';
import type { ApiResponse, LoginRequest, RegisterRequest, TokenResponse, User } from '../types/auth';
import type { Project, CreateProjectRequest, UpdateProjectRequest, Document, UploadDocumentRequest, UploadUrlResponse, TeamMember, CreateTeamMemberRequest, AuditLogsResponse, CompanyOverview, CompanyDetail, CompanyDocument, CompanyInfo } from '../types';
import { config } from '../config';

/**
 * localStorage marker that this browser has a session. Holds no token or user data: the refresh
 * token is in an HttpOnly cookie. Changing it tells other tabs to re-read the session.
 * Format: sign-in time, then "." and a time if the user was updated since.
 */
export const SESSION_KEY = 'session';

const storedSignInTime = () => localStorage.getItem(SESSION_KEY)?.split('.')[0];

/**
 * Runs requests that set or clear the refresh cookie one at a time across tabs, so a late answer
 * can't replace the cookie of a newer session. Browsers without Web Locks run them unordered.
 */
async function withAuthLock<T>(request: () => Promise<T>): Promise<T> {
  return 'locks' in navigator ? navigator.locks.request('auth', request) : request();
}

class ApiService {
  private api: AxiosInstance;
  // Memory only, so scripts can't read it from storage. Lost on reload; refreshSession() gets a new one.
  private accessToken: string | null = null;
  private refreshing: Promise<TokenResponse> | null = null;
  // Whose data this page may have cached. Only a page load may change it to someone else.
  private userId: number | null = null;
  // Which sign-in this page uses. The stored one may already be another tab's newer sign-in.
  private signInTime: string | undefined;
  /** Called after every refresh, as the cookie may now belong to a different or updated user. */
  onSessionRefreshed: ((session: TokenResponse) => void) | null = null;

  constructor() {
    // Left behind by versions that kept these in localStorage.
    ['token', 'refreshToken', 'user'].forEach((key) => localStorage.removeItem(key));

    this.api = axios.create({
      baseURL: config.apiUrl,
      // The API requires X-Requested-With where it reads the refresh cookie, against forged requests.
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
      withCredentials: true, // send and store the refresh cookie
      timeout: 15000, // 15 s — surfaces network errors promptly instead of hanging indefinitely
    });

    this.api.interceptors.request.use(
      (config) => {
        if (this.accessToken) config.headers.Authorization = `Bearer ${this.accessToken}`;
        return config;
      },
      (error) => Promise.reject(error)
    );

    this.api.interceptors.response.use(
      (response) => response,
      async (error: AxiosError<ApiResponse<never>>) => {
        const originalRequest = error.config as typeof error.config & { _retry?: boolean };

        const isAuthEndpoint = ['/auth/login', '/auth/register', '/auth/refresh', '/auth/logout'].some((path) => originalRequest?.url?.includes(path));

        if (error.response?.status === 401 && !originalRequest._retry && !isAuthEndpoint) {
          originalRequest._retry = true;
          try {
            await this.refreshSession();
          } catch {
            return Promise.reject(error);
          }
          return this.api(originalRequest);
        }

        return Promise.reject(error);
      }
    );
  }

  /**
   * Leaves for the login page if someone was signed in on this page. A full page load, so data
   * cached for them is gone before someone else signs in. Other tabs are not affected.
   */
  leaveSession() {
    if (this.userId !== null) this._leave('/login');
  }

  private _leave(path: string) {
    this.accessToken = null;
    document.body.hidden = true; // the Back button may show this page again, see 'pageshow' in AuthContext
    window.location.href = path;
  }

  private _setSession(session: TokenResponse) {
    if (this.userId !== null && this.userId !== session.user.id) {
      this._leave('/dashboard');
      throw new Error('Another user signed in');
    }
    this.userId = session.user.id;
    this.signInTime = storedSignInTime();
    this.accessToken = session.token;
  }

  /** Gets a new access token using the refresh cookie. Concurrent callers share one request. */
  refreshSession(): Promise<TokenResponse> {
    this.refreshing ??= withAuthLock(() => this._requestSession()).finally(() => {
      this.refreshing = null;
    });
    return this.refreshing;
  }

  private async _requestSession(): Promise<TokenResponse> {
    const marker = localStorage.getItem(SESSION_KEY);
    const { data } = await this.api.post<ApiResponse<TokenResponse>>('/auth/refresh').catch((error: unknown) => {
      // Only a 401 means the session is over; a network error or 5xx may pass. The marker stays:
      // removing it would sign out other tabs, which may still work if the browser blocks the cookie.
      if (isAxiosError(error) && error.response?.status === 401) this.leaveSession();
      throw error;
    });
    if (!data.data) throw new Error(data.message || 'Session refresh failed');

    const markerNow = localStorage.getItem(SESSION_KEY);
    // Another tab signed out meanwhile; the server has revoked the cookie this response set.
    if (markerNow === null) throw new Error('Signed out');
    // Another tab signed in or verified an email meanwhile, so this answer may be out of date.
    if (markerNow !== marker) return this._requestSession();

    this._setSession(data.data);
    this.onSessionRefreshed?.(data.data);
    return data.data;
  }

  // ─── Auth ──────────────────────────────────────────────────────────────────

  async login(credentials: LoginRequest): Promise<ApiResponse<TokenResponse>> {
    return this._startSession('/auth/login', credentials);
  }

  async register(data: RegisterRequest): Promise<ApiResponse<TokenResponse>> {
    return this._startSession('/auth/register', data);
  }

  private _startSession(url: string, body: LoginRequest | RegisterRequest): Promise<ApiResponse<TokenResponse>> {
    return withAuthLock(async () => {
      const { data } = await this.api.post<ApiResponse<TokenResponse>>(url, body);
      if (data.success && data.data) {
        localStorage.setItem(SESSION_KEY, String(Date.now()));
        this._setSession(data.data);
      }
      return data;
    });
  }

  /** Tells other tabs to re-read the user. Keeps the sign-in time, as it's the same session. */
  async notifyUserChanged(): Promise<void> {
    await withAuthLock(async () => {
      const signInTime = storedSignInTime();
      if (signInTime !== undefined) localStorage.setItem(SESSION_KEY, `${signInTime}.${Date.now()}`);
    });
  }

  async logout(): Promise<void> {
    await withAuthLock(async () => {
      // Another tab signed in since: the cookie is now that session's, so leave it alone.
      const stored = storedSignInTime();
      if (stored !== undefined && stored !== this.signInTime) return;
      await this.api.post('/auth/logout');
      localStorage.removeItem(SESSION_KEY);
    });
    this._leave('/login');
  }

  async getCurrentUser(): Promise<ApiResponse<User>> {
    const response = await this.api.get<ApiResponse<User>>('/auth/me');
    return response.data;
  }

  async forgotPassword(email: string): Promise<ApiResponse<null>> {
    const response = await this.api.post<ApiResponse<null>>('/auth/forgot-password', { email });
    return response.data;
  }

  async resetPassword(token: string, newPassword: string, confirmPassword: string): Promise<ApiResponse<null>> {
    const response = await this.api.post<ApiResponse<null>>('/auth/reset-password', {
      token,
      newPassword,
      confirmPassword,
    });
    return response.data;
  }

  // data.userId is the account the token verified, which may not be the signed-in one.
  async verifyEmail(token: string): Promise<ApiResponse<{ userId: number } | null>> {
    const response = await this.api.post<ApiResponse<{ userId: number } | null>>('/auth/verify-email', { token });
    return response.data;
  }

  async resendVerification(email: string): Promise<ApiResponse<null>> {
    const response = await this.api.post<ApiResponse<null>>('/auth/resend-verification', { email });
    return response.data;
  }

  // ─── Projects ──────────────────────────────────────────────────────────────

  async getProjects(): Promise<Project[]> {
    const response = await this.api.get<Project[]>('/projects');
    return response.data;
  }

  async getProject(id: number): Promise<Project> {
    const response = await this.api.get<Project>(`/projects/${id}`);
    return response.data;
  }

  async createProject(data: CreateProjectRequest): Promise<Project> {
    const response = await this.api.post<Project>('/projects', data);
    return response.data;
  }

  async updateProject(id: number, data: UpdateProjectRequest): Promise<Project> {
    const response = await this.api.put<Project>(`/projects/${id}`, data);
    return response.data;
  }

  async deleteProject(id: number): Promise<void> {
    await this.api.delete(`/projects/${id}`);
  }

  // ─── Documents ─────────────────────────────────────────────────────────────

  async getProjectDocuments(projectId: number): Promise<Document[]> {
    const response = await this.api.get<Document[]>(`/documents/project/${projectId}`);
    return response.data;
  }

  async getDocument(id: number): Promise<Document> {
    const response = await this.api.get<Document>(`/documents/${id}`);
    return response.data;
  }

  /** With `download`, the browser saves the file instead of displaying it. */
  async getDownloadUrl(id: number, download = false): Promise<string> {
    const response = await this.api.get<{ downloadUrl: string }>(`/documents/${id}/download-url`, { params: { download } });
    return response.data.downloadUrl;
  }

  async deleteDocument(id: number): Promise<void> {
    await this.api.delete(`/documents/${id}`);
  }

  async generateUploadUrl(dto: UploadDocumentRequest): Promise<UploadUrlResponse> {
    const response = await this.api.post<UploadUrlResponse>('/documents/upload-url', dto);
    return response.data;
  }

  async confirmUpload(documentId: number): Promise<Document> {
    const response = await this.api.post<Document>(`/documents/${documentId}/confirm`);
    return response.data;
  }

  // ─── Team / Users ──────────────────────────────────────────────────────────

  async getTeamMembers(): Promise<TeamMember[]> {
    const response = await this.api.get<TeamMember[]>('/users');
    return response.data;
  }

  async createTeamMember(data: CreateTeamMemberRequest): Promise<TeamMember> {
    const response = await this.api.post<TeamMember>('/users', data);
    return response.data;
  }

  async toggleUserStatus(id: number): Promise<TeamMember> {
    const response = await this.api.post<TeamMember>(`/users/${id}/toggle-status`);
    return response.data;
  }

  // ─── Audit Logs ────────────────────────────────────────────────────────────

  async getAuditLogs(params?: {
    entityType?: string;
    entityId?: number;
    page?: number;
    pageSize?: number;
  }): Promise<AuditLogsResponse> {
    const response = await this.api.get<AuditLogsResponse>('/audit', { params });
    return response.data;
  }
  // ─── Company ───────────────────────────────────────────────────────────────

  async getMyCompany(): Promise<CompanyInfo> {
    const response = await this.api.get<CompanyInfo>('/companies/me');
    return response.data;
  }

  // ── Platform Admin ────────────────────────────────────────────────────────

  getPlatformCompanies(): Promise<CompanyOverview[]> {
    return this.api.get('/admin/companies').then((r) => r.data);
  }

  getPlatformCompany(id: number): Promise<CompanyDetail> {
    return this.api.get(`/admin/companies/${id}`).then((r) => r.data);
  }

  getPlatformCompanyDocuments(id: number): Promise<CompanyDocument[]> {
    return this.api.get(`/admin/companies/${id}/documents`).then((r) => r.data);
  }
}

export const apiService = new ApiService();
