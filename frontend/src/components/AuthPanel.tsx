import React, { useState } from 'react';
import { apiRequest, ApiRequestError } from '../api/client.js';
import { useAuth } from '../auth/AuthContext.js';
import { useI18n } from '../i18n/I18nProvider.js';
import { AlertBanner } from './AlertBanner.js';
import { Button } from './Button.js';
import { StatusBadge } from './StatusBadge.js';

export interface AuthPanelProps {
  heading?: string;
  subtitle?: string;
}

export function AuthPanel({ heading, subtitle }: AuthPanelProps = {}) {
  const { t } = useI18n();
  const { session, loading, authError, login, logout } = useAuth();

  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [showRecovery, setShowRecovery] = useState(false);
  const [recoveryIdentifier, setRecoveryIdentifier] = useState('');
  const [resetToken, setResetToken] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [recoveryMessage, setRecoveryMessage] = useState<string | null>(null);
  const [recoveryError, setRecoveryError] = useState<string | null>(null);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      await login({ identifier, password });
      setPassword('');
    } catch {
      // handled in AuthContext
    } finally {
      setSubmitting(false);
    }
  };

  const handleForgotPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setRecoveryMessage(null);
    setRecoveryError(null);
    try {
      const res = await apiRequest<{ message: string }>('/auth/password/forgot', {
        method: 'POST',
        body: { identifier: recoveryIdentifier }
      });
      setRecoveryMessage(res.message);
    } catch (err) {
      setRecoveryError(err instanceof Error ? err.message : 'Recovery request failed.');
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setRecoveryMessage(null);
    setRecoveryError(null);
    try {
      const res = await apiRequest<{ message: string }>('/auth/password/reset', {
        method: 'POST',
        body: { resetToken, newPassword }
      });
      setRecoveryMessage(res.message);
      setResetToken('');
      setNewPassword('');
    } catch (err) {
      setRecoveryError(
        err instanceof ApiRequestError ? `${err.code}: ${err.message}` : 'Password reset failed.'
      );
    }
  };

  return (
    <section
      aria-labelledby="auth-heading"
      className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 id="auth-heading" className="text-lg font-bold text-slate-900">
            {heading ?? t('auth.loginHeading')}
          </h2>
          {subtitle && <p className="mt-0.5 text-xs text-slate-600">{subtitle}</p>}
        </div>
        {session && <StatusBadge variant="SERVER_CONFIRMED" label={session.role} />}
      </div>

      {loading ? (
        <p className="mt-3 text-sm text-slate-600">...</p>
      ) : session ? (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-4 rounded-lg border border-slate-200 bg-slate-50 p-4">
          <div className="text-sm">
            <p className="font-semibold text-slate-900">
              {t('auth.signedInAs')}: {session.fullName}
            </p>
            <p className="text-xs text-slate-600">
              {session.role} • {session.regionIds.length} region(s)
              {session.volunteerVerificationStatus
                ? ` • ${session.volunteerVerificationStatus}`
                : ''}
            </p>
          </div>
          <Button variant="secondary" onClick={() => void logout()}>
            {t('auth.logoutAction')}
          </Button>
        </div>
      ) : (
        <div className="mt-4 space-y-4">
          <form onSubmit={(e) => void handleLogin(e)} className="grid gap-3 sm:grid-cols-3 sm:items-end">
            <label className="text-sm font-medium text-slate-800">
              {t('auth.identifierLabel')}
              <input
                type="text"
                required
                minLength={3}
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                className="mt-1 block min-h-[44px] w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </label>
            <label className="text-sm font-medium text-slate-800">
              {t('auth.passwordLabel')}
              <input
                type="password"
                required
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="mt-1 block min-h-[44px] w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </label>
            <Button type="submit" disabled={submitting}>
              {t('auth.loginAction')}
            </Button>
          </form>

          {authError && (
            <AlertBanner tone="error" title={t('auth.loginHeading')} description={authError} />
          )}

          <div>
            <button
              type="button"
              onClick={() => setShowRecovery((s) => !s)}
              className="min-h-[44px] text-sm font-semibold text-blue-700 underline"
            >
              {t('auth.forgotPasswordLink')}
            </button>
          </div>

          {showRecovery && (
            <div className="space-y-4 rounded-lg border border-slate-200 bg-slate-50 p-4">
              <h3 className="text-sm font-bold text-slate-900">
                {t('auth.resetPasswordHeading')}
              </h3>
              <form onSubmit={(e) => void handleForgotPassword(e)} className="flex flex-wrap items-end gap-3">
                <label className="flex-1 text-sm font-medium text-slate-800">
                  {t('auth.identifierLabel')}
                  <input
                    type="text"
                    required
                    minLength={3}
                    value={recoveryIdentifier}
                    onChange={(e) => setRecoveryIdentifier(e.target.value)}
                    className="mt-1 block min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                  />
                </label>
                <Button type="submit" variant="secondary">
                  {t('auth.forgotPasswordLink')}
                </Button>
              </form>

              <form onSubmit={(e) => void handleResetPassword(e)} className="grid gap-3 sm:grid-cols-3 sm:items-end">
                <label className="text-sm font-medium text-slate-800">
                  Reset Token
                  <input
                    type="text"
                    required
                    minLength={16}
                    value={resetToken}
                    onChange={(e) => setResetToken(e.target.value)}
                    className="mt-1 block min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                  />
                </label>
                <label className="text-sm font-medium text-slate-800">
                  New Password
                  <input
                    type="password"
                    required
                    minLength={10}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    className="mt-1 block min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                  />
                </label>
                <Button type="submit" variant="secondary">
                  {t('auth.resetPasswordHeading')}
                </Button>
              </form>

              {recoveryMessage && (
                <AlertBanner
                  tone="info"
                  title={t('auth.resetPasswordHeading')}
                  description={recoveryMessage}
                />
              )}
              {recoveryError && (
                <AlertBanner
                  tone="error"
                  title={t('auth.resetPasswordHeading')}
                  description={recoveryError}
                />
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
