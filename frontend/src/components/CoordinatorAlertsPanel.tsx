import React, { useCallback, useEffect, useState } from 'react';
import {
  ALERT_HAZARD_CATEGORIES,
  ALERT_SEVERITIES,
  PERMISSION_CODES,
  SUPPORTED_LOCALES,
  type AlertHazardCategory,
  type AlertSeverity,
  type StaffAlertDetail,
  type SupportedLocale
} from '@orbitra/shared';
import { apiRequest, ApiRequestError } from '../api/client.js';
import { useAuth } from '../auth/AuthContext.js';
import { useI18n } from '../i18n/I18nProvider.js';
import { AlertBanner } from './AlertBanner.js';
import { Button } from './Button.js';
import { StatusBadge } from './StatusBadge.js';

export interface CoordinatorAlertsPanelProps {
  selectedRegionId: string;
}

export function CoordinatorAlertsPanel({ selectedRegionId }: CoordinatorAlertsPanelProps) {
  const { t } = useI18n();
  const { session } = useAuth();
  const [staffAlerts, setStaffAlerts] = useState<StaffAlertDetail[]>([]);
  const [includeSimulated, setIncludeSimulated] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);

  // Create Draft Form
  const [hazardCategory, setHazardCategory] = useState<AlertHazardCategory>('FLOOD');
  const [severity, setSeverity] = useState<AlertSeverity>('WARNING');
  const [officialTitle, setOfficialTitle] = useState('');
  const [officialBody, setOfficialBody] = useState('');
  const [sourceLanguage, setSourceLanguage] = useState<SupportedLocale>('en');
  const [isSimulated, setIsSimulated] = useState(true);

  // Translation Attach Form
  const [targetAlertId, setTargetAlertId] = useState('');
  const [trLang, setTrLang] = useState<SupportedLocale>('ta');
  const [trTitle, setTrTitle] = useState('');
  const [trBody, setTrBody] = useState('');
  const [trSafety, setTrSafety] = useState('');

  const isStaffAuthor =
    session &&
    (session.role === 'COORDINATOR' || session.role === 'ADMINISTRATOR') &&
    session.permissions.includes(PERMISSION_CODES.ALERTS_AUTHOR);

  const loadStaffAlerts = useCallback(async () => {
    if (!isStaffAuthor) return;
    setErrorMsg(null);
    try {
      const res = await apiRequest<{ items: StaffAlertDetail[] }>(
        `/coordinator/alerts?includeSimulated=${includeSimulated ? 'true' : 'false'}`
      );
      setStaffAlerts(res.items ?? []);
    } catch (err) {
      setErrorMsg(err instanceof ApiRequestError ? `${err.code}: ${err.message}` : 'Failed loading alerts.');
    }
  }, [includeSimulated, isStaffAuthor]);

  useEffect(() => {
    void loadStaffAlerts();
  }, [loadStaffAlerts]);

  if (!isStaffAuthor) return null;

  const handleCreateDraft = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!session) return;
    setErrorMsg(null);
    setActionMsg(null);
    const regionId = selectedRegionId || session.regionIds[0] || '';
    if (!regionId) {
      setErrorMsg('Select or hold an assigned regionId first.');
      return;
    }
    try {
      const created = await apiRequest<StaffAlertDetail>('/alerts', {
        method: 'POST',
        csrfToken: session.csrfToken,
        body: {
          regionId,
          hazardCategory,
          severity,
          officialTitle: officialTitle.trim(),
          officialBody: officialBody.trim(),
          sourceLanguage,
          isSimulated
        }
      });
      setStaffAlerts((prev) => [created, ...prev]);
      setOfficialTitle('');
      setOfficialBody('');
      setActionMsg(`Alert draft ${created.id.slice(0, 8)} created (${created.status}).`);
    } catch (err) {
      setErrorMsg(err instanceof ApiRequestError ? `${err.code}: ${err.message}` : 'Draft creation failed.');
    }
  };

  const handleTransition = async (
    alert: StaffAlertDetail,
    actionPath: 'validate' | 'submit-review' | 'review' | 'authorize' | 'publish' | 'withdraw'
  ) => {
    if (!session) return;
    setErrorMsg(null);
    setActionMsg(null);
    try {
      const updated = await apiRequest<StaffAlertDetail>(`/alerts/${alert.id}/${actionPath}`, {
        method: 'POST',
        csrfToken: session.csrfToken,
        body: { version: alert.version }
      });
      setStaffAlerts((prev) => prev.map((a) => (a.id === alert.id ? updated : a)));
      setActionMsg(`Transition "${actionPath}" applied -> ${updated.status} (v${updated.version}).`);
    } catch (err) {
      setErrorMsg(err instanceof ApiRequestError ? `${err.code}: ${err.message}` : 'Transition rejected.');
    }
  };

  const handleCreateTranslation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!session || !targetAlertId) return;
    setErrorMsg(null);
    setActionMsg(null);
    try {
      await apiRequest(`/alerts/${targetAlertId}/translations`, {
        method: 'POST',
        csrfToken: session.csrfToken,
        body: {
          languageCode: trLang,
          contentTier: 'TRANSLATED',
          translatedTitle: trTitle.trim(),
          translatedBody: trBody.trim(),
          safetyInstructions: trSafety.trim()
        }
      });
      setTrTitle('');
      setTrBody('');
      setTrSafety('');
      setActionMsg('Translation attached (awaiting review).');
      await loadStaffAlerts();
    } catch (err) {
      setErrorMsg(err instanceof ApiRequestError ? `${err.code}: ${err.message}` : 'Translation failed.');
    }
  };

  const handleApproveTranslation = async (translationId: string) => {
    if (!session) return;
    setErrorMsg(null);
    setActionMsg(null);
    try {
      await apiRequest(`/translations/${translationId}/approve`, {
        method: 'POST',
        csrfToken: session.csrfToken
      });
      setActionMsg('Translation approved for public display.');
      await loadStaffAlerts();
    } catch (err) {
      setErrorMsg(err instanceof ApiRequestError ? `${err.code}: ${err.message}` : 'Approval failed.');
    }
  };

  return (
    <section
      aria-labelledby="coord-alerts-heading"
      className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="coord-alerts-heading" className="text-lg font-bold text-slate-900">
          {t('alerts.coordinatorHeading')}
        </h2>
        <label className="flex items-center gap-2 text-sm font-medium text-slate-800">
          <input
            type="checkbox"
            checked={includeSimulated}
            onChange={(e) => setIncludeSimulated(e.target.checked)}
          />
          {t('alerts.includeSimulatedToggle')}
        </label>
      </div>

      <form onSubmit={(e) => void handleCreateDraft(e)} className="mt-4 grid gap-3 sm:grid-cols-2">
        <label className="text-sm font-medium text-slate-800">
          Hazard Category
          <select
            value={hazardCategory}
            onChange={(e) => setHazardCategory(e.target.value as AlertHazardCategory)}
            className="mt-1 block min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
          >
            {ALERT_HAZARD_CATEGORIES.map((h) => (
              <option key={h} value={h}>
                {h}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm font-medium text-slate-800">
          Severity
          <select
            value={severity}
            onChange={(e) => setSeverity(e.target.value as AlertSeverity)}
            className="mt-1 block min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
          >
            {ALERT_SEVERITIES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm font-medium text-slate-800">
          Alert Title
          <input
            type="text"
            required
            minLength={5}
            value={officialTitle}
            onChange={(e) => setOfficialTitle(e.target.value)}
            className="mt-1 block min-h-[44px] w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
        </label>
        <label className="text-sm font-medium text-slate-800">
          Source Language
          <select
            value={sourceLanguage}
            onChange={(e) => setSourceLanguage(e.target.value as SupportedLocale)}
            className="mt-1 block min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
          >
            {SUPPORTED_LOCALES.map((l) => (
              <option key={l} value={l}>
                {l}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm font-medium text-slate-800 sm:col-span-2">
          Official Alert Instructions
          <textarea
            required
            minLength={10}
            value={officialBody}
            onChange={(e) => setOfficialBody(e.target.value)}
            className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
        </label>
        <label className="flex items-center gap-2 text-sm font-medium text-amber-900">
          <input
            type="checkbox"
            checked={isSimulated}
            onChange={(e) => setIsSimulated(e.target.checked)}
          />
          {t('status.simulatedBadge')} Drill Only
        </label>
        <div>
          <Button type="submit">{t('alerts.authorAction')}</Button>
        </div>
      </form>

      {staffAlerts.length > 0 && (
        <ul className="mt-5 space-y-3 border-t border-slate-200 pt-4">
          {staffAlerts.map((alert) => (
            <li
              key={alert.id}
              className={`rounded-lg border p-4 text-sm ${
                alert.isSimulated
                  ? 'border-amber-400 bg-amber-50'
                  : 'border-slate-200 bg-slate-50'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-bold text-slate-900">{alert.officialTitle}</span>
                <div className="flex flex-wrap gap-2">
                  {alert.isSimulated && (
                    <StatusBadge variant="SIMULATED" label={t('status.simulatedBadge')} />
                  )}
                  <StatusBadge variant="OFFICIAL_ORIGINAL" label={`${alert.status} (v${alert.version})`} />
                </div>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                {alert.status === 'DRAFT' && (
                  <Button variant="secondary" onClick={() => void handleTransition(alert, 'validate')}>
                    Validate
                  </Button>
                )}
                {alert.status === 'VALIDATION' && (
                  <Button variant="secondary" onClick={() => void handleTransition(alert, 'submit-review')}>
                    Submit Review
                  </Button>
                )}
                {alert.status === 'REVIEW' && !alert.reviewerUserId && (
                  <Button variant="secondary" onClick={() => void handleTransition(alert, 'review')}>
                    Peer Review
                  </Button>
                )}
                {alert.status === 'REVIEW' && alert.reviewerUserId && (
                  <Button variant="secondary" onClick={() => void handleTransition(alert, 'authorize')}>
                    Authorize
                  </Button>
                )}
                {alert.status === 'AUTHORIZED' && (
                  <Button onClick={() => void handleTransition(alert, 'publish')}>Publish</Button>
                )}
                {alert.status === 'PUBLISHED' && (
                  <Button variant="danger" onClick={() => void handleTransition(alert, 'withdraw')}>
                    Withdraw
                  </Button>
                )}
              </div>

              {alert.translations.length > 0 && (
                <ul className="mt-3 space-y-2 border-t border-slate-200 pt-2">
                  {alert.translations.map((tr) => (
                    <li key={tr.id} className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span>
                        [{tr.languageCode}] {tr.translatedTitle} ({tr.provenance}) —{' '}
                        {tr.isReviewed ? 'REVIEWED' : 'PENDING_REVIEW'}
                      </span>
                      {!tr.isReviewed && (
                        <Button
                          variant="secondary"
                          onClick={() => void handleApproveTranslation(tr.id)}
                        >
                          {t('alerts.approveTranslationAction')}
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      )}

      {staffAlerts.length > 0 && (
        <form
          onSubmit={(e) => void handleCreateTranslation(e)}
          className="mt-5 grid gap-3 border-t border-slate-200 pt-4 sm:grid-cols-2"
        >
          <h3 className="text-sm font-bold text-slate-900 sm:col-span-2">
            {t('alerts.translationHeading')}
          </h3>
          <label className="text-sm font-medium text-slate-800">
            Target Alert
            <select
              required
              value={targetAlertId}
              onChange={(e) => setTargetAlertId(e.target.value)}
              className="mt-1 block min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              <option value="">--</option>
              {staffAlerts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.officialTitle} ({a.status})
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm font-medium text-slate-800">
            Translation Language
            <select
              value={trLang}
              onChange={(e) => setTrLang(e.target.value as SupportedLocale)}
              className="mt-1 block min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              {SUPPORTED_LOCALES.map((l) => (
                <option key={l} value={l}>
                  {l}
                </option>
              ))}
            </select>
          </label>
          <input
            type="text"
            required
            minLength={3}
            aria-label="Translated Title"
            placeholder="Translated Title"
            value={trTitle}
            onChange={(e) => setTrTitle(e.target.value)}
            className="min-h-[44px] rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
          <input
            type="text"
            required
            minLength={5}
            aria-label="Safety Instructions"
            placeholder="Safety Instructions"
            value={trSafety}
            onChange={(e) => setTrSafety(e.target.value)}
            className="min-h-[44px] rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
          <textarea
            required
            minLength={5}
            aria-label="Translated Body"
            placeholder="Translated Body"
            value={trBody}
            onChange={(e) => setTrBody(e.target.value)}
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm sm:col-span-2"
          />
          <div>
            <Button type="submit" variant="secondary">
              {t('alerts.translationHeading')}
            </Button>
          </div>
        </form>
      )}

      {actionMsg && (
        <div className="mt-3">
          <AlertBanner tone="info" title={t('alerts.coordinatorHeading')} description={actionMsg} />
        </div>
      )}
      {errorMsg && (
        <div className="mt-3">
          <AlertBanner tone="error" title={t('alerts.coordinatorHeading')} description={errorMsg} />
        </div>
      )}
    </section>
  );
}

export default CoordinatorAlertsPanel;
