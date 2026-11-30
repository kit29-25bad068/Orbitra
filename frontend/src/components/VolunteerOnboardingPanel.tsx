import React, { useCallback, useEffect, useState } from 'react';
import {
  type RegionSummary,
  type VolunteerOpportunityItem,
  type VolunteerProfileResponse
} from '@orbitra/shared';
import { apiRequest, ApiRequestError } from '../api/client.js';
import { useAuth } from '../auth/AuthContext.js';
import { useI18n } from '../i18n/I18nProvider.js';
import { AlertBanner } from './AlertBanner.js';
import { Button } from './Button.js';
import { StatusBadge } from './StatusBadge.js';

export interface VolunteerOnboardingPanelProps {
  regions: RegionSummary[];
  defaultRegionId: string;
}

export function VolunteerOnboardingPanel({
  regions,
  defaultRegionId
}: VolunteerOnboardingPanelProps) {
  const { t } = useI18n();
  const { session } = useAuth();

  // Guest Self-Registration state
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [regionId, setRegionId] = useState(defaultRegionId);
  const [skillsText, setSkillsText] = useState('FIRST_AID');
  const [registeredProfile, setRegisteredProfile] = useState<VolunteerProfileResponse | null>(null);
  const [regError, setRegError] = useState<string | null>(null);

  // Logged-in Volunteer profile & opportunities
  const [myProfile, setMyProfile] = useState<VolunteerProfileResponse | null>(null);
  const [opportunities, setOpportunities] = useState<VolunteerOpportunityItem[]>([]);
  const [volError, setVolError] = useState<string | null>(null);

  // Coordinator verification state
  const [targetUserId, setTargetUserId] = useState('');
  const [reviewNotes, setReviewNotes] = useState('');
  const [verifyResult, setVerifyResult] = useState<VolunteerProfileResponse | null>(null);
  const [verifyError, setVerifyError] = useState<string | null>(null);

  useEffect(() => {
    if (!regionId && defaultRegionId) {
      setRegionId(defaultRegionId);
    }
  }, [defaultRegionId, regionId]);

  const loadVolunteerSelf = useCallback(async () => {
    if (!session || session.role !== 'VOLUNTEER') {
      setMyProfile(null);
      setOpportunities([]);
      return;
    }
    setVolError(null);
    try {
      const profile = await apiRequest<VolunteerProfileResponse>('/volunteers/me');
      setMyProfile(profile);
      if (profile.verificationStatus === 'VERIFIED') {
        const oppRes = await apiRequest<{ items: VolunteerOpportunityItem[] }>(
          '/volunteers/opportunities'
        );
        setOpportunities(oppRes.items ?? []);
      } else {
        setOpportunities([]);
      }
    } catch (err) {
      setVolError(err instanceof Error ? err.message : 'Unable to load volunteer profile.');
    }
  }, [session]);

  useEffect(() => {
    void loadVolunteerSelf();
  }, [loadVolunteerSelf]);

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setRegError(null);
    setRegisteredProfile(null);
    const skills = skillsText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    try {
      const profile = await apiRequest<VolunteerProfileResponse>('/volunteers/register', {
        method: 'POST',
        body: {
          fullName: fullName.trim(),
          phone: phone.trim(),
          ...(email.trim() ? { email: email.trim() } : {}),
          password,
          regionId: regionId || defaultRegionId,
          skills: skills.length > 0 ? skills : ['GENERAL_SUPPORT']
        }
      });
      setRegisteredProfile(profile);
      setPassword('');
    } catch (err) {
      setRegError(
        err instanceof ApiRequestError ? `${err.code}: ${err.message}` : 'Registration failed.'
      );
    }
  };

  const handleToggleAvailability = async (next: 'AVAILABLE' | 'UNAVAILABLE') => {
    if (!session || !myProfile) return;
    setVolError(null);
    try {
      const updated = await apiRequest<VolunteerProfileResponse>('/volunteers/me', {
        method: 'PATCH',
        csrfToken: session.csrfToken,
        body: { availabilityStatus: next }
      });
      setMyProfile(updated);
    } catch (err) {
      setVolError(err instanceof Error ? err.message : 'Update failed.');
    }
  };

  const handleVerifyDecision = async (targetStatus: 'VERIFIED' | 'REJECTED' | 'SUSPENDED') => {
    if (!session) return;
    setVerifyError(null);
    setVerifyResult(null);
    try {
      const res = await apiRequest<VolunteerProfileResponse>(
        `/coordinator/volunteers/${targetUserId.trim()}/verify`,
        {
          method: 'POST',
          csrfToken: session.csrfToken,
          body: {
            targetStatus,
            ...(reviewNotes.trim() ? { reviewNotes: reviewNotes.trim() } : {})
          }
        }
      );
      setVerifyResult(res);
    } catch (err) {
      setVerifyError(
        err instanceof ApiRequestError ? `${err.code}: ${err.message}` : 'Verification failed.'
      );
    }
  };

  return (
    <section
      aria-labelledby="volunteer-heading"
      className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
    >
      {!session && (
        <div>
          <h2 id="volunteer-heading" className="text-lg font-bold text-slate-900">
            {t('volunteer.registerHeading')}
          </h2>
          <form onSubmit={(e) => void handleRegister(e)} className="mt-4 grid gap-3 sm:grid-cols-2">
            <label className="text-sm font-medium text-slate-800">
              {t('volunteer.fullNameLabel')}
              <input
                type="text"
                required
                minLength={2}
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                className="mt-1 block min-h-[44px] w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </label>
            <label className="text-sm font-medium text-slate-800">
              {t('volunteer.phoneLabel')}
              <input
                type="tel"
                required
                minLength={8}
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="mt-1 block min-h-[44px] w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </label>
            <label className="text-sm font-medium text-slate-800">
              {t('volunteer.emailOptionalLabel')}
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="mt-1 block min-h-[44px] w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </label>
            <label className="text-sm font-medium text-slate-800">
              {t('auth.passwordLabel')}
              <input
                type="password"
                required
                minLength={10}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="mt-1 block min-h-[44px] w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </label>
            <label className="text-sm font-medium text-slate-800">
              {t('volunteer.regionLabel')}
              <select
                value={regionId || defaultRegionId}
                onChange={(e) => setRegionId(e.target.value)}
                required
                className="mt-1 block min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                <option value="">--</option>
                {regions.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.nameEn} ({r.code})
                  </option>
                ))}
              </select>
            </label>
            <label className="text-sm font-medium text-slate-800">
              {t('volunteer.skillsLabel')}
              <input
                type="text"
                required
                value={skillsText}
                onChange={(e) => setSkillsText(e.target.value)}
                className="mt-1 block min-h-[44px] w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </label>
            <div className="sm:col-span-2">
              <Button type="submit">{t('volunteer.registerAction')}</Button>
            </div>
          </form>

          {registeredProfile && (
            <div className="mt-4">
              <AlertBanner
                tone="info"
                title={`${t('volunteer.statusLabel')}: ${registeredProfile.verificationStatus}`}
                description={t('volunteer.pendingGateNotice')}
              />
            </div>
          )}
          {regError && (
            <div className="mt-4">
              <AlertBanner tone="error" title={t('volunteer.registerHeading')} description={regError} />
            </div>
          )}
        </div>
      )}

      {session?.role === 'VOLUNTEER' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="volunteer-heading" className="text-lg font-bold text-slate-900">
              {t('volunteer.statusLabel')}
            </h2>
            {myProfile && (
              <StatusBadge
                variant={myProfile.verificationStatus === 'VERIFIED' ? 'OK' : 'DEGRADED'}
                label={myProfile.verificationStatus}
              />
            )}
          </div>

          {myProfile && myProfile.verificationStatus !== 'VERIFIED' && (
            <AlertBanner
              tone="warning"
              title={`${t('volunteer.statusLabel')}: ${myProfile.verificationStatus}`}
              description={t('volunteer.pendingGateNotice')}
            />
          )}

          {myProfile && myProfile.verificationStatus === 'VERIFIED' && (
            <div className="space-y-3">
              <AlertBanner
                tone="info"
                title={`${t('volunteer.statusLabel')}: ${myProfile.verificationStatus}`}
                description={t('volunteer.verifiedNotice')}
              />
              <div className="flex flex-wrap items-center gap-3">
                <span className="text-sm font-medium text-slate-800">
                  {myProfile.availabilityStatus}
                </span>
                <Button
                  variant="secondary"
                  onClick={() =>
                    void handleToggleAvailability(
                      myProfile.availabilityStatus === 'AVAILABLE' ? 'UNAVAILABLE' : 'AVAILABLE'
                    )
                  }
                >
                  {myProfile.availabilityStatus === 'AVAILABLE' ? 'Set UNAVAILABLE' : 'Set AVAILABLE'}
                </Button>
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  {t('volunteer.opportunitiesHeading')}
                </h3>
                {opportunities.length === 0 ? (
                  <p className="mt-2 text-sm text-slate-600">
                    No open volunteer opportunities currently listed in your region.
                  </p>
                ) : (
                  <ul className="mt-2 space-y-2">
                    {opportunities.map((op) => (
                      <li
                        key={op.id}
                        className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm"
                      >
                        <span className="font-semibold text-slate-900">{op.title}</span> — {op.status}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}

          {volError && (
            <AlertBanner tone="error" title={t('volunteer.statusLabel')} description={volError} />
          )}
        </div>
      )}

      {(session?.role === 'COORDINATOR' || session?.role === 'ADMINISTRATOR') && (
        <div className="space-y-4">
          <h2 id="volunteer-heading" className="text-lg font-bold text-slate-900">
            {t('coordinator.verifyHeading')}
          </h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-sm font-medium text-slate-800">
              Volunteer User UUID
              <input
                type="text"
                value={targetUserId}
                onChange={(e) => setTargetUserId(e.target.value)}
                placeholder="00000000-0000-4000-8000-000000000000"
                className="mt-1 block min-h-[44px] w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </label>
            <label className="text-sm font-medium text-slate-800">
              Review Notes
              <input
                type="text"
                value={reviewNotes}
                onChange={(e) => setReviewNotes(e.target.value)}
                className="mt-1 block min-h-[44px] w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </label>
          </div>
          <div className="flex flex-wrap gap-3">
            <Button
              disabled={!targetUserId.trim()}
              onClick={() => void handleVerifyDecision('VERIFIED')}
            >
              {t('coordinator.approveAction')}
            </Button>
            <Button
              variant="danger"
              disabled={!targetUserId.trim()}
              onClick={() => void handleVerifyDecision('REJECTED')}
            >
              {t('coordinator.rejectAction')}
            </Button>
            <Button
              variant="secondary"
              disabled={!targetUserId.trim()}
              onClick={() => void handleVerifyDecision('SUSPENDED')}
            >
              Suspend Volunteer
            </Button>
          </div>
          {verifyResult && (
            <AlertBanner
              tone="info"
              title={t('coordinator.verifyHeading')}
              description={`${verifyResult.fullName}: ${verifyResult.verificationStatus}`}
            />
          )}
          {verifyError && (
            <AlertBanner
              tone="error"
              title={t('coordinator.verifyHeading')}
              description={verifyError}
            />
          )}
        </div>
      )}
    </section>
  );
}
