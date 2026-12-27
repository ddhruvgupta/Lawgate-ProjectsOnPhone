# Frontend Documentation

## Overview
React 19 application with Vite, Tailwind CSS 4, TypeScript, and modern development tools.

## Pages (Routing)

| Route | Component | Auth | Roles |
|-------|-----------|------|-------|
| `/login` | `LoginPage` | Public | — |
| `/register` | `RegisterPage` | Public | — |
| `/forgot-password` | `ForgotPasswordPage` | Public | — |
| `/reset-password` | `ResetPasswordPage` | Public | — |
| `/verify-email` | `VerifyEmailPage` | Public | — |
| `/resend-verification` | `ResendVerificationPage` | Public (signed in or not) | — |
| `/dashboard` | `DashboardPage` | Required | All |
| `/projects` | `ProjectsPage` | Required | All |
| `/projects/:id` | `ProjectDetailPage` | Required | All |
| `/documents` | `DocumentsPage` ("coming soon" placeholder) | Required | All |
| `/team` | `TeamPage` | Required | Owner, Admin |
| `/activity` | `ActivityPage` | Required | Owner, Admin |
| `/admin` | `PlatformAdminPage` | Required | PlatformAdmin |
| `/admin/companies/:id` | `PlatformCompanyDetailPage` | Required | PlatformAdmin |
| `*` | `NotFoundPage` | Public | — |

## Components

| Component | Description |
|-----------|-------------|
| `Layout` | Main app shell with sidebar navigation and dark mode toggle |
| `ProtectedRoute` | Redirects unauthenticated users to `/login` |
| `GuestRoute` | Redirects signed-in users from login, register and forgot-password to `/dashboard` |
| `StorageBar` | Storage used vs. quota, subscription tier and trial days left |
| `RoleGuard` | Renders children only for allowed roles (`allowedRoles` prop) |
| `ErrorBoundary` | React error boundary wrapping all protected routes; shows retry/refresh UI |
| `LoadingSkeleton` / `CardSkeleton` | Animated placeholder components for loading states |
| `ProjectStatusBadge` | Colour-coded badge for ProjectStatus enum |
| `ToastContainer` | Renders active toast notifications (`aria-live="polite"`) |

## Contexts

| Context | Provider | Purpose |
|---------|----------|---------|
| `AuthContext` | `AuthProvider` | Auth state — user, login(), logout(), forgotPassword(), resetPassword(), markEmailVerified(userId), token refresh |
| `ToastContext` | `ToastProvider` | Toast notification queue — show/dismiss |

## Project Structure
```
frontend/
├── src/
│   ├── components/      # Layout, ProtectedRoute, RoleGuard, ErrorBoundary, LoadingSkeleton, ProjectStatusBadge, ToastContainer
│   ├── pages/           # Page components (see routing table above)
│   ├── services/        # api.ts (Axios instance + interceptors)
│   ├── hooks/           # Custom React hooks
│   ├── contexts/        # AuthContext, ToastContext
│   ├── utils/           # Utility functions
│   ├── types/           # TypeScript type definitions
│   ├── assets/          # Images, fonts, static files
│   ├── App.tsx          # Root component + router
│   ├── main.tsx         # Application entry point
│   └── index.css        # Global styles (Tailwind)
├── public/              # Static assets
├── package.json         # Dependencies
├── vite.config.ts       # Vite configuration
├── tailwind.config.js   # Tailwind configuration
└── tsconfig.json        # TypeScript configuration
```

## Getting Started

### Prerequisites
- Node.js 24+ and npm
- Backend API running

### Installation
```powershell
# Install dependencies
npm install

# Start development server
npm run dev
```

### Development
```powershell
# Development server with hot reload
npm run dev

# Build for production
npm run build

# Preview production build
npm run preview

# Run linter
npm run lint

# Run tests
npm test
```

## Technology Stack

### Core
- **React 19.2.0** - UI library with concurrent features
- **TypeScript 5.9.3** - Type safety and better DX
- **Vite 7.2.4** - Lightning-fast build tool and dev server

### Styling
- **Tailwind CSS 4.1.18** - Utility-first CSS framework
- **PostCSS** - CSS transformations
- **Autoprefixer** - Automatic vendor prefixes

### Routing
- **React Router v7 (7.12.0)** - Client-side routing
- Lazy loading for code splitting
- Protected routes for authentication
- Role-based route guards via `RoleGuard` component

### State Management
- **React Context** - Global state (AuthContext, ToastContext)
- **React Query 5.95.2** - Server state management and caching
- Local state with useState/useReducer

### HTTP Client
- **Axios** - Promise-based HTTP client
- Interceptors for auth tokens
- Automatic error handling

