import React, { useState } from 'react';
import {
  CITIZEN_CONSENT_VERSION,
  CitizenRecoveryRequestResponseSchema,
  CitizenRegisterRequestSchema
} from '@orbitra/shared';
import type { PageRoute } from '../../app/routes.js';
import { apiRequest, ApiRequestError, getClientDeviceToken } from '../../api/client.js';
import { useAuth } from '../../auth/AuthContext.js';
import { AlertBanner } from '../../components/AlertBanner.js';
import { Button } from '../../components/Button.js';

export function CitizenRegistrationPage({
  onNavigate
}: {
  onNavigate: (route: PageRoute) => void;
}) {
  const { refreshSession } = useAuth();
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [consentAccepted, setConsentAccepted] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    const parsed = CitizenRegisterRequestSchema.safeParse({
      fullName,
      phone,
      email: email.trim() ? email : undefined,
      password,
      confirmPassword,
      consentAccepted,
      consentVersion: CITIZEN_CONSENT_VERSION
    });
    if (!parsed.success) {
      setErrorMsg(parsed.error.issues[0]?.message ?? 'Please check your registration details.');
      return;
    }

    setSubmitting(true);
    try {
      await apiRequest<unknown>('/citizens/register', {
        method: 'POST',
        headers: { 'X-Client-Device-Token': getClientDeviceToken() },
        body: parsed.data
      });
      await refreshSession();
      onNavigate('/account');
    } catch (err) {
      setErrorMsg(
        err instanceof ApiRequestError
          ? `${err.code}: ${err.message}`
          : 'Unable to create Citizen account right now.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section
      aria-labelledby="citizen-register-heading"
      className="mx-auto max-w-2xl rounded-2xl border border-[#EAE8F1] bg-white p-6 shadow-sm space-y-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#EAE8F1] pb-4">
        <div>
          <span className="inline-flex rounded-full bg-[#6257D9]/10 px-2.5 py-0.5 text-[11px] font-bold text-[#6257D9]">
            OPTIONAL CITIZEN ACCOUNT
          </span>
          <h2 id="citizen-register-heading" className="mt-1.5 text-xl font-bold text-[#25263A]">
            Create Your ORBITRA Citizen Emergency Profile
          </h2>
          <p className="mt-1 text-xs text-[#77798B]">
            Registration is completely optional — you never need an account to request emergency assistance.
          </p>
        </div>
        <Button type="button" variant="danger" onClick={() => onNavigate('/quick-emergency')}>
          Quick Emergency Without Login
        </Button>
      </div>

      {errorMsg ? (
        <AlertBanner tone="warning" title="Registration Issue" description={errorMsg} />
      ) : null}

      <form onSubmit={(e) => void handleRegister(e)} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="text-xs font-semibold text-[#25263A]">
            Full Name *
            <input
              type="text"
              required
              minLength={2}
              maxLength={150}
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="Your full name"
              className="mt-1 min-h-[42px] w-full rounded-lg border border-[#EAE8F1] px-3 text-sm"
            />
          </label>
          <label className="text-xs font-semibold text-[#25263A]">
            Mobile Number *
            <input
              type="tel"
              required
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="10-digit mobile or +91..."
              className="mt-1 min-h-[42px] w-full rounded-lg border border-[#EAE8F1] px-3 text-sm"
            />
          </label>
        </div>

        <label className="block text-xs font-semibold text-[#25263A]">
          Email Address (Optional)
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="name@example.org"
            className="mt-1 min-h-[42px] w-full rounded-lg border border-[#EAE8F1] px-3 text-sm"
          />
        </label>

        <div className="grid gap-4 sm:grid-cols-2">
          <label className="text-xs font-semibold text-[#25263A]">
            Password * (min 10 characters)
            <input
              type="password"
              required
              minLength={10}
              maxLength={128}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="mt-1 min-h-[42px] w-full rounded-lg border border-[#EAE8F1] px-3 text-sm"
            />
          </label>
          <label className="text-xs font-semibold text-[#25263A]">
            Confirm Password *
            <input
              type="password"
              required
              minLength={10}
              maxLength={128}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              className="mt-1 min-h-[42px] w-full rounded-lg border border-[#EAE8F1] px-3 text-sm"
            />
          </label>
        </div>

        <label className="flex items-start gap-2.5 rounded-xl border border-[#EAE8F1] bg-[#F4F2FA] p-3 text-xs text-[#25263A]">
          <input
            type="checkbox"
            checked={consentAccepted}
            onChange={(e) => setConsentAccepted(e.target.checked)}
            className="mt-0.5 h-4 w-4 accent-[#6257D9]"
          />
          <span>
            I explicitly consent to ORBITRA storing my Citizen registration details and optional household/location profile under DPDP-aligned retention and privacy rules ({CITIZEN_CONSENT_VERSION}). Saved addresses are never treated as live GPS, and continuous background GPS tracking is disabled.
          </span>
        </label>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <Button type="submit" variant="primary" disabled={submitting}>
            {submitting ? 'Creating Account...' : 'Create Citizen Account'}
          </Button>
          <div className="flex items-center gap-3 text-xs">
            <button
              type="button"
              onClick={() => onNavigate('/citizen-login')}
              className="font-semibold text-[#6257D9] underline"
            >
              Already have a Citizen account? Sign in
            </button>
          </div>
        </div>
      </form>
    </section>
  );
}

export function CitizenLoginPage({ onNavigate }: { onNavigate: (route: PageRoute) => void }) {
  const { login, logout } = useAuth();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSubmitting(true);
    try {
      const signedIn = await login({ identifier: identifier.trim(), password });
      if (signedIn.role !== 'CITIZEN') {
        await logout();
        setErrorMsg(
          'Staff, volunteer, coordinator, and administrator accounts cannot sign in via the Citizen Portal.'
        );
        return;
      }
      onNavigate('/account');
    } catch (err) {
      setErrorMsg(
        err instanceof ApiRequestError
          ? `${err.code}: ${err.message}`
          : 'Sign-in failed. Check your mobile number or email and password.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section
      aria-labelledby="citizen-login-heading"
      className="mx-auto max-w-lg rounded-2xl border border-[#EAE8F1] bg-white p-6 shadow-sm space-y-5"
    >
      <div className="border-b border-[#EAE8F1] pb-4">
        <span className="inline-flex rounded-full bg-[#6257D9]/10 px-2.5 py-0.5 text-[11px] font-bold text-[#6257D9]">
          CITIZEN ACCOUNT ACCESS
        </span>
        <h2 id="citizen-login-heading" className="mt-1.5 text-xl font-bold text-[#25263A]">
          Sign In to My ORBITRA Profile
        </h2>
        <p className="mt-1 text-xs text-[#77798B]">
          Access saved Home/Workplace locations, emergency profile, and report history. Need help right now?
        </p>
        <div className="mt-3">
          <Button type="button" variant="danger" onClick={() => onNavigate('/quick-emergency')}>
            Quick Emergency (Skip Login)
          </Button>
        </div>
      </div>

      {errorMsg ? <AlertBanner tone="warning" title="Sign-In Error" description={errorMsg} /> : null}

      <form onSubmit={(e) => void handleLogin(e)} className="space-y-4">
        <label className="block text-xs font-semibold text-[#25263A]">
          Mobile Number or Email *
          <input
            type="text"
            required
            value={identifier}
            onChange={(e) => setIdentifier(e.target.value)}
            placeholder="9876543210 or name@example.org"
            className="mt-1 min-h-[42px] w-full rounded-lg border border-[#EAE8F1] px-3 text-sm"
          />
        </label>

        <label className="block text-xs font-semibold text-[#25263A]">
          Password *
          <input
            type="password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="mt-1 min-h-[42px] w-full rounded-lg border border-[#EAE8F1] px-3 text-sm"
          />
        </label>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button type="submit" variant="primary" disabled={submitting}>
            {submitting ? 'Signing In...' : 'Sign In'}
          </Button>
          <button
            type="button"
            onClick={() => onNavigate('/citizen-recovery')}
            className="text-xs font-semibold text-[#6257D9] underline"
          >
            Forgot password? (Admin-Assisted Recovery)
          </button>
        </div>
      </form>

      <div className="border-t border-[#EAE8F1] pt-3 text-xs text-[#77798B]">
        New to ORBITRA Citizen Profile?{' '}
        <button
          type="button"
          onClick={() => onNavigate('/citizen-register')}
          className="font-semibold text-[#6257D9] underline"
        >
          Register optional Citizen account
        </button>
      </div>
    </section>
  );
}

export function AccountRecoveryPage({ onNavigate }: { onNavigate: (route: PageRoute) => void }) {
  const [identifier, setIdentifier] = useState('');
  const [contactHint, setContactHint] = useState('');
  const [requestNotice, setRequestNotice] = useState<string | null>(null);
  const [requestError, setRequestError] = useState<string | null>(null);
  const [requesting, setRequesting] = useState(false);

  const [resetToken, setResetToken] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [resetNotice, setResetNotice] = useState<string | null>(null);
  const [resetError, setResetError] = useState<string | null>(null);
  const [resetting, setResetting] = useState(false);

  const handleRequestRecovery = async (e: React.FormEvent) => {
    e.preventDefault();
    setRequestError(null);
    setRequestNotice(null);
    setRequesting(true);
    try {
      const res = await apiRequest<unknown>('/citizens/recovery-request', {
        method: 'POST',
        headers: { 'X-Client-Device-Token': getClientDeviceToken() },
        body: {
          identifier: identifier.trim(),
          ...(contactHint.trim() ? { contactHint: contactHint.trim() } : {})
        }
      });
      const parsed = CitizenRecoveryRequestResponseSchema.parse(res);
      setRequestNotice(parsed.message);
    } catch (err) {
      setRequestError(
        err instanceof ApiRequestError
          ? `${err.code}: ${err.message}`
          : 'Could not submit recovery request.'
      );
    } finally {
      setRequesting(false);
    }
  };

  const handleCompleteReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setResetError(null);
    setResetNotice(null);
    if (newPassword !== confirmNewPassword) {
      setResetError('New password and confirmation do not match.');
      return;
    }
    if (newPassword.length < 10) {
      setResetError('New password must be at least 10 characters long.');
      return;
    }

    setResetting(true);
    try {
      await apiRequest('/auth/password/reset', {
        method: 'POST',
        body: { resetToken: resetToken.trim(), newPassword }
      });
      setResetNotice('Password updated cleanly. You can now sign in with your new password.');
      setResetToken('');
      setNewPassword('');
      setConfirmNewPassword('');
    } catch (err) {
      setResetError(
        err instanceof ApiRequestError
          ? `${err.code}: ${err.message}`
          : 'Recovery token is invalid or expired.'
      );
    } finally {
      setResetting(false);
    }
  };

  return (
    <section
      aria-labelledby="citizen-recovery-heading"
      className="mx-auto max-w-2xl rounded-2xl border border-[#EAE8F1] bg-white p-6 shadow-sm space-y-6"
    >
      <div className="border-b border-[#EAE8F1] pb-4">
        <h2 id="citizen-recovery-heading" className="text-xl font-bold text-[#25263A]">
          Administrator-Assisted Citizen Account Recovery
        </h2>
        <p className="mt-1 text-xs text-[#77798B]">
          SMS OTP and external email delivery are disabled in MVP. Recovery requests are reviewed by an authorized Administrator who verifies identity before issuing a single-use recovery token.
        </p>
      </div>

      <form onSubmit={(e) => void handleRequestRecovery(e)} className="space-y-3">
        <h3 className="text-sm font-bold text-[#25263A]">Step 1: Request Recovery Verification</h3>
        {requestNotice ? (
          <AlertBanner tone="info" title="Recovery Request Logged" description={requestNotice} />
        ) : null}
        {requestError ? (
          <AlertBanner tone="warning" title="Recovery Error" description={requestError} />
        ) : null}

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="text-xs font-semibold text-[#25263A]">
            Registered Mobile or Email *
            <input
              type="text"
              required
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
              placeholder="9876543210 or name@example.org"
              className="mt-1 min-h-[40px] w-full rounded-lg border border-[#EAE8F1] px-3 text-sm"
            />
          </label>
          <label className="text-xs font-semibold text-[#25263A]">
            Verification Contact / Helpdesk Note (Optional)
            <input
              type="text"
              maxLength={120}
              value={contactHint}
              onChange={(e) => setContactHint(e.target.value)}
              placeholder="e.g., Called Ward 12 helpdesk"
              className="mt-1 min-h-[40px] w-full rounded-lg border border-[#EAE8F1] px-3 text-sm"
            />
          </label>
        </div>
        <Button type="submit" variant="primary" disabled={requesting}>
          {requesting ? 'Logging Request...' : 'Submit Admin Recovery Request'}
        </Button>
      </form>

      <form
        onSubmit={(e) => void handleCompleteReset(e)}
        className="space-y-3 border-t border-[#EAE8F1] pt-5"
      >
        <h3 className="text-sm font-bold text-[#25263A]">
          Step 2: Apply Administrator-Issued Recovery Token
        </h3>
        {resetNotice ? (
          <AlertBanner tone="info" title="Password Reset Complete" description={resetNotice} />
        ) : null}
        {resetError ? (
          <AlertBanner tone="warning" title="Reset Failed" description={resetError} />
        ) : null}

        <label className="block text-xs font-semibold text-[#25263A]">
          Single-Use Recovery Token *
          <input
            type="text"
            required
            value={resetToken}
            onChange={(e) => setResetToken(e.target.value)}
            placeholder="Paste the token provided after administrator verification"
            className="mt-1 min-h-[40px] w-full rounded-lg border border-[#EAE8F1] px-3 font-mono text-xs"
          />
        </label>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="text-xs font-semibold text-[#25263A]">
            New Password * (min 10 chars)
            <input
              type="password"
              required
              minLength={10}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className="mt-1 min-h-[40px] w-full rounded-lg border border-[#EAE8F1] px-3 text-sm"
            />
          </label>
          <label className="text-xs font-semibold text-[#25263A]">
            Confirm New Password *
            <input
              type="password"
              required
              minLength={10}
              value={confirmNewPassword}
              onChange={(e) => setConfirmNewPassword(e.target.value)}
              className="mt-1 min-h-[40px] w-full rounded-lg border border-[#EAE8F1] px-3 text-sm"
            />
          </label>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button type="submit" variant="primary" disabled={resetting}>
            {resetting ? 'Updating Password...' : 'Set New Password'}
          </Button>
          <button
            type="button"
            onClick={() => onNavigate('/citizen-login')}
            className="text-xs font-semibold text-[#6257D9] underline"
          >
            Back to Citizen Sign In
          </button>
        </div>
      </form>
    </section>
  );
}
