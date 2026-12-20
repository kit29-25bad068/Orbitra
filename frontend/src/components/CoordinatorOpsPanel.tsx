import React, { useCallback, useEffect, useState } from 'react';
import {
  ASSIGNMENT_STATUSES,
  INVENTORY_MOVEMENT_TYPES,
  PERMISSION_CODES,
  PHASE7_RESOURCE_CATEGORIES,
  RESOURCE_TYPES,
  type AssignmentSummary,
  type DispatchEligibleStaffItem,
  type IncidentSummary,
  type InventoryItemSummary,
  type InventoryMovementType,
  type ResourceSummary,
  type ResourceType,
  type TeamSummary
} from '@orbitra/shared';
import { apiRequest, ApiRequestError } from '../api/client.js';
import { useAuth } from '../auth/AuthContext.js';
import { useI18n } from '../i18n/I18nProvider.js';
import { AlertBanner } from './AlertBanner.js';
import { Button } from './Button.js';
import { StatusBadge } from './StatusBadge.js';

export interface CoordinatorOpsPanelProps {
  selectedRegionId: string;
}

export function CoordinatorOpsPanel({ selectedRegionId }: CoordinatorOpsPanelProps) {
  const { t } = useI18n();
  const { session } = useAuth();
  const [resources, setResources] = useState<ResourceSummary[]>([]);
  const [teams, setTeams] = useState<TeamSummary[]>([]);
  const [inventory, setInventory] = useState<InventoryItemSummary[]>([]);
  const [assignments, setAssignments] = useState<AssignmentSummary[]>([]);
  const [incidents, setIncidents] = useState<IncidentSummary[]>([]);
  const [eligibleStaff, setEligibleStaff] = useState<DispatchEligibleStaffItem[]>([]);
  const [includeSimulated, setIncludeSimulated] = useState(true);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);

  // Resource form
  const [resName, setResName] = useState('');
  const [resType, setResType] = useState<ResourceType>('BOAT');
  const [resIsSim, setResIsSim] = useState(false);

  // Team form
  const [teamResourceId, setTeamResourceId] = useState('');
  const [teamName, setTeamName] = useState('');
  const [teamLeadId, setTeamLeadId] = useState('');
  const [teamMembersCsv, setTeamMembersCsv] = useState('');
  const [teamIsSim, setTeamIsSim] = useState(false);

  // Inventory item & movement forms
  const [invName, setInvName] = useState('');
  const [invUnit, setInvUnit] = useState('PACKS');
  const [invQty, setInvQty] = useState(10);
  const [invIsSim, setInvIsSim] = useState(false);
  const [moveItemId, setMoveItemId] = useState('');
  const [moveType, setMoveType] = useState<InventoryMovementType>('RESTOCK');
  const [moveOnHand, setMoveOnHand] = useState(5);
  const [moveReserved, setMoveReserved] = useState(0);
  const [moveAssignmentId, setMoveAssignmentId] = useState('');
  const [moveNotes, setMoveNotes] = useState('Coordinator stock adjustment');

  // Assignment dispatch form
  const [asnIncidentId, setAsnIncidentId] = useState('');
  const [asnResourceId, setAsnResourceId] = useState('');
  const [asnMembersCsv, setAsnMembersCsv] = useState('');
  const [asnInstructions, setAsnInstructions] = useState('');
  const [asnIsSim, setAsnIsSim] = useState(false);

  const canManageResources = Boolean(
    session &&
      session.role === 'COORDINATOR' &&
      session.permissions.includes(PERMISSION_CODES.RESOURCES_MANAGE_REGION)
  );
  const canMoveInventory = Boolean(
    session &&
      session.role === 'COORDINATOR' &&
      session.permissions.includes(PERMISSION_CODES.INVENTORY_MOVE_REGION)
  );
  const canDispatch = Boolean(
    session &&
      session.role === 'COORDINATOR' &&
      session.permissions.includes(PERMISSION_CODES.ASSIGNMENTS_DISPATCH)
  );
  const canReadSim = Boolean(session?.permissions.includes(PERMISSION_CODES.SIMULATION_READ));
  const canCreateSim = Boolean(
    session &&
      session.role === 'COORDINATOR' &&
      session.permissions.includes(PERMISSION_CODES.SIMULATION_CREATE)
  );

  const loadAll = useCallback(async () => {
    if (!session || session.role !== 'COORDINATOR') return;
    if (!canManageResources && !canMoveInventory && !canDispatch) return;
    setLoading(true);
    setErrorMsg(null);
    const sim = includeSimulated && canReadSim ? 'true' : 'false';
    try {
      if (canManageResources) {
        const [rRes, tRes] = await Promise.all([
          apiRequest<{ items: ResourceSummary[] }>(`/resources?includeSimulated=${sim}`),
          apiRequest<{ items: TeamSummary[] }>(`/teams?includeSimulated=${sim}`)
        ]);
        setResources(rRes.items ?? []);
        setTeams(tRes.items ?? []);
      }
      if (canMoveInventory) {
        const iRes = await apiRequest<{ items: InventoryItemSummary[] }>(`/inventory?includeSimulated=${sim}`);
        setInventory(iRes.items ?? []);
      }
      if (canDispatch) {
        const [aRes, iRes, sRes] = await Promise.all([
          apiRequest<{ items: AssignmentSummary[] }>(`/assignments?includeSimulated=${sim}`),
          apiRequest<{ items: IncidentSummary[] }>(`/incidents?includeSimulated=${sim}`).catch(() => ({
            items: [] as IncidentSummary[]
          })),
          apiRequest<{ items: DispatchEligibleStaffItem[] }>('/assignments/eligible-staff').catch(() => ({
            items: [] as DispatchEligibleStaffItem[]
          }))
        ]);
        setAssignments(aRes.items ?? []);
        setIncidents(iRes.items ?? []);
        setEligibleStaff((sRes.items ?? []).filter((s) => typeof s.userId === 'string' && s.userId.length > 0));
      }
    } catch (err) {
      setErrorMsg(
        err instanceof ApiRequestError ? `${err.code}: ${err.message}` : 'Failed loading operations.'
      );
    } finally {
      setLoading(false);
    }
  }, [session, includeSimulated, canReadSim, canManageResources, canMoveInventory, canDispatch]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  if (!session || session.role !== 'COORDINATOR' || (!canManageResources && !canMoveInventory && !canDispatch)) {
    return null;
  }

  const effectiveRegionId = selectedRegionId || session.regionIds[0] || '';

  const handleCreateResource = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!effectiveRegionId || resName.trim().length < 2) return;
    const cat =
      PHASE7_RESOURCE_CATEGORIES.find(
        (c) => c.kind === 'REUSABLE_ASSET' && c.resourceType === resType
      ) ?? PHASE7_RESOURCE_CATEGORIES[0];
    setBusy(true);
    setErrorMsg(null);
    setActionMsg(null);
    try {
      const created = await apiRequest<ResourceSummary>('/resources', {
        method: 'POST',
        csrfToken: session.csrfToken,
        body: {
          regionId: effectiveRegionId,
          categoryId: cat.id,
          name: resName.trim(),
          resourceType: resType,
          isSimulated: resIsSim
        }
      });
      setResName('');
      setActionMsg(`Resource "${created.name}" registered (${created.currentStatus}).`);
      await loadAll();
    } catch (err) {
      setErrorMsg(err instanceof ApiRequestError ? `${err.code}: ${err.message}` : 'Resource creation failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateTeam = async (e: React.FormEvent) => {
    e.preventDefault();
    const memberIds = teamMembersCsv
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (!effectiveRegionId || !teamResourceId || !teamLeadId || memberIds.length === 0) return;
    setBusy(true);
    setErrorMsg(null);
    setActionMsg(null);
    try {
      const created = await apiRequest<TeamSummary>('/teams', {
        method: 'POST',
        csrfToken: session.csrfToken,
        body: {
          regionId: effectiveRegionId,
          resourceId: teamResourceId,
          teamName: teamName.trim(),
          teamLeadUserId: teamLeadId.trim(),
          memberUserIds: memberIds,
          isSimulated: teamIsSim
        }
      });
      setTeamName('');
      setActionMsg(`Response team "${created.teamName}" created.`);
      await loadAll();
    } catch (err) {
      setErrorMsg(err instanceof ApiRequestError ? `${err.code}: ${err.message}` : 'Team creation failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateInventoryItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!effectiveRegionId || invName.trim().length < 2) return;
    const cat = PHASE7_RESOURCE_CATEGORIES.find((c) => c.kind === 'CONSUMABLE_SUPPLY')!;
    setBusy(true);
    setErrorMsg(null);
    setActionMsg(null);
    try {
      const created = await apiRequest<InventoryItemSummary>('/inventory/items', {
        method: 'POST',
        csrfToken: session.csrfToken,
        body: {
          regionId: effectiveRegionId,
          categoryId: cat.id,
          itemName: invName.trim(),
          unit: invUnit.trim() || 'UNITS',
          initialQuantityOnHand: invQty,
          isSimulated: invIsSim
        }
      });
      setInvName('');
      setActionMsg(`Inventory "${created.itemName}" added (${created.quantityAvailable} available).`);
      await loadAll();
    } catch (err) {
      setErrorMsg(err instanceof ApiRequestError ? `${err.code}: ${err.message}` : 'Inventory creation failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleRecordMovement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!moveItemId) return;
    setBusy(true);
    setErrorMsg(null);
    setActionMsg(null);
    const idempKey = crypto.randomUUID();
    const base = {
      movementType: moveType,
      inventoryItemId: moveItemId,
      onHandDelta: Number(moveOnHand),
      reservedDelta: Number(moveReserved),
      ...(moveAssignmentId.trim() ? { assignmentId: moveAssignmentId.trim() } : {}),
      ...(moveNotes.trim() ? { notes: moveNotes.trim() } : {})
    };
    try {
      const mv = await apiRequest<{ movementType: string; quantityOnHand: number; quantityAvailable: number }>(
        '/inventory/movements',
        {
          method: 'POST',
          csrfToken: session.csrfToken,
          headers: { 'Idempotency-Key': idempKey },
          body: base
        }
      );
      setActionMsg(
        `Movement ${mv.movementType} applied: onHand=${mv.quantityOnHand}, available=${mv.quantityAvailable}.`
      );
      await loadAll();
    } catch (err) {
      setErrorMsg(err instanceof ApiRequestError ? `${err.code}: ${err.message}` : 'Stock movement failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleDispatchAssignment = async (e: React.FormEvent) => {
    e.preventDefault();
    const memberIds = asnMembersCsv
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (!asnIncidentId.trim() || !asnResourceId.trim() || memberIds.length === 0) return;
    setBusy(true);
    setErrorMsg(null);
    setActionMsg(null);
    try {
      const created = await apiRequest<AssignmentSummary>('/assignments', {
        method: 'POST',
        csrfToken: session.csrfToken,
        body: {
          incidentId: asnIncidentId.trim(),
          resourceId: asnResourceId.trim(),
          instructions: asnInstructions.trim(),
          memberUserIds: memberIds,
          isSimulated: asnIsSim
        }
      });
      setAsnInstructions('');
      setActionMsg(`Assignment ${created.id.slice(0, 8)} dispatched (${created.status}).`);
      await loadAll();
    } catch (err) {
      setErrorMsg(err instanceof ApiRequestError ? `${err.code}: ${err.message}` : 'Assignment dispatch failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleCancelAssignment = async (asn: AssignmentSummary) => {
    setBusy(true);
    setErrorMsg(null);
    setActionMsg(null);
    try {
      const updated = await apiRequest<AssignmentSummary>(`/assignments/${asn.id}/cancel`, {
        method: 'POST',
        csrfToken: session.csrfToken,
        body: { version: asn.version, reason: 'Coordinator cancellation' }
      });
      setActionMsg(`Assignment ${asn.id.slice(0, 8)} ${updated.status}.`);
      await loadAll();
    } catch (err) {
      setErrorMsg(err instanceof ApiRequestError ? `${err.code}: ${err.message}` : 'Cancel failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleResolveConflict = async (assignmentId: string, updateId: string) => {
    setBusy(true);
    setErrorMsg(null);
    setActionMsg(null);
    try {
      const res = await apiRequest<{ fieldUpdateId: string; syncConflictStatus: string }>(
        `/assignments/${assignmentId}/conflict-notes/${updateId}/resolve`,
        {
          method: 'POST',
          csrfToken: session.csrfToken,
          body: {}
        }
      );
      setActionMsg(`Conflict note ${res.fieldUpdateId.slice(0, 8)} marked ${res.syncConflictStatus}.`);
      await loadAll();
    } catch (err) {
      setErrorMsg(err instanceof ApiRequestError ? `${err.code}: ${err.message}` : 'Conflict resolution failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      aria-labelledby="coord-ops-heading"
      className="rounded-xl border border-teal-200 bg-white p-5 shadow-sm space-y-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="coord-ops-heading" className="text-lg font-bold text-slate-900">
          {t('ops.coordinatorHeading')}
        </h2>
        <div className="flex items-center gap-3">
          {loading || busy ? (
            <span className="text-xs font-medium text-teal-700" role="status">
              Syncing...
            </span>
          ) : null}
          {canReadSim ? (
            <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-800">
              <input
                type="checkbox"
                checked={includeSimulated}
                onChange={(e) => setIncludeSimulated(e.target.checked)}
              />
              {t('alerts.includeSimulatedToggle')}
            </label>
          ) : null}
        </div>
      </div>

      {errorMsg ? <AlertBanner tone="warning" title="Operations Console" description={errorMsg} /> : null}
      {actionMsg ? <AlertBanner tone="info" title={t('status.serverConfirmed')} description={actionMsg} /> : null}

      {canManageResources ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <form onSubmit={(e) => void handleCreateResource(e)} className="rounded-lg border border-slate-200 p-3 space-y-2 text-xs">
            <h3 className="font-bold text-slate-900">{t('ops.registerResourceAction')} ({resources.length})</h3>
            <input
              type="text"
              value={resName}
              onChange={(e) => setResName(e.target.value)}
              placeholder="Resource name (e.g. Boat 1)"
              className="min-h-[38px] w-full rounded border border-slate-300 px-2"
              required
            />
            <select
              aria-label="Resource Type"
              value={resType}
              onChange={(e) => setResType(e.target.value as ResourceType)}
              className="min-h-[38px] w-full rounded border border-slate-300 bg-white px-2"
            >
              {RESOURCE_TYPES.map((rt) => (
                <option key={rt} value={rt}>
                  {rt}
                </option>
              ))}
            </select>
            {canCreateSim ? (
              <label className="inline-flex items-center gap-2">
                <input type="checkbox" checked={resIsSim} onChange={(e) => setResIsSim(e.target.checked)} />
                {t('status.simulatedBadge')} Resource
              </label>
            ) : null}
            <div>
              <Button type="submit" disabled={busy}>
                {t('ops.registerResourceAction')}
              </Button>
            </div>
            <ul className="space-y-1 pt-2 border-t border-slate-100">
              {resources.map((r) => (
                <li key={r.id} className="flex items-center justify-between gap-2">
                  <span>
                    {r.isSimulated ? <StatusBadge variant="SIMULATED" label={t('status.simulatedBadge')} /> : null}{' '}
                    <span className="font-mono text-[11px]">{r.id}</span> • {r.name} ({r.resourceType})
                  </span>
                  <StatusBadge variant="SERVER_CONFIRMED" label={r.currentStatus} />
                </li>
              ))}
            </ul>
          </form>

          <form onSubmit={(e) => void handleCreateTeam(e)} className="rounded-lg border border-slate-200 p-3 space-y-2 text-xs">
            <h3 className="font-bold text-slate-900">{t('ops.createTeamAction')} ({teams.length})</h3>
            <input
              type="text"
              value={teamName}
              onChange={(e) => setTeamName(e.target.value)}
              placeholder="Team name"
              className="min-h-[38px] w-full rounded border border-slate-300 px-2"
              required
            />
            {resources.length > 0 ? (
              <select
                aria-label="Pick Backing Resource"
                value={resources.some((r) => r.id === teamResourceId) ? teamResourceId : ''}
                onChange={(e) => setTeamResourceId(e.target.value)}
                className="min-h-[38px] w-full rounded border border-slate-300 bg-white px-2"
              >
                <option value="">-- Select Backing Resource --</option>
                {resources.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name} ({r.resourceType} • {r.currentStatus})
                  </option>
                ))}
              </select>
            ) : null}
            <input
              type="text"
              value={teamResourceId}
              onChange={(e) => setTeamResourceId(e.target.value)}
              placeholder="Backing Resource UUID"
              className="min-h-[38px] w-full rounded border border-slate-300 px-2 font-mono"
              required
            />
            {eligibleStaff.length > 0 ? (
              <select
                aria-label="Pick Team Lead"
                value={eligibleStaff.some((s) => s.userId === teamLeadId) ? teamLeadId : ''}
                onChange={(e) => {
                  const nextLead = e.target.value;
                  setTeamLeadId(nextLead);
                  if (nextLead && !teamMembersCsv.includes(nextLead)) {
                    setTeamMembersCsv((prev) => (prev.trim() ? `${prev}, ${nextLead}` : nextLead));
                  }
                }}
                className="min-h-[38px] w-full rounded border border-slate-300 bg-white px-2"
              >
                <option value="">-- Select Team Lead (Responder / Verified Volunteer) --</option>
                {eligibleStaff.map((s) => (
                  <option key={s.userId} value={s.userId}>
                    {s.fullName} ({s.role})
                  </option>
                ))}
              </select>
            ) : null}
            <input
              type="text"
              value={teamLeadId}
              onChange={(e) => setTeamLeadId(e.target.value)}
              placeholder="Team Lead User UUID"
              className="min-h-[38px] w-full rounded border border-slate-300 px-2 font-mono"
              required
            />
            <input
              type="text"
              value={teamMembersCsv}
              onChange={(e) => setTeamMembersCsv(e.target.value)}
              placeholder="Member User UUIDs (comma-separated)"
              className="min-h-[38px] w-full rounded border border-slate-300 px-2 font-mono"
              required
            />
            {canCreateSim ? (
              <label className="inline-flex items-center gap-2">
                <input type="checkbox" checked={teamIsSim} onChange={(e) => setTeamIsSim(e.target.checked)} />
                {t('status.simulatedBadge')} Team
              </label>
            ) : null}
            <div>
              <Button type="submit" variant="secondary" disabled={busy}>
                {t('ops.createTeamAction')}
              </Button>
            </div>
          </form>
        </div>
      ) : null}

      {canMoveInventory ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <form onSubmit={(e) => void handleCreateInventoryItem(e)} className="rounded-lg border border-slate-200 p-3 space-y-2 text-xs">
            <h3 className="font-bold text-slate-900">{t('ops.createInventoryAction')} ({inventory.length})</h3>
            <input
              type="text"
              value={invName}
              onChange={(e) => setInvName(e.target.value)}
              placeholder="Consumable item name"
              className="min-h-[38px] w-full rounded border border-slate-300 px-2"
              required
            />
            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                value={invUnit}
                onChange={(e) => setInvUnit(e.target.value)}
                placeholder="Unit"
                className="min-h-[38px] rounded border border-slate-300 px-2"
                required
              />
              <input
                type="number"
                min={0}
                value={invQty}
                onChange={(e) => setInvQty(Number(e.target.value) || 0)}
                aria-label="Initial Quantity On Hand"
                className="min-h-[38px] rounded border border-slate-300 px-2"
              />
            </div>
            {canCreateSim ? (
              <label className="inline-flex items-center gap-2">
                <input type="checkbox" checked={invIsSim} onChange={(e) => setInvIsSim(e.target.checked)} />
                {t('status.simulatedBadge')} Stock
              </label>
            ) : null}
            <div>
              <Button type="submit" disabled={busy}>
                {t('ops.createInventoryAction')}
              </Button>
            </div>
            <ul className="space-y-1 pt-2 border-t border-slate-100">
              {inventory.map((it) => (
                <li key={it.id}>
                  {it.isSimulated ? <StatusBadge variant="SIMULATED" label={t('status.simulatedBadge')} /> : null}{' '}
                  <span className="font-semibold">{it.itemName}</span>: OnHand {it.quantityOnHand} | Reserved{' '}
                  {it.quantityReserved} | Avail {it.quantityAvailable} {it.unit}
                </li>
              ))}
            </ul>
          </form>

          <form onSubmit={(e) => void handleRecordMovement(e)} className="rounded-lg border border-slate-200 p-3 space-y-2 text-xs">
            <h3 className="font-bold text-slate-900">{t('ops.recordMovementAction')}</h3>
            <select
              aria-label="Inventory Item"
              value={moveItemId}
              onChange={(e) => setMoveItemId(e.target.value)}
              className="min-h-[38px] w-full rounded border border-slate-300 bg-white px-2"
              required
            >
              <option value="">Select inventory item...</option>
              {inventory.map((it) => (
                <option key={it.id} value={it.id}>
                  {it.itemName} (Avail: {it.quantityAvailable})
                </option>
              ))}
            </select>
            <select
              aria-label="Movement Type"
              value={moveType}
              onChange={(e) => setMoveType(e.target.value as InventoryMovementType)}
              className="min-h-[38px] w-full rounded border border-slate-300 bg-white px-2"
            >
              {INVENTORY_MOVEMENT_TYPES.map((mt) => (
                <option key={mt} value={mt}>
                  {mt}
                </option>
              ))}
            </select>
            <div className="grid grid-cols-2 gap-2">
              <input
                type="number"
                value={moveOnHand}
                onChange={(e) => setMoveOnHand(Number(e.target.value) || 0)}
                aria-label="On-Hand Delta"
                className="min-h-[38px] rounded border border-slate-300 px-2"
              />
              <input
                type="number"
                value={moveReserved}
                onChange={(e) => setMoveReserved(Number(e.target.value) || 0)}
                aria-label="Reserved Delta"
                className="min-h-[38px] rounded border border-slate-300 px-2"
              />
            </div>
            <input
              type="text"
              value={moveAssignmentId}
              onChange={(e) => setMoveAssignmentId(e.target.value)}
              placeholder="Assignment UUID (for RESERVE/RELEASE/DISPATCH)"
              className="min-h-[38px] w-full rounded border border-slate-300 px-2 font-mono"
            />
            <input
              type="text"
              value={moveNotes}
              onChange={(e) => setMoveNotes(e.target.value)}
              placeholder="Movement notes"
              className="min-h-[38px] w-full rounded border border-slate-300 px-2"
            />
            <Button type="submit" variant="secondary" disabled={busy}>
              {t('ops.recordMovementAction')}
            </Button>
          </form>
        </div>
      ) : null}

      {canDispatch ? (
        <div className="space-y-3 border-t border-slate-200 pt-3 text-xs">
          <form onSubmit={(e) => void handleDispatchAssignment(e)} className="rounded-lg border border-slate-200 p-3 space-y-2">
            <h3 className="font-bold text-slate-900">{t('ops.dispatchAssignmentAction')}</h3>
            {incidents.length > 0 || resources.length > 0 ? (
              <div className="grid gap-2 sm:grid-cols-2">
                {incidents.length > 0 ? (
                  <select
                    aria-label="Pick Incident for Dispatch"
                    value={incidents.some((inc) => inc.id === asnIncidentId) ? asnIncidentId : ''}
                    onChange={(e) => setAsnIncidentId(e.target.value)}
                    className="min-h-[38px] rounded border border-slate-300 bg-white px-2"
                  >
                    <option value="">-- Select Incident --</option>
                    {incidents
                      .filter((inc) => inc.status !== 'CLOSED' && inc.status !== 'INVALID' && inc.status !== 'DUPLICATE_CLOSED')
                      .map((inc) => (
                        <option key={inc.id} value={inc.id}>
                          {inc.incidentCode} • {inc.title} ({inc.status})
                        </option>
                      ))}
                  </select>
                ) : null}
                {resources.length > 0 ? (
                  <select
                    aria-label="Pick Available Resource for Dispatch"
                    value={resources.some((r) => r.id === asnResourceId) ? asnResourceId : ''}
                    onChange={(e) => setAsnResourceId(e.target.value)}
                    className="min-h-[38px] rounded border border-slate-300 bg-white px-2"
                  >
                    <option value="">-- Select Available Resource --</option>
                    {resources
                      .filter((r) => r.currentStatus === 'AVAILABLE')
                      .map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.name} ({r.resourceType})
                        </option>
                      ))}
                  </select>
                ) : null}
              </div>
            ) : null}
            {eligibleStaff.length > 0 ? (
              <div className="rounded border border-slate-200 bg-slate-50 p-2 space-y-1">
                <span className="block font-semibold text-slate-800">
                  Select Responders / Verified Volunteers:
                </span>
                <div className="flex flex-wrap gap-2">
                  {eligibleStaff.map((s) => {
                    const currentIds = asnMembersCsv
                      .split(',')
                      .map((x) => x.trim())
                      .filter(Boolean);
                    const checked = currentIds.includes(s.userId);
                    return (
                      <label
                        key={s.userId}
                        className="inline-flex items-center gap-1.5 rounded border border-slate-200 bg-white px-2 py-1"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            const next = e.target.checked
                              ? [...new Set([...currentIds, s.userId])]
                              : currentIds.filter((id) => id !== s.userId);
                            setAsnMembersCsv(next.join(', '));
                          }}
                        />
                        <span>
                          {s.fullName} ({s.role})
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>
            ) : null}
            <div className="grid gap-2 sm:grid-cols-3">
              <input
                type="text"
                value={asnIncidentId}
                onChange={(e) => setAsnIncidentId(e.target.value)}
                placeholder="Incident UUID"
                className="min-h-[38px] rounded border border-slate-300 px-2 font-mono"
                required
              />
              <input
                type="text"
                value={asnResourceId}
                onChange={(e) => setAsnResourceId(e.target.value)}
                placeholder="Available Resource UUID"
                className="min-h-[38px] rounded border border-slate-300 px-2 font-mono"
                required
              />
              <input
                type="text"
                value={asnMembersCsv}
                onChange={(e) => setAsnMembersCsv(e.target.value)}
                placeholder="Responder UUIDs (comma-sep)"
                className="min-h-[38px] rounded border border-slate-300 px-2 font-mono"
                required
              />
            </div>
            <input
              type="text"
              value={asnInstructions}
              onChange={(e) => setAsnInstructions(e.target.value)}
              placeholder="Dispatch field instructions (>= 5 chars)"
              minLength={5}
              className="min-h-[38px] w-full rounded border border-slate-300 px-2"
              required
            />
            {canCreateSim ? (
              <label className="inline-flex items-center gap-2">
                <input type="checkbox" checked={asnIsSim} onChange={(e) => setAsnIsSim(e.target.checked)} />
                {t('status.simulatedBadge')} Exercise Dispatch
              </label>
            ) : null}
            <div>
              <Button type="submit" disabled={busy}>
                {t('ops.dispatchAssignmentAction')}
              </Button>
            </div>
          </form>

          <div className="space-y-2">
            <h3 className="font-bold text-slate-900">
              Regional Assignments ({assignments.length} / {ASSIGNMENT_STATUSES.length} states)
            </h3>
            {assignments.map((a) => (
              <div key={a.id} className="rounded border border-slate-200 p-3 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    {a.isSimulated ? <StatusBadge variant="SIMULATED" label={t('status.simulatedBadge')} /> : null}
                    <span className="font-mono font-bold">{a.id.slice(0, 8)}</span>
                    <span>
                      {a.priorityBand} • v{a.version}
                    </span>
                  </div>
                  <StatusBadge variant="SERVER_CONFIRMED" label={a.status} />
                </div>
                <p className="text-slate-700">{a.instructions}</p>
                {a.status === 'ASSIGNED' || a.status === 'ACCEPTED' || a.status === 'IN_PROGRESS' ? (
                  <Button variant="secondary" disabled={busy} onClick={() => void handleCancelAssignment(a)}>
                    Cancel Assignment
                  </Button>
                ) : null}
                {a.preservedConflictNotes && a.preservedConflictNotes.length > 0 ? (
                  <div className="rounded border border-amber-300 bg-amber-50 p-2 space-y-1">
                    <p className="font-semibold text-amber-950">Preserved Offline Conflict Notes (RDM-03):</p>
                    {a.preservedConflictNotes.map((cn) => (
                      <div key={cn.fieldUpdateId} className="flex flex-wrap items-center justify-between gap-2">
                        <span>
                          [{cn.syncConflictStatus}] {cn.progressNote ?? '[Scrubbed]'}
                        </span>
                        {cn.syncConflictStatus === 'PRESERVED_FOR_REVIEW' ? (
                          <Button
                            variant="secondary"
                            disabled={busy}
                            onClick={() => void handleResolveConflict(a.id, cn.fieldUpdateId)}
                          >
                            {t('ops.resolveConflictAction')}
                          </Button>
                        ) : null}
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </section>
  );
}

export default CoordinatorOpsPanel;
