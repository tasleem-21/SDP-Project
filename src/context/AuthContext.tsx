import { signInWithPopup, signOut as firebaseSignOut } from 'firebase/auth';
import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { auth, googleAuthProvider } from '../lib/firebase';
import { api, extractApiError, registerUnauthorizedHandler, setAccessToken } from '../services/api';
import type { AuthResponse, UserDTO } from '../types';

interface AuthContextValue {
  user: UserDTO | null;
  loading: boolean;
  loginWithPassword: (email: string, password: string) => Promise<UserDTO>;
  registerStudent: (params: {
    fullName: string;
    email: string;
    password: string;
    department?: string;
  }) => Promise<UserDTO>;
  bootstrapSuperAdmin: (params: {
    fullName: string;
    email: string;
    password: string;
  }) => Promise<UserDTO>;
  loginWithGoogle: () => Promise<UserDTO>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<UserDTO | null>(null);
  const [loading, setLoading] = useState<boolean>(false);

  const applySession = useCallback((data: AuthResponse) => {
    setAccessToken(data.accessToken);
    setUser(data.user);
    return data.user;
  }, []);

  const logout = useCallback(async () => {
    setAccessToken(null);
    setUser(null);
    try {
      await firebaseSignOut(auth);
    } catch {
      // Ignore if not signed in via Firebase
    }
  }, []);

  useEffect(() => {
    registerUnauthorizedHandler(() => {
      setUser(null);
    });
  }, []);

  const loginWithPassword = useCallback(
    async (email: string, password: string) => {
      setLoading(true);
      try {
        const res = await api.post<AuthResponse>('/auth/login', { email, password });
        return applySession(res.data);
      } finally {
        setLoading(false);
      }
    },
    [applySession],
  );

  const registerStudent = useCallback(
    async (params: { fullName: string; email: string; password: string; department?: string }) => {
      setLoading(true);
      try {
        const res = await api.post<AuthResponse>('/auth/register', params);
        return applySession(res.data);
      } finally {
        setLoading(false);
      }
    },
    [applySession],
  );

  const bootstrapSuperAdmin = useCallback(
    async (params: { fullName: string; email: string; password: string }) => {
      setLoading(true);
      try {
        const res = await api.post<AuthResponse>('/auth/bootstrap-admin', params);
        return applySession(res.data);
      } finally {
        setLoading(false);
      }
    },
    [applySession],
  );

  const loginWithGoogle = useCallback(async () => {
    setLoading(true);
    try {
      const credential = await signInWithPopup(auth, googleAuthProvider);
      const idToken = await credential.user.getIdToken();
      const res = await api.post<AuthResponse>('/auth/firebase-login', { idToken });
      return applySession(res.data);
    } catch (err) {
      throw new Error(extractApiError(err, 'Google Sign-In failed.'));
    } finally {
      setLoading(false);
    }
  }, [applySession]);

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        loginWithPassword,
        registerStudent,
        bootstrapSuperAdmin,
        loginWithGoogle,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
