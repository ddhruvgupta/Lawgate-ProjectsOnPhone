export interface User {
  id: number;
  email: string;
  firstName: string;
  lastName: string;
  role: UserRole;
  companyId: number;
  phoneNumber?: string;
  isActive: boolean;
  isEmailVerified: boolean;
}

/** Must match backend LegalDocSystem.Domain.Enums.UserRole */
export type UserRole = 'CompanyOwner' | 'Admin' | 'User' | 'Viewer' | 'PlatformAdmin' | 'PlatformSuperAdmin';

export interface LoginRequest {
  email: string;
  password: string;
}

export interface RegisterRequest {
  companyName: string;
  companyEmail: string;
  email: string;
  password: string;
  firstName: string;
  lastName: string;
  phone?: string;
}

export interface TokenResponse {
  token: string;
  expiresAt: string;
  user: User;
}

export interface ApiResponse<T> {
  success: boolean;
  message: string;
  data?: T;
  errors?: string[];
}

export interface AuthContextType {
  user: User | null;
  token: string | null;
  login: (email: string, password: string) => Promise<void>;
  register: (data: RegisterRequest) => Promise<void>;
  /** Loads the login page. Rejects if the server couldn't end the session; the user is then still signed in. */
  logout: () => Promise<void>;
  forgotPassword: (email: string) => Promise<void>;
  resetPassword: (token: string, newPassword: string, confirmPassword: string) => Promise<void>;
  /** Marks the signed-in user verified, but only if they are the user with this id. */
  markEmailVerified: (userId: number) => void;
  isAuthenticated: boolean;
  isLoading: boolean;
}
