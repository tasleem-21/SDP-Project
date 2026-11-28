import { ArrowRight, ShieldCheck } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { api, extractApiError } from '../services/api';

type AuthMode = 'login' | 'register' | 'bootstrap';

export const AuthPage: React.FC = () => {
  const { loginWithPassword, registerStudent, bootstrapSuperAdmin, loginWithGoogle, loading } =
    useAuth();

  const [mode, setMode] = useState<AuthMode>('login');
  const [hasSuperAdmin, setHasSuperAdmin] = useState<boolean>(true);
  const [checkingBootstrap, setCheckingBootstrap] = useState<boolean>(true);

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [department, setDepartment] = useState('Computer Science');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    api
      .get<{ hasSuperAdmin: boolean; envPasswordConfigured: boolean }>('/auth/bootstrap-status')
      .then((res) => {
        if (!active) return;
        setHasSuperAdmin(res.data.hasSuperAdmin);
        if (!res.data.hasSuperAdmin && !res.data.envPasswordConfigured) {
          setMode('bootstrap');
        }
      })
      .catch(() => {
        // Default to login tab if status call fails
      })
      .finally(() => {
        if (active) setCheckingBootstrap(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    try {
      if (mode === 'login') {
        await loginWithPassword(email, password);
      } else if (mode === 'register') {
        await registerStudent({ fullName, email, password, department });
      } else {
        await bootstrapSuperAdmin({ fullName, email, password });
      }
    } catch (err) {
      setErrorMsg(extractApiError(err, 'Authentication failed.'));
    }
  };

  const handleGoogleSignIn = async () => {
    setErrorMsg(null);
    try {
      await loginWithGoogle();
    } catch (err) {
      setErrorMsg(extractApiError(err, 'Google Sign-In failed.'));
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 grid lg:grid-cols-12">
      {/* Left Institutional Panel */}
      <div className="lg:col-span-5 bg-slate-900 text-white p-8 sm:p-12 lg:p-16 flex flex-col justify-between">
        <div>
          <p className="text-sm font-semibold tracking-tight text-slate-300">
            EduAssess Global
          </p>
          <h1 className="mt-10 text-3xl sm:text-4xl font-bold tracking-tight text-white leading-tight">
            Distributed Online Examination and Automated Evaluation
          </h1>
          <p className="mt-5 text-sm sm:text-base text-slate-300 leading-relaxed max-w-md">
            High-concurrency remote academic and professional assessment platform backed by
            isolated microservices, Eureka discovery, load-balanced routing, and real-time scoring.
          </p>

          <dl className="mt-12 space-y-6 border-t border-slate-800 pt-8">
            <div>
              <dt className="text-sm font-semibold text-white">Role-Based Access Control</dt>
              <dd className="mt-1 text-sm text-slate-400">
                Dedicated workspaces for Super Admins, Examiners, and Students with JWT security.
              </dd>
            </div>
            <div>
              <dt className="text-sm font-semibold text-white">Backend-Enforced Exam Windows</dt>
              <dd className="mt-1 text-sm text-slate-400">
                Server-validated timers, single-attempt locks, and stripped student answer DTOs.
              </dd>
            </div>
            <div>
              <dt className="text-sm font-semibold text-white">Automated & Manual Grading</dt>
              <dd className="mt-1 text-sm text-slate-400">
                Instant MCQ and True/False scoring via Evaluation Service plus Examiner short-answer
                review.
              </dd>
            </div>
          </dl>
        </div>

        <p className="mt-12 text-xs text-slate-400">
          24SDCS03A · PS012 · Team PS12-S-59-07
        </p>
      </div>

      {/* Right Authentication Form Panel */}
      <div className="lg:col-span-7 flex items-center justify-center p-6 sm:p-12">
        <div className="w-full max-w-md">
          <div className="bg-white border border-slate-200 rounded-lg p-8">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xl font-bold text-slate-900">
                {mode === 'login'
                  ? 'Sign in to your account'
                  : mode === 'register'
                    ? 'Create a student account'
                    : 'Initialize Super Admin'}
              </h2>
            </div>
            <p className="mt-1.5 text-sm text-slate-500">
              {mode === 'login'
                ? 'Authenticate with your institutional credentials or Google account.'
                : mode === 'register'
                  ? 'Register as a student to access published examinations.'
                  : 'First-run setup: claim the initial Super Admin account for this workspace.'}
            </p>

            {/* Segmented Mode Selector */}
            <div className="mt-6 flex items-center gap-1 p-1 bg-slate-100 rounded-md">
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setErrorMsg(null);
                }}
                className={`flex-1 py-2 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                  mode === 'login'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('register');
                  setErrorMsg(null);
                }}
                className={`flex-1 py-2 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                  mode === 'register'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Student Register
              </button>
              {!checkingBootstrap && !hasSuperAdmin && (
                <button
                  type="button"
                  onClick={() => {
                    setMode('bootstrap');
                    setErrorMsg(null);
                  }}
                  className={`flex-1 py-2 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                    mode === 'bootstrap'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Admin Setup
                </button>
              )}
            </div>

            {errorMsg && (
              <div
                role="alert"
                className="mt-5 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
              >
                {errorMsg}
              </div>
            )}

            <form onSubmit={handleSubmit} className="mt-6 space-y-4">
              {(mode === 'register' || mode === 'bootstrap') && (
                <div>
                  <label
                    htmlFor="auth-fullname"
                    className="block text-xs font-medium text-slate-700"
                  >
                    Full Name
                  </label>
                  <input
                    id="auth-fullname"
                    type="text"
                    required
                    minLength={2}
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder={mode === 'bootstrap' ? 'Dr. Platform Administrator' : 'Aarav Sharma'}
                    className="mt-1.5 block w-full rounded-md border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
                  />
                </div>
              )}

              <div>
                <label htmlFor="auth-email" className="block text-xs font-medium text-slate-700">
                  Email Address
                </label>
                <input
                  id="auth-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@eduassess.org"
                  className="mt-1.5 block w-full rounded-md border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="auth-password"
                  className="block text-xs font-medium text-slate-700"
                >
                  Password
                </label>
                <input
                  id="auth-password"
                  type="password"
                  required
                  minLength={mode === 'login' ? 1 : 8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={mode === 'login' ? 'Enter your password' : 'Minimum 8 characters'}
                  className="mt-1.5 block w-full rounded-md border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
                />
              </div>

              {mode === 'register' && (
                <div>
                  <label htmlFor="auth-dept" className="block text-xs font-medium text-slate-700">
                    Department / Program
                  </label>
                  <input
                    id="auth-dept"
                    type="text"
                    value={department}
                    onChange={(e) => setDepartment(e.target.value)}
                    placeholder="Computer Science & Engineering"
                    className="mt-1.5 block w-full rounded-md border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
                  />
                </div>
              )}

              <button
                type="submit"
                disabled={loading}
                className="w-full inline-flex items-center justify-center gap-2 rounded-md bg-blue-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50 transition-colors"
              >
                <span>
                  {loading
                    ? 'Authenticating...'
                    : mode === 'login'
                      ? 'Sign In'
                      : mode === 'register'
                        ? 'Create Student Account'
                        : 'Claim Super Admin Account'}
                </span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </form>

            <div className="mt-6 flex items-center gap-3">
              <div className="h-px flex-1 bg-slate-200" />
              <span className="text-xs text-slate-400">or continue with</span>
              <div className="h-px flex-1 bg-slate-200" />
            </div>

            <button
              type="button"
              disabled={loading}
              onClick={handleGoogleSignIn}
              className="mt-5 w-full inline-flex items-center justify-center gap-2.5 rounded-md border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 transition-colors"
            >
              <ShieldCheck className="w-4 h-4 text-blue-700" />
              <span>Sign in with Google</span>
            </button>

            <p className="mt-5 text-xs text-slate-500 leading-relaxed">
              Examiner accounts are provisioned by your Super Admin. Google Sign-In automatically
              links your verified institutional profile.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};
