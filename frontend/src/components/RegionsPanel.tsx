import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  RegionSummarySchema,
  type DistrictSummary,
  type RegionSummary
} from '@orbitra/shared';
import { z } from 'zod';
import { apiRequest, ApiRequestError } from '../api/client.js';
import { useAuth } from '../auth/AuthContext.js';
import { IconMapPin, IconRefresh } from '../design-system/Icons.js';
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
  const [loadingRegions, setLoadingRegions] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [newCode, setNewCode] = useState('');
  const [newNameEn, setNewNameEn] = useState('');
  const [adminMessage, setAdminMessage] = useState<string | null>(null);
  const selectedRegionIdRef = useRef(selectedRegionId);
  selectedRegionIdRef.current = selectedRegionId;

  const loadRegions = useCallback(async () => {
    setLoadingRegions(true);
    setErrorMsg(null);
    try {
      const data = await apiRequest<unknown>('/regions');
      const parsed = RegionsListSchema.safeParse(data);
      if (parsed.success) {
        setRegions(parsed.data.items);
        onRegionsLoaded?.(parsed.data.items);
        if (!selectedRegionIdRef.current && parsed.data.items[0]) {
          onSelectRegion(parsed.data.items[0].id);
        }
      } else {
        setErrorMsg(
          'Regional directory response could not be verified. You can continue using cached preparedness guides or your local Family Emergency Card.'
        );
      }
    } catch (err) {
      if (err instanceof ApiRequestError && err.status >= 500) {
        setErrorMsg(
          'Regional directory is temporarily unavailable because the operational database is offline. You can still view cached preparedness guides, manage your local Family Emergency Card, or retry.'
        );
      } else {
        setErrorMsg(
          'Unable to reach the regional directory right now. You can continue offline with cached guidance or retry.'
        );
      }
    } finally {
      setLoadingRegions(false);
    }
  }, [onRegionsLoaded, onSelectRegion]);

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
      setErrorMsg(
        err instanceof ApiRequestError
          ? `${err.code}: ${err.message}`
          : 'Unable to create region. Please verify your inputs and retry.'
      );
    }
  };

  return (
    <section
      aria-labelledby="regions-heading"
      className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <IconMapPin className="h-4 w-4 text-blue-700" />
          <h2 id="regions-heading" className="text-base font-bold text-slate-900">
            {t('regions.heading')}
          </h2>
        </div>
        <button
          type="button"
          onClick={() => void loadRegions()}
          disabled={loadingRegions}
          className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
        >
          <IconRefresh className="h-3.5 w-3.5" />
          {loadingRegions ? 'Loading...' : 'Refresh'}
        </button>
      </div>

      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <label className="block text-xs font-semibold text-slate-700">
          {t('volunteer.regionLabel')}
          <select
            aria-label={t('volunteer.regionLabel')}
            value={selectedRegionId}
            onChange={(e) => onSelectRegion(e.target.value)}
            className="mt-1 block min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
          >
            <option value="">{regions.length === 0 ? 'No regions loaded' : '--'}</option>
            {regions.map((r) => (
              <option key={r.id} value={r.id}>
                {r.nameTranslations[locale] ?? r.nameEn} ({r.code})
              </option>
            ))}
          </select>
        </label>

        <label className="block text-xs font-semibold text-slate-700">
          {t('regions.selectDistrict')}
          <select
            aria-label={t('regions.selectDistrict')}
            value={selectedDistrictId}
            onChange={(e) => setSelectedDistrictId(e.target.value)}
            className="mt-1 block min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
          >
            <option value="">{districts.length === 0 ? 'No districts loaded' : '--'}</option>
            {districts.map((d) => (
              <option key={d.id} value={d.id}>
                {d.nameEn} ({d.code})
              </option>
            ))}
          </select>
        </label>
      </div>

      {session?.role === 'ADMINISTRATOR' && (
        <form
          onSubmit={(e) => void handleCreateRegion(e)}
          className="mt-4 flex flex-wrap items-end gap-3 border-t border-slate-200 pt-4"
        >
          <label className="text-xs font-semibold text-slate-700">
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
          <label className="flex-1 text-xs font-semibold text-slate-700">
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
        <div className="mt-3 space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-950">
          <p className="font-bold">Regional Directory Unavailable</p>
          <p>{errorMsg}</p>
          <Button
            type="button"
            variant="secondary"
            onClick={() => void loadRegions()}
            disabled={loadingRegions}
          >
            Retry Loading Regions
          </Button>
        </div>
      )}
    </section>
  );
}
