import React, { useEffect, useState } from 'react';
import {
  deleteFamilyEmergencyCard,
  loadFamilyEmergencyCard,
  saveFamilyEmergencyCard
} from '../offline/orbitraOfflineDb.js';
import { useI18n } from '../i18n/I18nProvider.js';
import { AlertBanner } from './AlertBanner.js';
import { Button } from './Button.js';

export function FamilyCardPanel() {
  const { t } = useI18n();
  const [householdLabel, setHouseholdLabel] = useState('');
  const [meetingPoint, setMeetingPoint] = useState('');
  const [bloodGroups, setBloodGroups] = useState('');
  const [medicalNotes, setMedicalNotes] = useState('');
  const [emergencyContactsText, setEmergencyContactsText] = useState('');
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void (async () => {
      const card = await loadFamilyEmergencyCard();
      if (active && card) {
        setHouseholdLabel(card.householdLabel);
        setMeetingPoint(card.meetingPoint);
        setBloodGroups(card.bloodGroups);
        setMedicalNotes(card.medicalNotes);
        setEmergencyContactsText(card.emergencyContactsText);
        setSavedAt(card.updatedAtIso);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const saved = await saveFamilyEmergencyCard({
        householdLabel: householdLabel.trim(),
        meetingPoint: meetingPoint.trim(),
        bloodGroups: bloodGroups.trim(),
        medicalNotes: medicalNotes.trim(),
        emergencyContactsText: emergencyContactsText.trim()
      });
      setSavedAt(saved.updatedAtIso);
      setStatusNotice(t('familyCard.zeroSyncNotice'));
    } catch {
      setStatusNotice('Household name is required to store card locally.');
    }
  };

  const handleDelete = async () => {
    await deleteFamilyEmergencyCard();
    setHouseholdLabel('');
    setMeetingPoint('');
    setBloodGroups('');
    setMedicalNotes('');
    setEmergencyContactsText('');
    setSavedAt(null);
    setStatusNotice(t('familyCard.deletedNotice'));
  };

  return (
    <section
      id="family-card-section"
      aria-labelledby="family-card-heading"
      className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
    >
      <h2 id="family-card-heading" className="text-lg font-bold text-slate-900">
        {t('familyCard.heading')}
      </h2>

      <div className="mt-3 space-y-2">
        <AlertBanner
          tone="warning"
          title={t('familyCard.heading')}
          description={`${t('familyCard.zeroSyncNotice')} ${t('familyCard.sharedDeviceWarning')} ${t('familyCard.evictionNotice')}`}
        />
      </div>

      <form onSubmit={(e) => void handleSave(e)} className="mt-4 grid gap-3 sm:grid-cols-2">
        <label className="text-sm font-medium text-slate-800">
          Household Name
          <input
            type="text"
            required
            minLength={1}
            value={householdLabel}
            onChange={(e) => setHouseholdLabel(e.target.value)}
            placeholder="Meenakshi Family"
            className="mt-1 block min-h-[44px] w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
        </label>
        <label className="text-sm font-medium text-slate-800">
          Emergency Meeting Point
          <input
            type="text"
            value={meetingPoint}
            onChange={(e) => setMeetingPoint(e.target.value)}
            placeholder="Adyar Community Hall"
            className="mt-1 block min-h-[44px] w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
        </label>
        <label className="text-sm font-medium text-slate-800">
          Blood Groups
          <input
            type="text"
            value={bloodGroups}
            onChange={(e) => setBloodGroups(e.target.value)}
            placeholder="O+, B+"
            className="mt-1 block min-h-[44px] w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
        </label>
        <label className="text-sm font-medium text-slate-800">
          Trusted Family Phone Contacts
          <input
            type="text"
            value={emergencyContactsText}
            onChange={(e) => setEmergencyContactsText(e.target.value)}
            placeholder="+91 98xxxxxx10"
            className="mt-1 block min-h-[44px] w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
        </label>
        <label className="text-sm font-medium text-slate-800 sm:col-span-2">
          Chronic Medications & Needs
          <textarea
            value={medicalNotes}
            onChange={(e) => setMedicalNotes(e.target.value)}
            placeholder="Insulin / mobility requirements"
            className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
        </label>

        <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
          <Button type="submit">{t('familyCard.saveAction')}</Button>
          <Button variant="danger" onClick={() => void handleDelete()}>
            {t('familyCard.deleteAction')}
          </Button>
          {savedAt && (
            <span className="text-xs text-slate-600">
              {new Date(savedAt).toLocaleString()}
            </span>
          )}
        </div>
      </form>

      {statusNotice && (
        <div className="mt-3">
          <AlertBanner tone="info" title={t('familyCard.heading')} description={statusNotice} />
        </div>
      )}
    </section>
  );
}
