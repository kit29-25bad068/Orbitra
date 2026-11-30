import React, { useCallback, useEffect, useState } from 'react';
import { PERMISSION_CODES, type ShelterSummary } from '@orbitra/shared';
import { apiRequest, ApiRequestError } from '../api/client.js';
import { useAuth } from '../auth/AuthContext.js';
import { useI18n } from '../i18n/I18nProvider.js';
import { loadPreparednessSnapshot, savePreparednessSnapshot } from '../offline/orbitraOfflineDb.js';
import { AlertBanner } from './AlertBanner.js';
import { Button } from './Button.js';
import { StatusBadge } from './StatusBadge.js';

export interface SheltersPanelProps {
  selectedRegionId: string;
  isOnline: boolean;
}

export function SheltersPanel({ selectedRegionId, isOnline }: SheltersPanelProps) {
  const { t, locale } = useI18n();
  const { session } = useAuth();
  const [shelters, setShelters] = useState<ShelterSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [fromOfflineCache, setFromOfflineCache] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);

  const loadShelters = useCallback(async () => {
    if (!selectedRegionId) {
      setShelters([]);
      return;
    }
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await apiRequest<{ items: ShelterSummary[] }>(
        `/shelters?regionId=${selectedRegionId}&limit=25`
      );
      const list = res.items ?? [];
      setShelters(list);
      setFromOfflineCache(false);
      await savePreparednessSnapshot(`shelters:${selectedRegionId}`, list);
    } catch {
      const cached = await loadPreparednessSnapshot<ShelterSummary[]>(
        `shelters:${selectedRegionId}`
      );
      if (cached) {
        setShelters(cached.data);
        setFromOfflineCache(true);
      } else {
        setErrorMsg('Unable to load shelter directory.');
      }
    } finally {
      setLoading(false);
    }
  }, [selectedRegionId]);

  useEffect(() => {
    void loadShelters();
  }, [loadShelters]);

  const canUpdateShelterStatus = (regionId: string): boolean => {
    if (!session) return false;
    if (!session.permissions.includes(PERMISSION_CODES.SHELTERS_UPDATE_STATUS)) return false;
    if (session.role === 'VOLUNTEER' && session.volunteerVerificationStatus !== 'VERIFIED') {
      return false;
    }
    if (session.role === 'ADMINISTRATOR') return true;
    return session.regionIds.includes(regionId);
  };

  const handleQuickStatusUpdate = async (
    shelterId: string,
    operationalStatus: 'OPEN' | 'FULL' | 'CLOSED' | 'AT_RISK'
  ) => {
    if (!session) return;
    setErrorMsg(null);
    setActionMsg(null);
    try {
      const updated = await apiRequest<ShelterSummary>(`/shelters/${shelterId}/status`, {
        method: 'PATCH',
        csrfToken: session.csrfToken,
        body: { operationalStatus }
      });
      setShelters((prev) => prev.map((s) => (s.id === shelterId ? updated : s)));
      setActionMsg(`Shelter updated to ${updated.operationalStatus}.`);
    } catch (err) {
      setErrorMsg(
        err instanceof ApiRequestError ? `${err.code}: ${err.message}` : 'Shelter update failed.'
      );
    }
  };

  return (
    <section
      id="shelters-section"
      aria-labelledby="shelters-heading"
      className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="shelters-heading" className="text-lg font-bold text-slate-900">
          {t('shelters.heading')}
        </h2>
        {(!isOnline || fromOfflineCache) && (
          <StatusBadge variant="DEGRADED" label={t('status.offlineCached')} />
        )}
      </div>

      {!selectedRegionId || loading ? (
        <p className="mt-4 text-sm text-slate-600">{loading ? '...' : t('shelters.noShelters')}</p>
      ) : shelters.length === 0 ? (
        <p className="mt-4 text-sm text-slate-600">{t('shelters.noShelters')}</p>
      ) : (
        <ul className="mt-4 space-y-3">
          {shelters.map((shelter) => {
            const isStaleOrUnverified =
              shelter.isStale || shelter.operationalStatus === 'UNVERIFIED';
            return (
              <li
                key={shelter.id}
                className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-bold text-slate-900">
                    {shelter.nameTranslations[locale] ?? shelter.nameTranslations['en'] ?? 'Shelter'}
                  </h3>
                  <StatusBadge
                    variant={
                      isStaleOrUnverified || shelter.operationalStatus === 'AT_RISK'
                        ? 'DEGRADED'
                        : shelter.operationalStatus === 'OPEN'
                          ? 'OK'
                          : 'DOWN'
                    }
                    label={shelter.operationalStatus}
                  />
                </div>
                <p className="mt-1 text-slate-700">{shelter.addressText}</p>
                <p className="mt-1 text-xs text-slate-600">
                  Lat/Lng: {shelter.location.lat.toFixed(4)}, {shelter.location.lng.toFixed(4)}
                  {shelter.capacityTotal !== null && shelter.capacityTotal !== undefined
                    ? ` • Capacity: ${shelter.capacityOccupied ?? 0}/${shelter.capacityTotal}`
                    : ''}
                  {' • '}
                  {t('shelters.verifiedAtLabel')}:{' '}
                  {shelter.lastVerifiedAt
                    ? new Date(shelter.lastVerifiedAt).toLocaleString()
                    : t('shelters.unverifiedNotice')}
                </p>

                {isStaleOrUnverified && (
                  <p className="mt-2 rounded bg-amber-100 px-2.5 py-1 text-xs font-semibold text-amber-950">
                    {t('shelters.staleWarning')}
                  </p>
                )}

                {canUpdateShelterStatus(shelter.regionId) && (
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Button
                      variant="secondary"
                      onClick={() => void handleQuickStatusUpdate(shelter.id, 'OPEN')}
                    >
                      Mark OPEN
                    </Button>
                    <Button
                      variant="secondary"
                      onClick={() => void handleQuickStatusUpdate(shelter.id, 'FULL')}
                    >
                      Mark FULL
                    </Button>
                    <Button
                      variant="danger"
                      onClick={() => void handleQuickStatusUpdate(shelter.id, 'AT_RISK')}
                    >
                      Mark AT_RISK
                    </Button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {actionMsg && (
        <div className="mt-3">
          <AlertBanner tone="info" title={t('shelters.heading')} description={actionMsg} />
        </div>
      )}
      {errorMsg && (
        <div className="mt-3">
          <AlertBanner tone="error" title={t('shelters.heading')} description={errorMsg} />
        </div>
      )}
    </section>
  );
}
