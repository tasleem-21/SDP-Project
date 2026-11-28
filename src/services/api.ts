import axios from 'axios';

// In-memory JWT token store (never stored in localStorage/sessionStorage for security)
let memoryAccessToken: string | null = null;
let onUnauthorizedCallback: (() => void) | null = null;

export function setAccessToken(token: string | null) {
  memoryAccessToken = token;
}

export function getAccessToken(): string | null {
  return memoryAccessToken;
}

export function registerUnauthorizedHandler(handler: () => void) {
  onUnauthorizedCallback = handler;
}

export const api = axios.create({
  baseURL: '/api',
  headers: {
    'Content-Type': 'application/json',
  },
  timeout: 20_000,
});

// Automatically attach Bearer JWT token to every outgoing API Gateway request
api.interceptors.request.use((config) => {
  if (memoryAccessToken) {
    config.headers = config.headers || {};
    config.headers.Authorization = `Bearer ${memoryAccessToken}`;
  }
  return config;
});

// Handle expired or invalid JWT responses consistently
api.interceptors.response.use(
  (response) => response,
  (error) => {
    const status = error?.response?.status;
    const url: string = error?.config?.url || '';
    const isAuthEndpoint =
      url.includes('/auth/login') ||
      url.includes('/auth/register') ||
      url.includes('/auth/firebase-login') ||
      url.includes('/auth/bootstrap-admin');

    if (status === 401 && !isAuthEndpoint && memoryAccessToken && onUnauthorizedCallback) {
      memoryAccessToken = null;
      onUnauthorizedCallback();
    }
    return Promise.reject(error);
  },
);

export function extractApiError(err: unknown, fallback = 'An unexpected error occurred.'): string {
  if (axios.isAxiosError(err)) {
    const msg = err.response?.data?.message || err.response?.data?.error;
    if (typeof msg === 'string' && msg.trim()) {
      return msg;
    }
    if (err.message) return err.message;
  }
  if (err instanceof Error && err.message) return err.message;
  return fallback;
}