### Form Handling
- **React Hook Form 7.72.0** - Performant form library
- **Zod** - TypeScript-first schema validation
- Minimal re-renders

### UI Components
- Custom components with Tailwind
- Headless UI for accessible components
- Heroicons for icon library

## Configuration

### Environment Variables
Create `.env.local`:
```env
VITE_API_URL=http://localhost:5059/api
VITE_APP_NAME=Lawgate
```

> In the current setup, the frontend uses `http://localhost:5059/api` for API requests, including when running with Docker Compose, because the browser connects through the host-mapped API port. Do not switch this to an internal Docker service name unless you are explicitly building the client with a browser-reachable hostname.

### API Configuration
File: `src/services/api.ts`
```typescript
const API_URL = import.meta.env.VITE_API_URL;
```

### Tailwind Configuration
File: `tailwind.config.js`
```javascript
module.exports = {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        primary: { /* custom colors */ },
      },
    },
  },
  plugins: [],
}
```

## Project Setup Commands

### Create React + Vite + TypeScript Project
```powershell
npm create vite@latest frontend -- --template react-ts
cd frontend
npm install
```

### Install Tailwind CSS
```powershell
npm install -D tailwindcss postcss autoprefixer
npx tailwindcss init -p
```

### Install Dependencies
```powershell
# Routing
npm install react-router-dom

# HTTP Client
npm install axios

# Form Handling
npm install react-hook-form @hookform/resolvers zod

# UI Components
npm install @headlessui/react @heroicons/react

# State Management
npm install @tanstack/react-query

# Utilities
npm install clsx
```

## Component Structure

### Example Component
```typescript
// src/components/Button/Button.tsx
import { ButtonHTMLAttributes } from 'react';
import clsx from 'clsx';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary';
  size?: 'sm' | 'md' | 'lg';
}

export function Button({ 
  variant = 'primary', 
  size = 'md',
  className,
  children,
  ...props 
}: ButtonProps) {
  return (
    <button
      className={clsx(
        'rounded font-medium transition',
        {
          'bg-blue-600 text-white hover:bg-blue-700': variant === 'primary',
          'bg-gray-200 text-gray-900 hover:bg-gray-300': variant === 'secondary',
          'px-3 py-1.5 text-sm': size === 'sm',
          'px-4 py-2': size === 'md',
          'px-6 py-3 text-lg': size === 'lg',
        },
        className
      )}
      {...props}
    >
      {children}
    </button>
  );
}
```

## API Integration

### API Service Layer
```typescript
// src/services/api.ts
import axios from 'axios';

const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL,
  headers: {
    'Content-Type': 'application/json',
  },
  withCredentials: true, // send and store the HttpOnly refresh cookie
});

// Memory only — never put tokens in localStorage or sessionStorage
let accessToken: string | null = null;

// Request interceptor - Add auth token
api.interceptors.request.use((config) => {
  if (accessToken) {
    config.headers.Authorization = `Bearer ${accessToken}`;
  }
  return config;
});

// Response interceptor - Handle errors
api.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error.response?.status === 401) {
      // The real code first tries POST /auth/refresh and retries the request
      window.location.href = '/login';
    }
    return Promise.reject(error);
  }
);

export default api;
```

### API Calls
```typescript
// src/services/auth.service.ts
import api from './api';

export const authService = {
  login: async (email: string, password: string) => {
    const response = await api.post('/auth/login', { email, password });
    return response.data;
  },
  
  register: async (data: RegisterData) => {
    const response = await api.post('/auth/register', data);
    return response.data;
  },
  
  // Ends the session on the server and clears the cookie
  logout: () => api.post('/auth/logout'),
};
```

## Authentication Flow

- The access token (15 min) lives in memory in `apiService`. The refresh token is in an `HttpOnly` cookie that scripts can't read.
- On page load, `AuthContext` calls `/auth/refresh` to restore the session, but only if the `session` marker is in `localStorage`. The marker holds the sign-in time and the time of the last user update, no token or user data.
- Sign-in, sign-out and email verification change the marker, which tells other tabs to follow.
- If the session ends or another user signs in, a tab that had someone signed in does a full page load, which drops their cached data. A page brought back by the Back button reloads too. A 401 on refresh affects only that tab and leaves the marker.
- Login, register, refresh and logout run one at a time across tabs (Web Locks), so a late answer can't replace a newer refresh cookie.

The snippets here are simplified; see `src/services/api.ts` and `src/contexts/AuthContext.tsx`.

### Auth Context
```typescript
// src/contexts/AuthContext.tsx
import { createContext, useContext, useState, useEffect } from 'react';
import { authService } from '../services/auth.service';

interface AuthContextType {
  user: User | null;
  login: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  isAuthenticated: boolean;
}

const AuthContext = createContext<AuthContextType>(null!);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);

  const login = async (email: string, password: string) => {
    const data = await authService.login(email, password);
    setUser(data.user);
  };

  const logout = async () => {
    await authService.logout();
    setUser(null);
  };

  return (
    <AuthContext.Provider value={{ user, login, logout, isAuthenticated: !!user }}>
      {children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);
```

