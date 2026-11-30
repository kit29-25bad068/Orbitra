import React, { useCallback, useEffect, useState } from 'react';
import {
  RegionSummarySchema,
  type DistrictSummary,
  type RegionSummary
} from '@orbitra/shared';
import { z } from 'zod';
import { apiRequest, ApiRequestError } from '../api/client.js';
import { useAuth } from '../auth/AuthContext.js';
import { useI18n } from '../i18n/I18nProvider.js';
import { AlertBanner } from './AlertBanner.js';
import { Button } from './Button.js';

const RegionsListSchema = z.object({ items: z.array(RegionSummarySchema) });

export interface RegionsPanelProps {
  selectedRegionId: string;
  onSelectRegion: (regionId: string) => void;
  onRegionsLoaded?: (regions: RegionSummary[]) => void;
}

export function RegionsPanel({
  selectedRegionId,
  onSelectRegion,
  onRegionsLoaded
}: RegionsPanelProps) {
  const { t, locale } = useI18n();
  const { session } = useAuth();
  const [regions, setRegions] = useState<RegionSummary[]>([]);
  const [districts, setDistricts] = useState<DistrictSummary[]>([]);
  const [selectedDistrictId, setSelectedDistrictId] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [newCode, setNewCode] = useState('');
  const [newNameEn, setNewNameEn] = useState('');
  const [adminMessage, setAdminMessage] = useState<string | null>(null);

  const loadRegions = useCallback(async () => {
    setErrorMsg(null);
    try {
      const data = await apiRequest<unknown>('/regions');
      const parsed = RegionsListSchema.safeParse(data);
      if (parsed.success) {
        setRegions(parsed.data.items);
        onRegionsLoaded?.(parsed.data.items);
        if (!selectedRegionId && parsed.data.items[0]) {
          onSelectRegion(parsed.data.items[0].id);
        }
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to load regions.');
    }
  }, [onRegionsLoaded, onSelectRegion, selectedRegionId]);

  useEffect(() => {
    void loadRegions();
  }, [loadRegions]);

  useEffect(() => {
    if (!selectedRegionId) {
      setDistricts([]);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const res = await apiRequest<{ items: DistrictSummary[] }>(
          `/regions/${selectedRegionId}/districts`
        );
        if (!cancelled && Array.isArray(res?.items)) {
          setDistricts(res.items);
          if (res.items[0]) setSelectedDistrictId(res.items[0].id);
        }
      } catch {
        if (!cancelled) setDistricts([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [selectedRegionId]);

  const handleCreateRegion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!session) return;
    setErrorMsg(null);
    setAdminMessage(null);
    try {
      const created = await apiRequest<RegionSummary>('/regions', {
        method: 'POST',
        csrfToken: session.csrfToken,
        body: {
          code: newCode.trim().toUpperCase(),
          nameEn: newNameEn.trim(),
          nameTranslations: { en: newNameEn.trim() }
        }
      });
      setRegions((prev) => [...prev, created]);
      setNewCode('');
      setNewNameEn('');
      setAdminMessage(`Region ${created.code} created.`);
    } catch (err) {
      setErrorMsg(err instanceof ApiRequestError ? `${err.code}: ${err.message}` : 'Create region failed.');
    }
  };

  return (
    <section
      aria-labelledby="regions-heading"
      className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
    >
      <h2 id="regions-heading" className="text-lg font-bold text-slate-900">
        {t('regions.heading')}
      </h2>

      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <label className="block text-sm font-medium text-slate-800">
          {t('volunteer.regionLabel')}
          <select
            aria-label={t('volunteer.regionLabel')}
            value={selectedRegionId}
            onChange={(e) => onSelectRegion(e.target.value)}
            className="mt-1 block min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
          >
            <option value="">--</option>
            {regions.map((r) => (
              <option key={r.id} value={r.id}>
                {r.nameTranslations[locale] ?? r.nameEn} ({r.code})
              </option>
            ))}
          </select>
        </label>

        <label className="block text-sm font-medium text-slate-800">
          {t('regions.selectDistrict')}
          <select
            aria-label={t('regions.selectDistrict')}
            value={selectedDistrictId}
            onChange={(e) => setSelectedDistrictId(e.target.value)}
            className="mt-1 block min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
          >
            <option value="">--</option>
            {districts.map((d) => (
              <option key={d.id} value={d.id}>
                {d.nameEn} ({d.code})
              </option>
            ))}
          </select>
        </label>
      </div>

      {session?.role === 'ADMINISTRATOR' && (
        <form onSubmit={(e) => void handleCreateRegion(e)} className="mt-4 flex flex-wrap items-end gap-3 border-t border-slate-200 pt-4">
          <label className="text-sm font-medium text-slate-800">
            Code
            <input
              type="text"
              required
              minLength={2}
              maxLength={30}
              value={newCode}
              onChange={(e) => setNewCode(e.target.value)}
              placeholder="KL"
              className="mt-1 block min-h-[44px] w-28 rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </label>
          <label className="flex-1 text-sm font-medium text-slate-800">
            Region Name (EN)
            <input
              type="text"
              required
              minLength={2}
              value={newNameEn}
              onChange={(e) => setNewNameEn(e.target.value)}
              placeholder="Kerala"
              className="mt-1 block min-h-[44px] w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </label>
          <Button type="submit">Add Region</Button>
        </form>
      )}

      {adminMessage && (
        <div className="mt-3">
          <AlertBanner tone="info" title={t('regions.heading')} description={adminMessage} />
        </div>
      )}
      {errorMsg && (
        <div className="mt-3">
          <AlertBanner tone="error" title={t('regions.heading')} description={errorMsg} />
        </div>
      )}
    </section>
  );
}
