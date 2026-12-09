import React, { useEffect, useState } from 'react';
import { type AssignmentSummary } from '@orbitra/shared';
import { apiRequest } from '../../api/client.js';
import { useAuth } from '../../auth/AuthContext.js';
import { AlertBanner } from '../../components/AlertBanner.js';
import { ResponderTasksPanel } from '../../components/ResponderTasksPanel.js';
import { DataCard } from '../../design-system/DataCard.js';
import { loadResponderActiveTasks } from '../../offline/orbitraOfflineDb.js';

export function ResponderHomeView({
  isOnline,
  syncEpoch,
  onResponderOutboxCountChange
}: {
  isOnline: boolean;
  syncEpoch: number;
  onResponderOutboxCountChange: (count: number) => void;
}) {
  const { session } = useAuth();
  const [tasks, setTasks] = useState<AssignmentSummary[]>([]);

  useEffect(() => {
    if (!session) return;
    if (!isOnline) {
      void loadResponderActiveTasks(session.userId).then((cached) => {
        setTasks(cached?.tasks ?? []);
      });
      return;
    }
    void apiRequest<{ items?: AssignmentSummary[] }>('/assignments')
      .then((res) => setTasks(res.items ?? []))
      .catch(() => undefined);
  }, [session, isOnline, syncEpoch]);

  const urgentCount = tasks.filter(
    (t) => t.status === 'ASSIGNED' || t.status === 'ACCEPTED' || t.status === 'IN_PROGRESS'
  ).length;

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <DataCard
          label="Assigned Tasks"
          value={tasks.length}
          sublabel="Strictly real non-simulated scope"
          accent="blue"
        />
        <DataCard
          label="Active / Urgent"
          value={urgentCount}
          sublabel="Assigned, Accepted, or In Progress"
          accent="amber"
        />
        <DataCard
          label="Field Connectivity"
          value={isOnline ? 'ONLINE' : 'OFFLINE'}
          sublabel={isOnline ? 'Direct API sync active' : 'Updates queued in IndexedDB'}
          accent={isOnline ? 'emerald' : 'rose'}
        />
      </div>

      <ResponderTasksPanel
        isOnline={isOnline}
        syncEpoch={syncEpoch}
        onResponderOutboxCountChange={onResponderOutboxCountChange}
      />
    </div>
  );
}

export function ResponderMapView({ isOnline }: { isOnline: boolean }) {
  const { session } = useAuth();
  const [tasks, setTasks] = useState<AssignmentSummary[]>([]);

  useEffect(() => {
    if (!session) return;
    if (!isOnline) {
      void loadResponderActiveTasks(session.userId).then((cached) => {
        setTasks(cached?.tasks ?? []);
      });
      return;
    }
    void apiRequest<{ items?: AssignmentSummary[] }>('/assignments')
      .then((res) => setTasks(res.items ?? []))
      .catch(() => undefined);
  }, [session, isOnline]);

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
      <div>
        <h3 className="text-base font-bold text-slate-900">Field Assignment Location Summary</h3>
        <p className="text-xs text-slate-600">
          Minimum-PII active assignments (coordinates are omitted by policy until dispatched
          navigation contracts are authorized).
        </p>
      </div>

      {tasks.length === 0 ? (
        <AlertBanner
          tone="info"
          title="No Active Field Assignments"
          description="You currently have zero active assignments in your operational queue."
        />
      ) : (
        <ul className="space-y-2.5">
          {tasks.map((task) => (
            <li
              key={task.id}
              className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 text-sm"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-bold text-slate-900">{task.instructions}</span>
                <span className="rounded-md bg-blue-100 px-2 py-0.5 text-xs font-bold text-blue-900">
                  {task.status}
                </span>
              </div>
              <p className="mt-1 font-mono text-xs text-slate-600">
                Incident ID: {task.incidentId} • Assignment ID: {task.id}
              </p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