### Protected Routes
```typescript
// src/components/ProtectedRoute.tsx
import { Navigate } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';

export function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { isAuthenticated } = useAuth();
  
  if (!isAuthenticated) {
    return <Navigate to="/login" replace />;
  }
  
  return <>{children}</>;
}
```

## Routing Setup

```typescript
// src/App.tsx
import { BrowserRouter, Routes, Route } from 'react-router-dom';
import { AuthProvider } from './contexts/AuthContext';
import { ProtectedRoute } from './components/ProtectedRoute';
import { HomePage } from './pages/HomePage';
import { LoginPage } from './pages/LoginPage';
import { DashboardPage } from './pages/DashboardPage';

function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/login" element={<LoginPage />} />
          <Route
            path="/dashboard"
            element={
              <ProtectedRoute>
                <DashboardPage />
              </ProtectedRoute>
            }
          />
        </Routes>
      </AuthProvider>
    </BrowserRouter>
  );
}

export default App;
```

## Styling with Tailwind

### Setup
```css
/* src/index.css */
@tailwind base;
@tailwind components;
@tailwind utilities;

/* Custom styles */
@layer components {
  .btn-primary {
    @apply px-4 py-2 bg-blue-600 text-white rounded hover:bg-blue-700 transition;
  }
}
```

### Usage
```typescript
<div className="container mx-auto px-4">
  <h1 className="text-3xl font-bold text-gray-900">
    Welcome
  </h1>
  <button className="btn-primary">
    Click Me
  </button>
</div>
```

## Build & Deployment

### Build for Production
```powershell
npm run build
```
Output: `dist/` folder

### Deploy to Azure Static Web Apps
```powershell
# Install Azure CLI
# az login

# Deploy
az staticwebapp create \
  --name lawgate-frontend \
  --resource-group lawgate-rg \
  --source ./dist \
  --location westus2 \
  --branch main
```

### Deploy to Azure Blob Storage (Static Website)
```powershell
# Build
npm run build

# Upload
az storage blob upload-batch \
  --account-name lawgatestorage \
  --destination '$web' \
  --source ./dist
```

## Performance Optimization

### Code Splitting
```typescript
// Lazy load routes
const DashboardPage = lazy(() => import('./pages/DashboardPage'));

<Suspense fallback={<Loading />}>
  <DashboardPage />
</Suspense>
```

### Image Optimization
```typescript
// Use WebP format with fallback
<picture>
  <source srcSet="image.webp" type="image/webp" />
  <img src="image.jpg" alt="Description" />
</picture>
```

### Bundle Size Analysis
```powershell
npm run build
npx vite-bundle-visualizer
```

## Testing

### Unit Tests (Vitest)
```powershell
npm install -D vitest @testing-library/react @testing-library/jest-dom
npm test
```

### E2E Tests (Playwright)
```powershell
npm install -D @playwright/test
npx playwright test
```

## Accessibility

### Best Practices
- Use semantic HTML
- Add ARIA labels
- Ensure keyboard navigation
- Test with screen readers
- Maintain color contrast ratios

### Example
```typescript
<button
  aria-label="Close dialog"
  onClick={handleClose}
  className="..."
>
  <XMarkIcon className="h-5 w-5" aria-hidden="true" />
</button>
```

## Troubleshooting

### "Module not found" Error
```powershell
# Clear cache and reinstall
Remove-Item -Recurse -Force node_modules
Remove-Item package-lock.json
npm install
```

### "Vite HMR not working"
- Check Vite server is running
- Disable browser extensions
- Check firewall settings

### "Build fails"
```powershell
# Check TypeScript errors
npm run type-check

# Update dependencies
npm update
```

## Dark Mode

Implemented via Tailwind's `darkMode: 'class'` strategy:

- **`useDarkMode` hook** (`src/hooks/useDarkMode.ts`) — reads/writes `'dark'` class on `<html>`, persists to `localStorage`, respects `prefers-color-scheme` OS preference on first visit
- **Toggle button** in the `Layout` sidebar — switches between light and dark
- All pages use Tailwind `dark:` variants for background, text, and border colours

## VS Code Extensions (Recommended)
- ESLint
- Prettier
- Tailwind CSS IntelliSense
- TypeScript Vue Plugin (Volar)
- Path Intellisense

## Documentation Updates
When adding features:
1. Update this file (`docs/frontend.md`)
2. Update `docs/ai-context/frontend.md` for AI context
3. Add inline code comments
