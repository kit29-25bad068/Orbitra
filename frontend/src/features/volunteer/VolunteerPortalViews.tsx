import React, { useCallback, useEffect, useState } from 'react';
import {
  PERMISSION_CODES,
  type AssignmentSummary,
  type VolunteerOpportunityItem,
  type VolunteerProfileResponse
} from '@orbitra/shared';
import type { PageRoute } from '../../app/routes.js';
import { apiRequest, ApiRequestError } from '../../api/client.js';
import { useAuth } from '../../auth/AuthContext.js';
import { AlertBanner } from '../../components/AlertBanner.js';
import { Button } from '../../components/Button.js';
import { NotificationsPanel } from '../../components/NotificationsPanel.js';
import { ResponderTasksPanel } from '../../components/ResponderTasksPanel.js';
import { StatusBadge } from '../../components/StatusBadge.js';
import { DataCard } from '../../design-system/DataCard.js';

export interface VolunteerDashboardViewProps {
  selectedRegionId: string;
  onNavigate: (route: PageRoute) => void;
  onUnreadCountChange?: (count: number) => void;
}

export function VolunteerDashboardView({
  selectedRegionId,
  onNavigate,
  onUnreadCountChange
}: VolunteerDashboardViewProps) {
  const { session } = useAuth();
  const [profile, setProfile] = useState<VolunteerProfileResponse | null>(null);
  const [opportunities, setOpportunities] = useState<VolunteerOpportunityItem[]>([]);
  const [assignments, setAssignments] = useState<AssignmentSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    if (!session || session.role !== 'VOLUNTEER') return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const prof = await apiRequest<VolunteerProfileResponse>('/volunteers/me');
      setProfile(prof);
      if (prof.verificationStatus === 'VERIFIED') {
        const regId = selectedRegionId || prof.regionId;
        const [oppRes, asnRes] = await Promise.allSettled([
          apiRequest<{ items?: VolunteerOpportunityItem[] }>(
            `/volunteers/opportunities?regionId=${regId}`
          ),
          session.permissions.includes(PERMISSION_CODES.ASSIGNMENTS_EXECUTE_ASSIGNED)
            ? apiRequest<{ items?: AssignmentSummary[] }>('/assignments')
            : Promise.resolve({ items: [] })
        ]);
        if (oppRes.status === 'fulfilled') {
          setOpportunities(oppRes.value.items ?? []);
        }
        if (asnRes.status === 'fulfilled') {
          setAssignments(asnRes.value.items ?? []);
        }
      } else {
        setOpportunities([]);
        setAssignments([]);
      }
    } catch (err) {
      setErrorMsg(
        err instanceof ApiRequestError ? `${err.code}: ${err.message}` : 'Failed to load volunteer workspace.'
      );
    } finally {
      setLoading(false);
    }
  }, [session, selectedRegionId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  if (!session) {
    return (
      <AlertBanner
        tone="warning"
        title="Sign In Required"
        description="Please sign in through the Volunteer Login page to access your volunteer workspace."
      />
    );
  }

  const isVerified = profile?.verificationStatus === 'VERIFIED';
  const profileCompletion = profile
    ? Math.round(
        ((Number(Boolean(profile.fullName)) +
          Number(Boolean(profile.regionId)) +
          Number(profile.skills.length > 0) +
          Number(Boolean(profile.availabilityStatus))) /
          4) *
          100
      )
    : 0;

  return (
    <div className="space-y-5">
      {errorMsg && <AlertBanner tone="error" title="Volunteer Workspace" description={errorMsg} />}

      {!isVerified && profile && (
        <AlertBanner
          tone="warning"
          title={`Verification Status: ${profile.verificationStatus}`}
          description="Operational permissions (task assignments, opportunities, and shelter status updates) remain locked by backend RBAC until a Regional Coordinator verifies your account."
        />
      )}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <DataCard
          label="Verification Status"
          value={profile?.verificationStatus ?? (loading ? '...' : 'N/A')}
          sublabel={isVerified ? 'Eligible for verified operations' : 'Awaiting Coordinator review'}
          accent={isVerified ? 'emerald' : 'amber'}
        />
        <DataCard
          label="Profile Completion"
          value={`${profileCompletion}%`}
          sublabel={`${profile?.skills.length ?? 0} skills listed`}
          accent="blue"
        />
        <DataCard
          label="Availability"
          value={profile?.availabilityStatus ?? 'N/A'}
          sublabel="Manage in Volunteer Profile"
          accent="indigo"
        />
        <DataCard
          label="Active Assignments"
          value={assignments.length}
          sublabel={`${opportunities.length} regional opportunities`}
          accent="slate"
        />
      </div>

      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-slate-900">Operational Eligibility &amp; Quick Actions</h3>
            <p className="text-xs text-slate-600">
              {isVerified
                ? 'Your volunteer credentials are VERIFIED. You may accept regional assignments and update availability.'
                : 'You can update your skills and availability while awaiting verification.'}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="button" onClick={() => onNavigate('/volunteer/profile')}>
              Manage Profile &amp; Availability
            </Button>
            {isVerified && (
              <Button
                type="button"
                variant="secondary"
                onClick={() => onNavigate('/volunteer/tasks')}
              >
                Open Assigned Tasks →
              </Button>
            )}
          </div>
        </div>

        {isVerified && opportunities.length > 0 && (
          <div className="mt-4 space-y-2">
            <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500">
              Regional Opportunities
            </h4>
            <ul className="grid gap-3 md:grid-cols-2">
              {opportunities.map((opp) => (
                <li
                  key={opp.id}
                  className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-slate-900">{opp.title}</span>
                    <StatusBadge variant="OK" label={opp.status} />
                  </div>
                  <p className="mt-1 text-xs text-slate-600">
                    Skills: {opp.requiredSkills.join(', ') || 'General'}
                  </p>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>

      <NotificationsPanel
        {...(onUnreadCountChange ? { onUnreadCountChange } : {})}
      />
    </div>
  );
}

export function VolunteerProfileView() {
  const { session } = useAuth();
  const [profile, setProfile] = useState<VolunteerProfileResponse | null>(null);
  const [skillsInput, setSkillsInput] = useState('');
  const [availability, setAvailability] = useState<'AVAILABLE' | 'UNAVAILABLE'>('AVAILABLE');
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!session || session.role !== 'VOLUNTEER') return;
    void apiRequest<VolunteerProfileResponse>('/volunteers/me')
      .then((prof) => {
        setProfile(prof);
        setSkillsInput(prof.skills.join(', '));
        if (prof.availabilityStatus === 'AVAILABLE' || prof.availabilityStatus === 'UNAVAILABLE') {
          setAvailability(prof.availabilityStatus);
        }
      })
      .catch((e) => {
        setErr(e instanceof Error ? e.message : 'Unable to load profile.');
      });
  }, [session]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!session) return;
    setSaving(true);
    setMsg(null);
    setErr(null);
    try {
      const skills = skillsInput
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const updated = await apiRequest<VolunteerProfileResponse>('/volunteers/me', {
        method: 'PATCH',
        csrfToken: session.csrfToken,
        body: {
          skills: skills.length > 0 ? skills : ['GENERAL_SUPPORT'],
          availabilityStatus: availability
        }
      });
      setProfile(updated);
      setMsg('Profile & availability updated.');
    } catch (error) {
      setErr(error instanceof ApiRequestError ? `${error.code}: ${error.message}` : 'Update failed.');
    } finally {
      setSaving(false);
    }
  };

  if (!session) return null;

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-base font-bold text-slate-900">Volunteer Profile &amp; Availability</h3>
        {profile && (
          <StatusBadge
            variant={profile.verificationStatus === 'VERIFIED' ? 'OK' : 'DEGRADED'}
            label={profile.verificationStatus}
          />
        )}
      </div>

      {msg && <AlertBanner tone="info" title="Saved" description={msg} />}
      {err && <AlertBanner tone="error" title="Error" description={err} />}

      <form onSubmit={handleSave} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="vol-skills" className="block text-xs font-semibold text-slate-700">
              Skills (comma-separated)
            </label>
            <input
              id="vol-skills"
              type="text"
              value={skillsInput}
              onChange={(e) => setSkillsInput(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label htmlFor="vol-availability" className="block text-xs font-semibold text-slate-700">
              Availability Status
            </label>
            <select
              id="vol-availability"
              value={availability}
              onChange={(e) => setAvailability(e.target.value as 'AVAILABLE' | 'UNAVAILABLE')}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            >
              <option value="AVAILABLE">AVAILABLE</option>
              <option value="UNAVAILABLE">UNAVAILABLE</option>
            </select>
          </div>
        </div>
        <Button type="submit" disabled={saving}>
          {saving ? 'Saving...' : 'Save Availability & Skills'}
        </Button>
      </form>
    </section>
  );
}

export function VolunteerTasksAndNotificationsView({
  mode,
  isOnline,
  syncEpoch,
  onResponderOutboxCountChange
}: {
  mode: 'tasks' | 'notifications';
  isOnline: boolean;
  syncEpoch: number;
  onResponderOutboxCountChange: (count: number) => void;
}) {
  const { session } = useAuth();
  if (mode === 'notifications') {
    return <NotificationsPanel />;
  }
  if (session?.role === 'COORDINATOR') {
    return (
      <AlertBanner
        tone="info"
        title="Coordinator Preview Notice"
        description="Field task execution is restricted to assigned FIELD_RESPONDER or VERIFIED VOLUNTEER accounts. Use the Coordinator Portal to dispatch tasks."
      />
    );
  }
  if (!session || session.volunteerVerificationStatus !== 'VERIFIED') {
    return (
      <AlertBanner
        tone="warning"
        title="Verification Required"
        description="Only VERIFIED volunteers can access field task assignments. Your verification status is enforced by the backend."
      />
    );
  }
  return (
    <ResponderTasksPanel
      isOnline={isOnline}
      syncEpoch={syncEpoch}
      onResponderOutboxCountChange={onResponderOutboxCountChange}
    />
  );
}
