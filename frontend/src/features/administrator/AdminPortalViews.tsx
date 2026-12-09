import React, { useCallback, useEffect, useState } from 'react';
import {
  DEFAULT_ROLE_PERMISSIONS,
  PERMISSION_CODES,
  PERMISSION_DEFINITIONS,
  PRIMARY_ROLES,
  type AdminUserSummary,
  type AuditLogItem,
  type DlqJobSummary,
  type HealthResponse
} from '@orbitra/shared';
import { apiRequest } from '../../api/client.js';
import { useAuth } from '../../auth/AuthContext.js';
import { AlertBanner } from '../../components/AlertBanner.js';
import { Button } from '../../components/Button.js';
import { StatusBadge } from '../../components/StatusBadge.js';
import { DonutChart } from '../../design-system/Charts.js';
import { DataCard } from '../../design-system/DataCard.js';
import { ModalDialog } from '../../design-system/ModalDialog.js';

export function AdminOverviewView({ health }: { health: HealthResponse | null }) {
  const { session } = useAuth();
  const [users, setUsers] = useState<AdminUserSummary[]>([]);
  const [dlqJobs, setDlqJobs] = useState<DlqJobSummary[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogItem[]>([]);
  const [loading, setLoading] = useState(false);

  const loadOverview = useCallback(async () => {
    if (!session) return;
    setLoading(true);
    const [u, d, a] = await Promise.allSettled([
      session.permissions.includes(PERMISSION_CODES.ADMIN_USERS_MANAGE)
        ? apiRequest<{ items?: AdminUserSummary[] }>('/admin/users?limit=100')
        : Promise.resolve({ items: [] }),
      session.permissions.includes(PERMISSION_CODES.ADMIN_AUDIT_READ)
        ? apiRequest<{ items?: DlqJobSummary[] }>('/admin/jobs/dlq?limit=50')
        : Promise.resolve({ items: [] }),
      session.permissions.includes(PERMISSION_CODES.ADMIN_AUDIT_READ)
        ? apiRequest<{ items?: AuditLogItem[] }>('/admin/audit-logs?limit=25')
        : Promise.resolve({ items: [] })
    ]);
    if (u.status === 'fulfilled') setUsers(u.value.items ?? []);
    if (d.status === 'fulfilled') setDlqJobs(d.value.items ?? []);
    if (a.status === 'fulfilled') setAuditLogs(a.value.items ?? []);
    setLoading(false);
  }, [session]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const roleCounts = PRIMARY_ROLES.map((role) => ({
    role,
    count: users.filter((u) => u.role === role).length
  }));

  const activeUsers = users.filter((u) => u.accountStatus === 'ACTIVE').length;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-bold text-slate-900">Platform Governance Overview</h3>
          <p className="text-xs text-slate-600">
            User distribution, worker health, dead-letter queue &amp; audit trail status
          </p>
        </div>
        <Button type="button" variant="secondary" onClick={() => void loadOverview()} disabled={loading}>
          {loading ? 'Refreshing...' : 'Refresh Overview'}
        </Button>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <DataCard
          label="Total Managed Users"
          value={users.length}
          sublabel={`${activeUsers} active accounts`}
          accent="indigo"
        />
        <DataCard
          label="Background Worker"
          value={health?.checks.worker ?? 'UNKNOWN'}
          sublabel={`Database: ${health?.checks.database ?? 'UNKNOWN'}`}
          accent={health?.checks.worker === 'OK' ? 'emerald' : 'amber'}
        />
        <DataCard
          label="Dead-Letter Jobs (DLQ)"
          value={dlqJobs.length}
          sublabel="Failed background jobs"
          accent={dlqJobs.length === 0 ? 'emerald' : 'rose'}
        />
        <DataCard
          label="Recent Audit Events"
          value={auditLogs.length}
          sublabel="Immutable append-only log"
          accent="blue"
        />
      </div>

      <div className="grid gap-5 xl:grid-cols-2">
        <DonutChart
          title="User Distribution by Primary Role"
          loading={loading}
          data={[
            { label: 'Citizen', value: roleCounts.find((r) => r.role === 'CITIZEN')?.count ?? 0, color: '#64748b' },
            { label: 'Volunteer', value: roleCounts.find((r) => r.role === 'VOLUNTEER')?.count ?? 0, color: '#10b981' },
            { label: 'Field Responder', value: roleCounts.find((r) => r.role === 'FIELD_RESPONDER')?.count ?? 0, color: '#f59e0b' },
            { label: 'Coordinator', value: roleCounts.find((r) => r.role === 'COORDINATOR')?.count ?? 0, color: '#2563eb' },
            { label: 'Administrator', value: roleCounts.find((r) => r.role === 'ADMINISTRATOR')?.count ?? 0, color: '#6366f1' }
          ]}
        />

        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <h3 className="text-sm font-bold text-slate-900">Locked MVP Safety Guardrails</h3>
          <ul className="mt-3 space-y-2 text-xs text-slate-700">
            <li className="flex items-center justify-between rounded-lg bg-slate-50 p-2.5">
              <span>AI Processing (`AI_ENABLED`)</span>
              <StatusBadge variant="OK" label="false (Deterministic)" />
            </li>
            <li className="flex items-center justify-between rounded-lg bg-slate-50 p-2.5">
              <span>SMS Delivery (`SMS_ENABLED`)</span>
              <StatusBadge variant="DEGRADED" label="false (TRAI DLT Pending)" />
            </li>
            <li className="flex items-center justify-between rounded-lg bg-slate-50 p-2.5">
              <span>External Auto-Publish (`EXTERNAL_ALERT_AUTO_PUBLISH`)</span>
              <StatusBadge variant="OK" label="false (DEC-06 Locked)" />
            </li>
          </ul>
        </section>
      </div>
    </div>
  );
}

export function AdminRolesGovernanceView() {
  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
      <div>
        <h3 className="text-base font-bold text-slate-900">
          Authoritative 5-Role / 36-Permission Governance Matrix
        </h3>
        <p className="text-xs text-slate-600">
          Read-only view synchronized from `@orbitra/shared` (`DEC-10`, Option B RBAC). No parallel
          permission model exists.
        </p>
      </div>

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {PRIMARY_ROLES.map((role) => {
          const perms = DEFAULT_ROLE_PERMISSIONS[role];
          return (
            <div key={role} className="rounded-xl border border-slate-200 bg-slate-50 p-4">
              <div className="flex items-center justify-between">
                <h4 className="text-sm font-bold text-slate-900">{role}</h4>
                <span className="rounded-full bg-slate-200 px-2.5 py-0.5 text-xs font-bold text-slate-800">
                  {perms.length} perms
                </span>
              </div>
              <ul className="mt-3 max-h-48 space-y-1 overflow-y-auto text-xs text-slate-700">
                {perms.map((code) => (
                  <li key={code} className="font-mono text-[11px]">
                    • {code}
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
      </div>

      <div>
        <h4 className="mb-2 text-xs font-bold uppercase tracking-wider text-slate-500">
          All {PERMISSION_DEFINITIONS.length} Permission Definitions
        </h4>
        <div className="max-h-64 overflow-y-auto rounded-lg border border-slate-200">
          <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
            <thead className="bg-slate-50 font-semibold text-slate-700">
              <tr>
                <th className="px-3 py-2">Code</th>
                <th className="px-3 py-2">Module</th>
                <th className="px-3 py-2">Description</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {PERMISSION_DEFINITIONS.map((p) => (
                <tr key={p.code}>
                  <td className="px-3 py-1.5 font-mono font-semibold text-slate-900">{p.code}</td>
                  <td className="px-3 py-1.5 text-slate-600">{p.module}</td>
                  <td className="px-3 py-1.5 text-slate-700">{p.description}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}

export function AdminAuditExplorerView() {
  const { session } = useAuth();
  const [logs, setLogs] = useState<AuditLogItem[]>([]);
  const [search, setSearch] = useState('');
  const [selectedLog, setSelectedLog] = useState<AuditLogItem | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const loadLogs = useCallback(async () => {
    if (!session || !session.permissions.includes(PERMISSION_CODES.ADMIN_AUDIT_READ)) return;
    setLoading(true);
    setErr(null);
    try {
      const res = await apiRequest<{ items?: AuditLogItem[] }>('/admin/audit-logs?limit=100');
      setLogs(res.items ?? []);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Unable to load audit logs.');
    } finally {
      setLoading(false);
    }
  }, [session]);

  useEffect(() => {
    void loadLogs();
  }, [loadLogs]);

  const filtered = logs.filter((item) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      item.actionCode.toLowerCase().includes(q) ||
      item.actorRole.toLowerCase().includes(q) ||
      (item.actorUserId ?? '').toLowerCase().includes(q)
    );
  });

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-bold text-slate-900">Immutable Audit Log Explorer</h3>
          <p className="text-xs text-slate-600">
            Read-only append-only audit records (Zero PII, non-editable)
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <input
            type="search"
            aria-label="Filter audit logs"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter by event or role..."
            className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
          />
          <Button type="button" variant="secondary" onClick={() => void loadLogs()} disabled={loading}>
            {loading ? 'Loading...' : 'Refresh'}
          </Button>
        </div>
      </div>

      {err && <AlertBanner tone="error" title="Audit Explorer" description={err} />}

      <div className="overflow-x-auto rounded-lg border border-slate-200">
        <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
          <thead className="bg-slate-50 font-semibold text-slate-700">
            <tr>
              <th className="px-3 py-2">Timestamp</th>
              <th className="px-3 py-2">Event Type</th>
              <th className="px-3 py-2">Actor Role</th>
              <th className="px-3 py-2">Details</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 bg-white">
            {filtered.map((item) => (
              <tr key={item.id}>
                <td className="whitespace-nowrap px-3 py-2 font-mono text-[11px] text-slate-600">
                  {new Date(item.recordedAt).toLocaleString()}
                </td>
                <td className="px-3 py-2 font-semibold text-slate-900">{item.actionCode}</td>
                <td className="px-3 py-2 text-slate-700">{item.actorRole}</td>
                <td className="px-3 py-2">
                  <button
                    type="button"
                    onClick={() => setSelectedLog(item)}
                    className="font-semibold text-blue-700 hover:underline"
                  >
                    Inspect
                  </button>
                </td>
              </tr>
            ))}
            {filtered.length === 0 && (
              <tr>
                <td colSpan={4} className="px-3 py-4 text-center text-slate-500">
                  No audit events match the current filter.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <ModalDialog
        open={Boolean(selectedLog)}
        title={`Audit Event: ${selectedLog?.actionCode ?? ''}`}
        onClose={() => setSelectedLog(null)}
      >
        {selectedLog && (
          <pre className="overflow-x-auto rounded-lg bg-slate-950 p-4 text-xs text-emerald-300">
            {JSON.stringify(selectedLog, null, 2)}
          </pre>
        )}
      </ModalDialog>
    </section>
  );
}
