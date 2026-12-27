import axios, { isAxiosError, type AxiosInstance, type AxiosError } from 'axios';
import type { ApiResponse, LoginRequest, RegisterRequest, TokenResponse, User } from '../types/auth';
import type { Project, CreateProjectRequest, UpdateProjectRequest, Document, UploadDocumentRequest, UploadUrlResponse, TeamMember, CreateTeamMemberRequest, AuditLogsResponse, CompanyOverview, CompanyDetail, CompanyDocument, CompanyInfo } from '../types';
import { config } from '../config';

/**
 * localStorage marker that this browser has a session. Holds no token or user data: the refresh
 * token is in an HttpOnly cookie. Changing it tells other tabs to re-read the session.
 */
export const SESSION_KEY = 'session';

class ApiService {
  private api: AxiosInstance;
  // Memory only, so scripts can't read it from storage. Lost on reload; refreshSession() gets a new one.
  private accessToken: string | null = null;
  private refreshing: Promise<TokenResponse> | null = null;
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

        const isAuthEndpoint = ['/auth/login', '/auth/register', '/auth/refresh'].some((path) => originalRequest?.url?.includes(path));

        if (error.response?.status === 401 && !originalRequest._retry && !isAuthEndpoint) {
          originalRequest._retry = true;
          try {
            await this.refreshSession();
          } catch (refreshError) {
            // Only a 401 means the session is over; a network error or 5xx may pass.
            if (isAxiosError(refreshError) && refreshError.response?.status === 401) this.endSession();
            return Promise.reject(error);
          }
          return this.api(originalRequest);
        }

        return Promise.reject(error);
      }
    );
  }

  /**
   * Leaves for the login page once the session is over. A full page load, so data cached
   * for this user is gone before someone else signs in.
   */
  endSession() {
    this.clearSession();
    window.location.href = '/login';
  }

  /** Forgets the session in this browser. Does not end it on the server; see logout(). */
  clearSession() {
    this.accessToken = null;
    localStorage.removeItem(SESSION_KEY);
  }

  /** Gets a new access token using the refresh cookie. Concurrent callers share one request. */
  refreshSession(): Promise<TokenResponse> {
    this.refreshing ??= this._requestSession().finally(() => {
      this.refreshing = null;
    });
    return this.refreshing;
  }

  private async _requestSession(): Promise<TokenResponse> {
    const marker = localStorage.getItem(SESSION_KEY);
    const { data } = await this.api.post<ApiResponse<TokenResponse>>('/auth/refresh');
    if (!data.data) throw new Error(data.message || 'Session refresh failed');

    const markerNow = localStorage.getItem(SESSION_KEY);
    // Another tab signed out meanwhile; the server has revoked the cookie this response set.
    if (markerNow === null) throw new Error('Signed out');
    // Another tab signed in or verified an email meanwhile, so this answer may be out of date.
    if (markerNow !== marker) return this._requestSession();

    this.accessToken = data.data.token;
    this.onSessionRefreshed?.(data.data);
    return data.data;
  }

  // ─── Auth ──────────────────────────────────────────────────────────────────

  async login(credentials: LoginRequest): Promise<ApiResponse<TokenResponse>> {
    const response = await this.api.post<ApiResponse<TokenResponse>>('/auth/login', credentials);
    this._startSession(response.data);
    return response.data;
  }

  async register(data: RegisterRequest): Promise<ApiResponse<TokenResponse>> {
    const response = await this.api.post<ApiResponse<TokenResponse>>('/auth/register', data);
    this._startSession(response.data);
    return response.data;
  }

  private _startSession(response: ApiResponse<TokenResponse>) {
    if (!response.success || !response.data) return;
    this.accessToken = response.data.token;
    localStorage.setItem(SESSION_KEY, String(Date.now()));
  }

  async logout(): Promise<void> {
    await this.api.post('/auth/logout');
    this.endSession();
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
