import React, { useCallback, useEffect, useState } from 'react';
import {
  PERMISSION_CODES,
  PRIMARY_ROLES,
  type AdminCitizenRecoveryIssueResponse,
  type AdminCitizenRecoveryItem,
  type AdminUserCreateResponse,
  type AdminUserSummary,
  type AuditLogItem,
  type DlqJobSummary,
  type PrimaryRole,
  type RegionAssignmentItem,
  type RegionSummary,
  type SimulationPurgeResponse,
  type SystemConfigResponse
} from '@orbitra/shared';
import { apiRequest, ApiRequestError } from '../api/client.js';
import { useAuth } from '../auth/AuthContext.js';
import { useI18n } from '../i18n/I18nProvider.js';
import { AlertBanner } from './AlertBanner.js';
import { Button } from './Button.js';
import { StatusBadge } from './StatusBadge.js';

export interface AdminGovernancePanelProps {
  selectedRegionId: string;
}

export function AdminGovernancePanel({ selectedRegionId }: AdminGovernancePanelProps) {
  const { t } = useI18n();
  const { session } = useAuth();

  const [users, setUsers] = useState<AdminUserSummary[]>([]);
  const [recoveryRequests, setRecoveryRequests] = useState<AdminCitizenRecoveryItem[]>([]);
  const [issuedRecovery, setIssuedRecovery] = useState<AdminCitizenRecoveryIssueResponse | null>(null);
  const [recoveryMethod, setRecoveryMethod] = useState('IN_PERSON_OR_HELPDESK');
  const [recoveryNotes, setRecoveryNotes] = useState('');
  const [assignments, setAssignments] = useState<RegionAssignmentItem[]>([]);
  const [regions, setRegions] = useState<RegionSummary[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogItem[]>([]);
  const [dlqJobs, setDlqJobs] = useState<DlqJobSummary[]>([]);
  const [sysConfig, setSysConfig] = useState<SystemConfigResponse | null>(null);
  const [purgePreview, setPurgePreview] = useState<SimulationPurgeResponse | null>(null);

  const [newEmail, setNewEmail] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newFullName, setNewFullName] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newRole, setNewRole] = useState<PrimaryRole>('COORDINATOR');
  const [userSearch, setUserSearch] = useState('');

  const [assignUserId, setAssignUserId] = useState('');
  const [assignRegionId, setAssignRegionId] = useState(selectedRegionId);

  const [staleHours, setStaleHours] = useState(6);
  const [retentionDays, setRetentionDays] = useState(90);
  const [purgePhrase, setPurgePhrase] = useState('');

  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);

  const canManageUsers = Boolean(session?.permissions.includes(PERMISSION_CODES.ADMIN_USERS_MANAGE));
  const canManageRegions = Boolean(session?.permissions.includes(PERMISSION_CODES.ADMIN_REGIONS_MANAGE));
  const canReadAudit = Boolean(session?.permissions.includes(PERMISSION_CODES.ADMIN_AUDIT_READ));
  const canManageSystem = Boolean(session?.permissions.includes(PERMISSION_CODES.ADMIN_SYSTEM_MANAGE));

  useEffect(() => {
    if (selectedRegionId && !assignRegionId) {
      setAssignRegionId(selectedRegionId);
    }
  }, [selectedRegionId, assignRegionId]);

  const loadGovernance = useCallback(async () => {
    if (!session || (!canManageUsers && !canManageRegions && !canReadAudit && !canManageSystem)) {
      return;
    }
    setErrorMsg(null);
    try {
      if (canManageUsers) {
        const [uRes, recRes] = await Promise.all([
          apiRequest<{ items: AdminUserSummary[] }>('/admin/users'),
          apiRequest<{ items: AdminCitizenRecoveryItem[] }>('/admin/citizens/recovery-requests')
        ]);
        setUsers(uRes.items ?? []);
        setRecoveryRequests(recRes.items ?? []);
      }
      if (canManageRegions) {
        const [rRes, regRes] = await Promise.all([
          apiRequest<{ items: RegionAssignmentItem[] }>('/admin/regions/assignments'),
          apiRequest<{ items: RegionSummary[] }>('/regions').catch(() => ({ items: [] as RegionSummary[] }))
        ]);
        setAssignments(rRes.items ?? []);
        setRegions(regRes.items ?? []);
      }
      if (canReadAudit) {
        const aRes = await apiRequest<{ items: AuditLogItem[] }>('/admin/audit-logs?limit=25');
        setAuditLogs(aRes.items ?? []);
      }
      if (canManageSystem) {
        const [dRes, cRes] = await Promise.all([
          apiRequest<{ items: DlqJobSummary[] }>('/admin/jobs/dlq?limit=25'),
          apiRequest<SystemConfigResponse>('/admin/config')
        ]);
        setDlqJobs(dRes.items ?? []);
        setSysConfig(cRes);
        setStaleHours(cRes.shelterStaleHours);
        setRetentionDays(cRes.piiRetentionDays);
      }
    } catch (err) {
      setErrorMsg(err instanceof ApiRequestError ? `${err.code}: ${err.message}` : 'Governance load failed.');
    }
  }, [session, canManageUsers, canManageRegions, canReadAudit, canManageSystem]);

  useEffect(() => {
    void loadGovernance();
  }, [loadGovernance]);

  if (!session || (!canManageUsers && !canManageRegions && !canReadAudit && !canManageSystem)) {
    return null;
  }

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErrorMsg(null);
    setActionMsg(null);
    try {
      const res = await apiRequest<AdminUserCreateResponse>('/admin/users', {
        method: 'POST',
        csrfToken: session.csrfToken,
        body: {
          ...(newEmail.trim() ? { email: newEmail.trim() } : {}),
          ...(newPhone.trim() ? { phone: newPhone.trim() } : {}),
          fullName: newFullName.trim(),
          password: newPassword,
          role: newRole,
          regionIds: assignRegionId ? [assignRegionId] : []
        }
      });
      setActionMsg(
        `Provisioned ${res.user.fullName} (${res.user.role}, UUID: ${res.user.id}, sessionCreated=${String(res.sessionCreated)}).`
      );
      setNewEmail('');
      setNewPhone('');
      setNewFullName('');
      setNewPassword('');
      await loadGovernance();
    } catch (err) {
      setErrorMsg(err instanceof ApiRequestError ? `${err.code}: ${err.message}` : 'User creation failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleUserStatus = async (u: AdminUserSummary) => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const nextStatus = u.accountStatus === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE';
      await apiRequest<AdminUserSummary>(`/admin/users/${u.id}`, {
        method: 'PATCH',
        csrfToken: session.csrfToken,
        body: { accountStatus: nextStatus }
      });
      setActionMsg(`User ${u.fullName} updated to ${nextStatus}.`);
      await loadGovernance();
    } catch (err) {
      setErrorMsg(err instanceof ApiRequestError ? `${err.code}: ${err.message}` : 'User update failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleIssueRecoveryToken = async (userId: string) => {
    if (recoveryNotes.trim().length < 5) {
      setErrorMsg('Provide at least 5 characters in verification notes before issuing a Citizen recovery token.');
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    setIssuedRecovery(null);
    try {
      const res = await apiRequest<AdminCitizenRecoveryIssueResponse>(
        `/admin/citizens/${userId}/recovery-token`,
        {
          method: 'POST',
          csrfToken: session!.csrfToken,
          body: {
            verificationMethod: recoveryMethod.trim() || 'IN_PERSON_OR_HELPDESK',
            verificationNotes: recoveryNotes.trim(),
            requirePasswordChangeOnNextLogin: true
          }
        }
      );
      setIssuedRecovery(res);
      setRecoveryNotes('');
      setActionMsg(`Single-use recovery token issued for Citizen ${userId}. Hand off securely.`);
      await loadGovernance();
    } catch (err) {
      setErrorMsg(
        err instanceof ApiRequestError ? `${err.code}: ${err.message}` : 'Failed to issue recovery token.'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleAssignRegion = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErrorMsg(null);
    try {
      await apiRequest<RegionAssignmentItem>('/admin/regions/assignments', {
        method: 'POST',
        csrfToken: session.csrfToken,
        body: { userId: assignUserId.trim(), regionId: assignRegionId.trim() }
      });
      setActionMsg('Regional scope assignment recorded.');
      setAssignUserId('');
      await loadGovernance();
    } catch (err) {
      setErrorMsg(err instanceof ApiRequestError ? `${err.code}: ${err.message}` : 'Region assignment failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErrorMsg(null);
    try {
      const updated = await apiRequest<SystemConfigResponse>('/admin/config', {
        method: 'PATCH',
        csrfToken: session.csrfToken,
        body: { shelterStaleHours: staleHours, piiRetentionDays: retentionDays }
      });
      setSysConfig(updated);
      setActionMsg('Platform configuration updated (AI=false, SMS=false locked).');
    } catch (err) {
      setErrorMsg(err instanceof ApiRequestError ? `${err.code}: ${err.message}` : 'Config update failed.');
    } finally {
      setBusy(false);
    }
  };

  const handlePurge = async (dryRun: boolean) => {
    setBusy(true);
    setErrorMsg(null);
    setActionMsg(null);
    try {
      const key = crypto.randomUUID();
      const body = dryRun
        ? { dryRun: true, regionId: null }
        : { dryRun: false, confirmationPhrase: purgePhrase.trim(), regionId: null };
      const res = await apiRequest<SimulationPurgeResponse>('/admin/simulated-data/purge', {
        method: 'POST',
        csrfToken: session.csrfToken,
        headers: { 'Idempotency-Key': key },
        body
      });
      setPurgePreview(res);
      setActionMsg(
        dryRun
          ? `Dry run complete: ${res.totalSimulatedRowsAffected} simulated rows targeted, 0 real rows.`
          : `Purged ${res.totalSimulatedRowsAffected} simulated rows (real rows affected: ${res.realOperationalRowsAffected}).`
      );
      if (!dryRun) setPurgePhrase('');
    } catch (err) {
      setErrorMsg(err instanceof ApiRequestError ? `${err.code}: ${err.message}` : 'Simulated purge failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      aria-labelledby="admin-heading"
      className="rounded-xl border border-purple-200 bg-white p-5 shadow-sm space-y-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="admin-heading" className="text-lg font-bold text-slate-900">
          {t('admin.heading')}
        </h2>
        <Button variant="secondary" disabled={busy} onClick={() => void loadGovernance()}>
          Refresh Governance
        </Button>
      </div>

      {errorMsg ? <AlertBanner tone="warning" title={t('admin.heading')} description={errorMsg} /> : null}
      {actionMsg ? <AlertBanner tone="info" title={t('status.serverConfirmed')} description={actionMsg} /> : null}

      {canManageUsers ? (
        <div className="space-y-3 border-t border-slate-100 pt-3 text-xs">
          <h3 className="text-sm font-bold text-slate-900">
            {t('admin.usersHeading')} ({users.length})
          </h3>
          <form onSubmit={(e) => void handleCreateUser(e)} className="grid gap-2 sm:grid-cols-5">
            <input
              type="email"
              value={newEmail}
              onChange={(e) => setNewEmail(e.target.value)}
              placeholder="Staff / coordinator email"
              className="min-h-[38px] rounded border border-slate-300 px-2"
              required={!newPhone.trim()}
            />
            <input
              type="tel"
              value={newPhone}
              onChange={(e) => setNewPhone(e.target.value)}
              placeholder="Phone (optional)"
              className="min-h-[38px] rounded border border-slate-300 px-2"
            />
            <input
              type="text"
              value={newFullName}
              onChange={(e) => setNewFullName(e.target.value)}
              placeholder="Full name"
              className="min-h-[38px] rounded border border-slate-300 px-2"
              required
            />
            <input
              type="password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="Password (>=12 chars)"
              minLength={12}
              className="min-h-[38px] rounded border border-slate-300 px-2"
              required
            />
            <select
              aria-label="New Account Role"
              value={newRole}
              onChange={(e) => setNewRole(e.target.value as PrimaryRole)}
              className="min-h-[38px] rounded border border-slate-300 bg-white px-2"
            >
              {PRIMARY_ROLES.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
            <div className="sm:col-span-5">
              <Button type="submit" disabled={busy}>
                Provision User (No Auto-Session)
              </Button>
            </div>
          </form>
          <input
            type="search"
            value={userSearch}
            onChange={(e) => setUserSearch(e.target.value)}
            placeholder="Filter users by name, email, role, or UUID..."
            className="min-h-[36px] w-full rounded border border-slate-300 px-2.5 text-xs"
          />
          <ul className="max-h-72 space-y-1.5 overflow-y-auto">
            {users
              .filter((u) => {
                const q = userSearch.trim().toLowerCase();
                if (!q) return true;
                return (
                  u.fullName.toLowerCase().includes(q) ||
                  (u.email ?? '').toLowerCase().includes(q) ||
                  (u.phone ?? '').toLowerCase().includes(q) ||
                  u.role.toLowerCase().includes(q) ||
                  u.id.toLowerCase().includes(q)
                );
              })
              .map((u) => (
              <li key={u.id} className="flex flex-wrap items-center justify-between gap-2 rounded border border-slate-200 p-2">
                <div>
                  <span>
                    <span className="font-semibold">{u.fullName}</span> ({u.role}) • {u.email ?? u.phone}
                  </span>
                  <div className="font-mono text-[11px] text-slate-500">UUID: {u.id}</div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {canManageRegions ? (
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={busy}
                      onClick={() => setAssignUserId(u.id)}
                    >
                      Use for Region
                    </Button>
                  ) : null}
                  <StatusBadge variant={u.accountStatus === 'ACTIVE' ? 'OK' : 'LOCAL_ONLY'} label={u.accountStatus} />
                  <Button variant="secondary" disabled={busy} onClick={() => void handleToggleUserStatus(u)}>
                    {u.accountStatus === 'ACTIVE' ? 'Suspend' : 'Reactivate'}
                  </Button>
                </div>
              </li>
            ))}
          </ul>

          <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2">
            <h4 className="font-bold text-slate-900">
              Admin-Assisted Citizen Account Recovery ({recoveryRequests.length})
            </h4>
            <div className="grid gap-2 sm:grid-cols-2">
              <input
                type="text"
                value={recoveryMethod}
                onChange={(e) => setRecoveryMethod(e.target.value)}
                placeholder="Verification method (e.g., IN_PERSON_ID_CHECK)"
                className="min-h-[36px] rounded border border-slate-300 bg-white px-2"
              />
              <input
                type="text"
                value={recoveryNotes}
                onChange={(e) => setRecoveryNotes(e.target.value)}
                placeholder="Verification notes (required before issuing token)"
                className="min-h-[36px] rounded border border-slate-300 bg-white px-2"
              />
            </div>
            {issuedRecovery ? (
              <div className="rounded border border-emerald-300 bg-emerald-50 p-2 font-mono text-[11px] text-emerald-950">
                Token for {issuedRecovery.userId}: <strong>{issuedRecovery.recoveryToken}</strong> (expires{' '}
                {new Date(issuedRecovery.expiresAt).toLocaleString()})
              </div>
            ) : null}
            {recoveryRequests.length === 0 ? (
              <p className="text-slate-600">No citizen recovery requests logged.</p>
            ) : (
              <ul className="space-y-1">
                {recoveryRequests.map((reqItem) => (
                  <li
                    key={reqItem.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded border border-slate-200 bg-white p-2"
                  >
                    <span>
                      <strong>{reqItem.fullName}</strong> ({reqItem.phone ?? reqItem.email ?? reqItem.userId}) •{' '}
                      {reqItem.status}
                    </span>
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={busy}
                      onClick={() => void handleIssueRecoveryToken(reqItem.userId)}
                    >
                      Issue Single-Use Token
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      ) : null}

      {canManageRegions ? (
        <form onSubmit={(e) => void handleAssignRegion(e)} className="space-y-2 border-t border-slate-100 pt-3 text-xs">
          <h3 className="text-sm font-bold text-slate-900">Regional Scope Assignments ({assignments.length})</h3>
          {users.length > 0 || regions.length > 0 ? (
            <div className="grid gap-2 sm:grid-cols-2">
              {users.length > 0 ? (
                <select
                  aria-label="Select User for Region Assignment"
                  value={users.some((u) => u.id === assignUserId) ? assignUserId : ''}
                  onChange={(e) => setAssignUserId(e.target.value)}
                  className="min-h-[38px] rounded border border-slate-300 bg-white px-2"
                >
                  <option value="">-- Pick User by Name (Optional) --</option>
                  {users.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.fullName} ({u.role})
                    </option>
                  ))}
                </select>
              ) : null}
              {regions.length > 0 ? (
                <select
                  aria-label="Select Region for Assignment"
                  value={regions.some((r) => r.id === assignRegionId) ? assignRegionId : ''}
                  onChange={(e) => setAssignRegionId(e.target.value)}
                  className="min-h-[38px] rounded border border-slate-300 bg-white px-2"
                >
                  <option value="">-- Pick Region by Name --</option>
                  {regions.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.nameEn} ({r.code})
                    </option>
                  ))}
                </select>
              ) : null}
            </div>
          ) : null}
          <div className="grid gap-2 sm:grid-cols-3">
            <input
              type="text"
              value={assignUserId}
              onChange={(e) => setAssignUserId(e.target.value)}
              placeholder="User UUID"
              className="min-h-[38px] rounded border border-slate-300 px-2 font-mono"
              required
            />
            <input
              type="text"
              value={assignRegionId}
              onChange={(e) => setAssignRegionId(e.target.value)}
              placeholder="Region UUID"
              className="min-h-[38px] rounded border border-slate-300 px-2 font-mono"
              required
            />
            <Button type="submit" variant="secondary" disabled={busy}>
              Assign Region Scope
            </Button>
          </div>
        </form>
      ) : null}

      {canReadAudit ? (
        <div className="space-y-2 border-t border-slate-100 pt-3 text-xs">
          <h3 className="text-sm font-bold text-slate-900">
            {t('admin.auditLogsHeading')} ({auditLogs.length})
          </h3>
          <ul className="space-y-1 max-h-44 overflow-auto">
            {auditLogs.map((a) => (
              <li key={a.id} className="rounded border border-slate-100 bg-slate-50 px-2 py-1 font-mono text-[11px]">
                #{a.id} {a.actionCode} ({a.actorRole}) • {a.aggregateType}:{a.aggregateId.slice(0, 8)}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {canManageSystem ? (
        <div className="grid gap-4 sm:grid-cols-2 border-t border-slate-100 pt-3 text-xs">
          <form onSubmit={(e) => void handleSaveConfig(e)} className="rounded border border-slate-200 p-3 space-y-2">
            <h3 className="font-bold text-slate-900">{t('admin.configHeading')}</h3>
            {sysConfig ? (
              <p className="text-slate-600">
                AI_ENABLED={String(sysConfig.aiEnabled)} • SMS_ENABLED={String(sysConfig.smsEnabled)}
              </p>
            ) : null}
            <label className="block">
              Shelter Stale Hours (1-72)
              <input
                type="number"
                min={1}
                max={72}
                value={staleHours}
                onChange={(e) => setStaleHours(Number(e.target.value) || 6)}
                className="mt-1 min-h-[36px] w-full rounded border border-slate-300 px-2"
              />
            </label>
            <label className="block">
              PII Retention Days (30-3650)
              <input
                type="number"
                min={30}
                max={3650}
                value={retentionDays}
                onChange={(e) => setRetentionDays(Number(e.target.value) || 90)}
                className="mt-1 min-h-[36px] w-full rounded border border-slate-300 px-2"
              />
            </label>
            <Button type="submit" variant="secondary" disabled={busy}>
              Save Config
            </Button>
          </form>

          <div className="rounded border border-amber-300 bg-amber-50 p-3 space-y-2">
            <h3 className="font-bold text-amber-950">{t('admin.purgeHeading')} (OA-09)</h3>
            <p className="text-amber-900">Real operational records remain strictly untouched (0 rows).</p>
            <input
              type="text"
              value={purgePhrase}
              onChange={(e) => setPurgePhrase(e.target.value)}
              placeholder="Type PURGE SIMULATED DATA to execute"
              className="min-h-[36px] w-full rounded border border-amber-300 bg-white px-2 font-mono"
            />
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="secondary" disabled={busy} onClick={() => void handlePurge(true)}>
                Dry Run Purge
              </Button>
              <Button
                type="button"
                disabled={busy || purgePhrase.trim() !== 'PURGE SIMULATED DATA'}
                onClick={() => void handlePurge(false)}
              >
                Execute Simulated Purge
              </Button>
            </div>
            {purgePreview ? (
              <p className="font-mono text-[11px] text-amber-950">
                Simulated affected: {purgePreview.totalSimulatedRowsAffected} • Real affected:{' '}
                {purgePreview.realOperationalRowsAffected}
              </p>
            ) : null}
          </div>

          <div className="sm:col-span-2 space-y-1">
            <h3 className="font-bold text-slate-900">
              {t('admin.dlqHeading')} ({dlqJobs.length})
            </h3>
            {dlqJobs.length === 0 ? (
              <p className="text-slate-600">No dead-letter or failed jobs.</p>
            ) : (
              <ul className="space-y-1">
                {dlqJobs.map((j) => (
                  <li key={j.id} className="rounded border border-slate-200 p-2 font-mono text-[11px]">
                    [{j.status}] {j.jobType} (attempts {j.attempts}/{j.maxAttempts}) —{' '}
                    {j.lastErrorRedacted ?? 'No error'}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      ) : null}
    </section>
  );
}

export default AdminGovernancePanel;
