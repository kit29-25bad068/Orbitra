import React, { useState } from 'react';
import type { PrimaryRole, SessionInfoResponse } from '@orbitra/shared';
import { getDefaultRouteForRole, type PageRoute } from '../../app/routes.js';
import { apiRequest, ApiRequestError } from '../../api/client.js';
import { useAuth } from '../../auth/AuthContext.js';
import { AlertBanner } from '../../components/AlertBanner.js';
import { Button } from '../../components/Button.js';
import { LanguageSwitcher } from '../../components/LanguageSwitcher.js';
import { StatusBadge } from '../../components/StatusBadge.js';
import { useI18n } from '../../i18n/I18nProvider.js';

export interface RoleLoginPageProps {
  expectedRole: Exclude<PrimaryRole, 'CITIZEN'>;
  portalTitle: string;
  portalDescription: string;
  accentClass: string;
  badgeLabel: string;
  onNavigate: (route: PageRoute) => void;
  citizenPortalHref?: string | undefined;
  hideSiblingRoleLinks?: boolean | undefined;
  disableAutoRedirect?: boolean | undefined;
  extraContent?: React.ReactNode;
}

export function RoleLoginPage({
  expectedRole,
  portalTitle,
  portalDescription,
  accentClass,
  badgeLabel,
  onNavigate,
  citizenPortalHref,
  hideSiblingRoleLinks = false,
  disableAutoRedirect = false,
  extraContent
}: RoleLoginPageProps) {
  const { t } = useI18n();
  const { session, loading, authError, login, logout } = useAuth();

  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);

  const [showRecovery, setShowRecovery] = useState(false);
  const [recoveryIdentifier, setRecoveryIdentifier] = useState('');
  const [recoveryNotice, setRecoveryNotice] = useState<string | null>(null);
  const [recoveryError, setRecoveryError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setValidationError(null);
    if (identifier.trim().length < 3) {
      setValidationError('Please enter your registered email or phone number.');
      return;
    }
    if (password.length < 8) {
      setValidationError('Password must be at least 8 characters.');
      return;
    }

    setSubmitting(true);
    try {
      const loggedIn: SessionInfoResponse = await login({
        identifier: identifier.trim(),
        password
      });
      setPassword('');
      if (!disableAutoRedirect && loggedIn.role === expectedRole) {
        onNavigate(getDefaultRouteForRole(loggedIn.role));
      }
    } catch {
      // AuthContext populates authError
    } finally {
      setSubmitting(false);
    }
  };

  const handleForgot = async (e: React.FormEvent) => {
    e.preventDefault();
    setRecoveryNotice(null);
    setRecoveryError(null);
    try {
      const res = await apiRequest<{ message: string }>('/auth/password/forgot', {
        method: 'POST',
        body: { identifier: recoveryIdentifier.trim() }
      });
      setRecoveryNotice(
        `${res.message} Note: Automated email/SMS delivery is unavailable in MVP; contact your platform administrator for out-of-band token issuance.`
      );
    } catch (err) {
      setRecoveryError(
        err instanceof ApiRequestError ? `${err.code}: ${err.message}` : 'Recovery request failed.'
      );
    }
  };

  const otherPortals: { role: Exclude<PrimaryRole, 'CITIZEN'>; label: string; route: PageRoute }[] =
    [
      { role: 'VOLUNTEER', label: 'Volunteer Login', route: '/volunteer-login' },
      { role: 'COORDINATOR', label: 'Coordinator Login', route: '/coordinator-login' },
      { role: 'FIELD_RESPONDER', label: 'Responder Login', route: '/responder-login' },
      { role: 'ADMINISTRATOR', label: 'Admin Login', route: '/admin-login' }
    ];

  return (
    <div className="min-h-screen w-full bg-[#F4F2FA] text-[#25263A] flex flex-col p-3 sm:p-6">
      <div className="mx-auto flex w-full max-w-5xl flex-1 flex-col overflow-hidden rounded-2xl border border-[#EAE8F1] bg-white shadow-sm">
        <header className="border-b border-[#EAE8F1] bg-white px-4 py-4 sm:px-8">
          <div className="flex w-full flex-wrap items-center justify-between gap-4">
            <button
              type="button"
              onClick={() => {
                if (citizenPortalHref) {
                  window.location.assign(citizenPortalHref);
                } else {
                  onNavigate('/');
                }
              }}
              className="flex items-center gap-3 text-left focus:outline-none focus:ring-2 focus:ring-[#6257D9] rounded-xl"
            >
              <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#6257D9] text-lg font-extrabold text-white shadow-sm">
                O
              </span>
              <div>
                <h1 className="text-lg font-bold tracking-tight text-[#25263A]">{t('app.name')}</h1>
                <p className="text-xs text-[#77798B]">{t('app.tagline')}</p>
              </div>
            </button>

            <div className="flex flex-wrap items-center gap-3">
              {citizenPortalHref ? (
                <a
                  href={citizenPortalHref}
                  className="inline-flex min-h-[40px] items-center rounded-xl border border-[#EAE8F1] bg-[#F4F2FA] px-3.5 py-2 text-xs font-semibold text-[#6257D9] hover:bg-[#EAE8F1]"
                >
                  ← Citizen Public Portal
                </a>
              ) : (
                <button
                  type="button"
                  onClick={() => onNavigate('/')}
                  className="min-h-[40px] rounded-xl border border-[#EAE8F1] bg-[#F4F2FA] px-3.5 py-2 text-xs font-semibold text-[#6257D9] hover:bg-[#EAE8F1]"
                >
                  ← Back to Citizen Portal
                </button>
              )}
              <LanguageSwitcher />
            </div>
          </div>
        </header>

        <main className="flex flex-1 flex-col items-center justify-center bg-[#FAFAFE] px-4 py-8 sm:px-8">
          <div className="w-full max-w-4xl space-y-6">
            <div className="grid gap-6 lg:grid-cols-12">
              {/* Role Identity Card */}
              <section
                className={`flex flex-col justify-between rounded-2xl border border-[#EAE8F1] p-6 text-white shadow-sm lg:col-span-5 ${accentClass}`}
              >
                <div>
                  <span className="inline-flex rounded-full bg-white/15 px-3 py-1 text-xs font-bold uppercase tracking-wider text-white">
                    {badgeLabel}
                  </span>
                  <p className="mt-4 text-2xl font-bold tracking-tight">{portalTitle}</p>
                  <p className="mt-2 text-sm leading-relaxed text-white/90">{portalDescription}</p>
                </div>

                <div className="mt-6 space-y-3 border-t border-white/15 pt-4 text-xs text-white/90">
                  <p className="font-semibold">Security &amp; Access Policy</p>
                  <p>
                    Permissions are strictly enforced on the server from your authenticated account
                    role and assigned region. Selecting a login page never grants elevated access.
                  </p>
                  {!hideSiblingRoleLinks && (
                    <div className="flex flex-wrap gap-2 pt-2">
                      {otherPortals
                        .filter((p) => p.role !== expectedRole)
                        .map((p) => (
                          <button
                            key={p.role}
                            type="button"
                            onClick={() => onNavigate(p.route)}
                            className="rounded-lg bg-black/20 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-black/35"
                          >
                            {p.label}
                          </button>
                        ))}
                    </div>
                  )}
                </div>
              </section>

            {/* Centralized Login Form */}
            <section
              aria-labelledby="auth-heading"
              className="rounded-2xl border border-slate-200 bg-white p-6 text-slate-900 shadow-lg lg:col-span-7"
            >
              <div className="flex items-center justify-between gap-2">
                <h2 id="auth-heading" className="text-lg font-bold text-slate-900">
                  {portalTitle}
                </h2>
                {session && <StatusBadge variant="SERVER_CONFIRMED" label={session.role} />}
              </div>

              {loading ? (
                <p className="mt-4 text-sm text-slate-600">Checking active session...</p>
              ) : session && session.role === expectedRole ? (
                <div className="mt-4 space-y-4">
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm">
                    <p className="font-bold text-slate-900">
                      {t('auth.signedInAs')}: {session.fullName}
                    </p>
                    <p className="mt-1 text-slate-600">
                      Authenticated Role: <strong>{session.role}</strong>
                    </p>
                  </div>

                  <div className="flex flex-wrap gap-3">
                    <Button
                      type="button"
                      onClick={() => onNavigate(getDefaultRouteForRole(session.role))}
                    >
                      Open {session.role} Workspace →
                    </Button>
                    <Button type="button" variant="secondary" onClick={() => void logout()}>
                      {t('auth.logoutAction')}
                    </Button>
                  </div>
                </div>
              ) : (
                <>
                  {session && session.role !== expectedRole ? (
                    <div className="mt-4 space-y-3">
                      <AlertBanner
                        tone="warning"
                        title="Different Browser Session Active"
                        description={`This browser currently holds a ${session.role} session (${session.fullName}) on localhost. Sign in with your ${expectedRole} credentials below to switch, or sign out.`}
                      />
                      <div className="flex flex-wrap gap-2">
                        {!hideSiblingRoleLinks ? (
                          <Button
                            type="button"
                            onClick={() => onNavigate(getDefaultRouteForRole(session.role))}
                          >
                            Open {session.role} Workspace →
                          </Button>
                        ) : null}
                        <Button type="button" variant="secondary" onClick={() => void logout()}>
                          {t('auth.logoutAction')} ({session.role})
                        </Button>
                      </div>
                    </div>
                  ) : null}

                  <form onSubmit={handleSubmit} className="mt-4 space-y-4" noValidate>
                  <div>
                    <label
                      htmlFor="role-login-identifier"
                      className="block text-xs font-semibold text-slate-700"
                    >
                      {t('auth.identifierLabel')}
                    </label>
                    <input
                      id="role-login-identifier"
                      type="text"
                      autoComplete="username"
                      required
                      value={identifier}
                      onChange={(e) => setIdentifier(e.target.value)}
                      placeholder="name@orbitra.org or +91..."
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm text-slate-900"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="role-login-password"
                      className="block text-xs font-semibold text-slate-700"
                    >
                      {t('auth.passwordLabel')}
                    </label>
                    <div className="mt-1 flex gap-2">
                      <input
                        id="role-login-password"
                        type={showPassword ? 'text' : 'password'}
                        autoComplete="current-password"
                        required
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm text-slate-900"
                      />
                      <button
                        type="button"
                        aria-pressed={showPassword}
                        onClick={() => setShowPassword((prev) => !prev)}
                        className="min-h-[44px] shrink-0 rounded-lg border border-slate-300 bg-slate-50 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                      >
                        {showPassword ? 'Hide' : 'Show'}
                      </button>
                    </div>
                  </div>

                  {(validationError || authError) && (
                    <AlertBanner
                      tone="error"
                      title="Authentication Error"
                      description={validationError ?? authError ?? ''}
                    />
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                    <Button type="submit" disabled={submitting}>
                      {submitting ? 'Signing in...' : t('auth.loginAction')}
                    </Button>
                    <button
                      type="button"
                      onClick={() => setShowRecovery((prev) => !prev)}
                      className="text-xs font-semibold text-blue-700 hover:underline"
                    >
                      Forgot Password?
                    </button>
                  </div>
                </form>
                </>
              )}

              {showRecovery && (!session || session.role !== expectedRole) && (
                <form
                  onSubmit={handleForgot}
                  className="mt-4 space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4"
                >
                  <p className="text-xs font-semibold text-slate-700">
                    Password Reset Request (Token Queued Internally; Outbound Email/SMS Deferred in
                    MVP)
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <input
                      type="text"
                      required
                      value={recoveryIdentifier}
                      onChange={(e) => setRecoveryIdentifier(e.target.value)}
                      placeholder="Registered email or phone"
                      className="flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                    />
                    <Button type="submit" variant="secondary">
                      Queue Reset
                    </Button>
                  </div>
                  {recoveryNotice && (
                    <AlertBanner tone="info" title="Reset Queued" description={recoveryNotice} />
                  )}
                  {recoveryError && (
                    <AlertBanner tone="error" title="Error" description={recoveryError} />
                  )}
                </form>
              )}
            </section>
          </div>

          {extraContent}
        </div>
        </main>
      </div>
    </div>
  );
}
