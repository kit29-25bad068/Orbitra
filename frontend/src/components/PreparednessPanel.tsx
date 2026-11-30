import React, { useCallback, useEffect, useState } from 'react';
import {
  PERMISSION_CODES,
  type EmergencyContactItem,
  type PreparednessGuideItem,
  type PreparednessHazardType,
  type PublicAudioClipItem
} from '@orbitra/shared';
import { apiRequest, API_BASE_URL, ApiRequestError } from '../api/client.js';
import { useAuth } from '../auth/AuthContext.js';
import { useI18n } from '../i18n/I18nProvider.js';
import { loadPreparednessSnapshot, savePreparednessSnapshot } from '../offline/orbitraOfflineDb.js';
import { AlertBanner } from './AlertBanner.js';
import { Button } from './Button.js';
import { StatusBadge } from './StatusBadge.js';

export interface PreparednessPanelProps {
  selectedRegionId: string;
  isOnline: boolean;
}

export function PreparednessPanel({ selectedRegionId, isOnline }: PreparednessPanelProps) {
  const { t, locale } = useI18n();
  const { session } = useAuth();
  const [guides, setGuides] = useState<PreparednessGuideItem[]>([]);
  const [contacts, setContacts] = useState<EmergencyContactItem[]>([]);
  const [audioClips, setAudioClips] = useState<PublicAudioClipItem[]>([]);
  const [checkedItems, setCheckedItems] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(true);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [fromOfflineCache, setFromOfflineCache] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [audioPlaybackError, setAudioPlaybackError] = useState(false);

  // Staff create-guide form state
  const [slug, setSlug] = useState('');
  const [hazardType, setHazardType] = useState<PreparednessHazardType>('GENERAL');
  const [titleEn, setTitleEn] = useState('');
  const [bodyEn, setBodyEn] = useState('');
  const [checklistEn, setChecklistEn] = useState('');
  const [createMessage, setCreateMessage] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    const contactPath = selectedRegionId
      ? `/preparedness/contacts?regionId=${selectedRegionId}`
      : '/preparedness/contacts';

    try {
      const [gRes, cRes, aRes] = await Promise.all([
        apiRequest<{ items: PreparednessGuideItem[] }>(`/preparedness/guides?lang=${locale}`),
        apiRequest<{ items: EmergencyContactItem[] }>(contactPath),
        apiRequest<{ items: PublicAudioClipItem[] }>(`/audio-clips?lang=${locale}`)
      ]);
      const gItems = gRes.items ?? [];
      const cItems = cRes.items ?? [];
      const aItems = aRes.items ?? [];
      setGuides(gItems);
      setContacts(cItems);
      setAudioClips(aItems);
      setFromOfflineCache(false);
      const syncedIso = await savePreparednessSnapshot('preparedness_bundle', {
        guides: gItems,
        contacts: cItems,
        audioClips: aItems
      });
      setLastSyncedAt(syncedIso);
    } catch {
      const cached = await loadPreparednessSnapshot<{
        guides: PreparednessGuideItem[];
        contacts: EmergencyContactItem[];
        audioClips: PublicAudioClipItem[];
      }>('preparedness_bundle');
      if (cached) {
        setGuides(cached.data.guides);
        setContacts(cached.data.contacts);
        setAudioClips(cached.data.audioClips);
        setLastSyncedAt(cached.syncedAtIso);
        setFromOfflineCache(true);
      } else {
        setErrorMsg('Unable to load preparedness data while offline with empty cache.');
      }
    } finally {
      setLoading(false);
    }
  }, [locale, selectedRegionId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const canCreateGuide =
    session?.permissions.includes(PERMISSION_CODES.PREPAREDNESS_MANAGE) &&
    (session.role === 'COORDINATOR' || session.role === 'ADMINISTRATOR');

  const handleCreateGuide = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!session) return;
    setErrorMsg(null);
    setCreateMessage(null);
    try {
      const created = await apiRequest<PreparednessGuideItem>('/preparedness/guides', {
        method: 'POST',
        csrfToken: session.csrfToken,
        body: {
          slug: slug.trim().toLowerCase(),
          hazardType,
          titleTranslations: { en: titleEn.trim() },
          bodyTranslations: { en: bodyEn.trim() },
          checklistItems: checklistEn.trim()
            ? [{ sortOrder: 0, itemTranslations: { en: checklistEn.trim() }, isCritical: true }]
            : []
        }
      });
      setGuides((prev) => [created, ...prev]);
      setSlug('');
      setTitleEn('');
      setBodyEn('');
      setChecklistEn('');
      setCreateMessage(`Published guide "${created.slug}".`);
    } catch (err) {
      setErrorMsg(err instanceof ApiRequestError ? `${err.code}: ${err.message}` : 'Create guide failed.');
    }
  };

  return (
    <section
      id="prep-section"
      aria-labelledby="prep-heading"
      className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="prep-heading" className="text-lg font-bold text-slate-900">
          {t('prep.heading')}
        </h2>
        {lastSyncedAt && (
          <StatusBadge
            variant={!isOnline || fromOfflineCache ? 'DEGRADED' : 'SERVER_CONFIRMED'}
            label={
              !isOnline || fromOfflineCache
                ? t('status.offlineCached')
                : t('status.serverConfirmed')
            }
          />
        )}
      </div>

      {loading ? (
        <p className="mt-4 text-sm text-slate-600">...</p>
      ) : guides.length === 0 ? (
        <p className="mt-4 text-sm text-slate-600">{t('prep.noGuides')}</p>
      ) : (
        <div className="mt-4 space-y-4">
          {guides.map((guide) => (
            <article key={guide.id} className="rounded-lg border border-slate-200 bg-slate-50 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-base font-bold text-slate-900">
                  {guide.titleTranslations[locale] ?? guide.titleTranslations['en'] ?? guide.slug}
                </h3>
                <StatusBadge variant="OFFICIAL_ORIGINAL" label={guide.hazardType} />
              </div>
              <p className="mt-2 text-sm text-slate-800">
                {guide.bodyTranslations[locale] ?? guide.bodyTranslations['en'] ?? ''}
              </p>
              {guide.checklistItems.length > 0 && (
                <ul className="mt-3 space-y-2">
                  {guide.checklistItems.map((item) => (
                    <li key={item.id} className="flex items-start gap-2 text-sm">
                      <input
                        id={`chk-${item.id}`}
                        type="checkbox"
                        checked={Boolean(checkedItems[item.id])}
                        onChange={() =>
                          setCheckedItems((prev) => ({ ...prev, [item.id]: !prev[item.id] }))
                        }
                        className="mt-1 h-4 w-4"
                      />
                      <label htmlFor={`chk-${item.id}`} className="text-slate-800">
                        {item.isCritical && (
                          <span className="mr-1.5 font-bold text-red-700">[CRITICAL]</span>
                        )}
                        {item.itemTranslations[locale] ?? item.itemTranslations['en'] ?? ''}
                      </label>
                    </li>
                  ))}
                </ul>
              )}
            </article>
          ))}
        </div>
      )}

      <div className="mt-5 border-t border-slate-200 pt-4">
        <h3 className="text-sm font-bold text-slate-900">{t('prep.audioHeading')}</h3>
        <p className="mt-1 text-xs text-slate-700">{t('prep.audioFallbackNotice')}</p>
        {audioClips.length > 0 && (
          <div className="mt-2 space-y-2">
            {audioClips.map((clip) => (
              <div key={clip.id} className="flex flex-wrap items-center gap-3 rounded-lg border border-slate-200 p-2">
                <span className="text-xs font-semibold uppercase text-slate-700">
                  {clip.languageCode} ({clip.durationSeconds}s)
                </span>
                <audio
                  controls
                  preload="none"
                  aria-label={`${t('prep.audioHeading')} (${clip.languageCode})`}
                  src={
                    clip.clipUrl.startsWith('/api/v1')
                      ? `${API_BASE_URL}${clip.clipUrl.replace(/^\/api\/v1/, '')}`
                      : clip.clipUrl
                  }
                  onError={() => setAudioPlaybackError(true)}
                  className="h-9"
                />
              </div>
            ))}
          </div>
        )}
        {audioPlaybackError && (
          <p className="mt-2 text-xs font-medium text-amber-800">{t('prep.audioFallbackNotice')}</p>
        )}
      </div>

      <div className="mt-5 border-t border-slate-200 pt-4">
        <h3 className="text-sm font-bold text-slate-900">{t('prep.contactsHeading')}</h3>
        {contacts.length === 0 ? (
          <p className="mt-2 text-sm text-slate-600">--</p>
        ) : (
          <ul className="mt-2 grid gap-2 sm:grid-cols-2">
            {contacts.map((c) => (
              <li
                key={c.id}
                className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm"
              >
                <span className="font-medium text-slate-900">
                  {c.serviceNameTranslations[locale] ?? c.serviceNameTranslations['en'] ?? ''}
                </span>
                <a
                  href={`tel:${c.phoneNumber}`}
                  className="font-bold text-blue-700 underline"
                >
                  {c.phoneNumber}
                </a>
              </li>
            ))}
          </ul>
        )}
      </div>

      {canCreateGuide && (
        <form
          onSubmit={(e) => void handleCreateGuide(e)}
          className="mt-5 space-y-3 border-t border-slate-200 pt-4"
        >
          <h3 className="text-sm font-bold text-slate-900">Publish Preparedness Guide</h3>
          <div className="grid gap-3 sm:grid-cols-3">
            <input
              type="text"
              required
              minLength={3}
              aria-label="Guide Slug"
              placeholder="heatwave-safety"
              value={slug}
              onChange={(e) => setSlug(e.target.value)}
              className="min-h-[44px] rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
            <select
              aria-label="Hazard Type"
              value={hazardType}
              onChange={(e) => setHazardType(e.target.value as PreparednessHazardType)}
              className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              <option value="FLOOD">FLOOD</option>
              <option value="CYCLONE">CYCLONE</option>
              <option value="GENERAL">GENERAL</option>
            </select>
            <input
              type="text"
              required
              aria-label="Guide Title"
              placeholder="Title (EN)"
              value={titleEn}
              onChange={(e) => setTitleEn(e.target.value)}
              className="min-h-[44px] rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <textarea
            required
            aria-label="Guide Body"
            placeholder="Reviewed instructions..."
            value={bodyEn}
            onChange={(e) => setBodyEn(e.target.value)}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
          <input
            type="text"
            aria-label="Critical Checklist Item"
            placeholder="Optional critical checklist item"
            value={checklistEn}
            onChange={(e) => setChecklistEn(e.target.value)}
            className="min-h-[44px] w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
          <Button type="submit">Publish Reviewed Guide</Button>
        </form>
      )}

      {createMessage && (
        <div className="mt-3">
          <AlertBanner tone="info" title={t('prep.heading')} description={createMessage} />
        </div>
      )}
      {errorMsg && (
        <div className="mt-3">
          <AlertBanner tone="error" title={t('prep.heading')} description={errorMsg} />
        </div>
      )}
    </section>
  );
}
