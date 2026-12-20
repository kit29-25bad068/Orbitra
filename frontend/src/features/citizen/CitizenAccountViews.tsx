import React, { useCallback, useEffect, useState } from 'react';
import {
  CITIZEN_CONSENT_VERSION,
  CITIZEN_LOCATION_TYPES,
  CITIZEN_RESIDENCE_TYPES,
  CitizenDeletionResponseSchema,
  DistressTrackRedactedResponseSchema,
  type CitizenHistoryItem,
  type CitizenLocationType,
  type CitizenProfileResponse,
  type CitizenResidenceType,
  type CitizenSavedLocation,
  type DistressTrackRedactedResponse,
  type SessionInfoResponse
} from '@orbitra/shared';
import type { PageRoute } from '../../app/routes.js';
import { apiRequest, ApiRequestError } from '../../api/client.js';
import { useAuth } from '../../auth/AuthContext.js';
import { AlertBanner } from '../../components/AlertBanner.js';
import { Button } from '../../components/Button.js';
import { MapPinPicker } from '../../components/MapPinPicker.js';
import { StatusBadge } from '../../components/StatusBadge.js';

const RESIDENCE_LABELS: Record<CitizenResidenceType, string> = {
  INDIVIDUAL_HOUSE: 'Individual House',
  APARTMENT: 'Apartment',
  RENTED_HOUSE: 'Rented House',
  TEMPORARY_SHELTER: 'Temporary Shelter',
  OTHER: 'Other'
};

export function CitizenProfilePage({
  session,
  profile,
  onProfileUpdated
}: {
  session: SessionInfoResponse;
  profile: CitizenProfileResponse;
  onProfileUpdated: (next: CitizenProfileResponse) => void;
}) {
  const { refreshSession } = useAuth();
  const [fullName, setFullName] = useState(profile.fullName);
  const [phone, setPhone] = useState(profile.phone ?? '');
  const [email, setEmail] = useState(profile.email ?? '');
  const [householdCount, setHouseholdCount] = useState(
    profile.householdMemberCount ? String(profile.householdMemberCount) : ''
  );
  const [residenceType, setResidenceType] = useState<CitizenResidenceType | ''>(
    profile.residenceType ?? ''
  );
  const [consentHousehold, setConsentHousehold] = useState(profile.consentGiven);

  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const [delReason, setDelReason] = useState('');
  const [delResult, setDelResult] = useState<string | null>(null);

  const [curPw, setCurPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [confPw, setConfPw] = useState('');
  const [pwMsg, setPwMsg] = useState<string | null>(null);

  useEffect(() => {
    setFullName(profile.fullName);
    setPhone(profile.phone ?? '');
    setEmail(profile.email ?? '');
    setHouseholdCount(profile.householdMemberCount ? String(profile.householdMemberCount) : '');
    setResidenceType(profile.residenceType ?? '');
    setConsentHousehold(profile.consentGiven);
  }, [profile]);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setMsg(null);
    setErr(null);
    try {
      const parsedCount = householdCount.trim() ? Number(householdCount) : null;
      const updated = await apiRequest<CitizenProfileResponse>('/citizens/me/profile', {
        method: 'PATCH',
        csrfToken: session.csrfToken,
        body: {
          fullName: fullName.trim(),
          ...(phone.trim() ? { phone: phone.trim() } : {}),
          email: email.trim() ? email.trim() : null,
          householdMemberCount: parsedCount,
          residenceType: residenceType || null,
          consentAccepted: consentHousehold,
          consentVersion: CITIZEN_CONSENT_VERSION
        }
      });
      onProfileUpdated(updated);
      setMsg('Citizen profile saved cleanly.');
    } catch (e2) {
      setErr(e2 instanceof ApiRequestError ? `${e2.code}: ${e2.message}` : 'Failed to save profile.');
    } finally {
      setSaving(false);
    }
  };

  const handleConsentToggle = async (
    consentType: 'ACCOUNT_TERMS' | 'HOUSEHOLD_PROFILE' | 'SAVED_LOCATIONS',
    granted: boolean
  ) => {
    setErr(null);
    setMsg(null);
    try {
      const updated = await apiRequest<CitizenProfileResponse>('/citizens/me/consent', {
        method: 'POST',
        csrfToken: session.csrfToken,
        body: { consentType, granted, consentVersion: CITIZEN_CONSENT_VERSION }
      });
      onProfileUpdated(updated);
      setMsg(`Consent preference (${consentType}) updated.`);
    } catch (e2) {
      setErr(e2 instanceof ApiRequestError ? `${e2.code}: ${e2.message}` : 'Consent update failed.');
    }
  };

  const handleDeletionRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    setDelResult(null);
    try {
      const res = await apiRequest<unknown>('/citizens/me/deletion-request', {
        method: 'POST',
        csrfToken: session.csrfToken,
        body: { reason: delReason.trim() }
      });
      const parsed = CitizenDeletionResponseSchema.parse(res);
      setDelResult(`${parsed.status}: ${parsed.message}`);
      setDelReason('');
    } catch (e2) {
      setErr(e2 instanceof ApiRequestError ? `${e2.code}: ${e2.message}` : 'Deletion request failed.');
    }
  };

  const handlePasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    setPwMsg(null);
    try {
      await apiRequest('/citizens/me/password', {
        method: 'POST',
        csrfToken: session.csrfToken,
        body: {
          ...(profile.mustChangePassword ? {} : { currentPassword: curPw }),
          newPassword: newPw,
          confirmPassword: confPw
        }
      });
      setCurPw('');
      setNewPw('');
      setConfPw('');
      setPwMsg('Password updated cleanly.');
      await refreshSession();
    } catch (e2) {
      setErr(e2 instanceof ApiRequestError ? `${e2.code}: ${e2.message}` : 'Password update failed.');
    }
  };

  return (
    <div className="space-y-5">
      {err ? <AlertBanner tone="warning" title="Profile Notice" description={err} /> : null}
      {msg ? <AlertBanner tone="info" title="Saved" description={msg} /> : null}
      {pwMsg ? <AlertBanner tone="info" title="Password Updated" description={pwMsg} /> : null}

      <form
        onSubmit={(e) => void handleSaveProfile(e)}
        className="rounded-xl border border-[#EAE8F1] bg-white p-5 space-y-4"
      >
        <h3 className="text-base font-bold text-[#25263A]">Personal &amp; Household Information</h3>
        <p className="text-xs text-[#77798B]">
          Only minimal emergency planning context is stored (member count &amp; residence type). Individual family member names, ages, medical histories, or ID numbers are never collected here.
        </p>

        <div className="grid gap-3 sm:grid-cols-3">
          <label className="text-xs font-semibold text-[#25263A]">
            Full Name *
            <input
              type="text"
              required
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              className="mt-1 min-h-[40px] w-full rounded-lg border border-[#EAE8F1] px-3 text-sm"
            />
          </label>
          <label className="text-xs font-semibold text-[#25263A]">
            Mobile Number *
            <input
              type="tel"
              required
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              className="mt-1 min-h-[40px] w-full rounded-lg border border-[#EAE8F1] px-3 text-sm"
            />
          </label>
          <label className="text-xs font-semibold text-[#25263A]">
            Email (Optional)
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="mt-1 min-h-[40px] w-full rounded-lg border border-[#EAE8F1] px-3 text-sm"
            />
          </label>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="text-xs font-semibold text-[#25263A]">
            Household Member Count (Optional, 1–50)
            <input
              type="number"
              min={1}
              max={50}
              value={householdCount}
              onChange={(e) => setHouseholdCount(e.target.value)}
              placeholder="e.g., 4"
              className="mt-1 min-h-[40px] w-full rounded-lg border border-[#EAE8F1] px-3 text-sm"
            />
          </label>
          <label className="text-xs font-semibold text-[#25263A]">
            Type of Residence (Optional)
            <select
              value={residenceType}
              onChange={(e) => setResidenceType(e.target.value as CitizenResidenceType | '')}
              className="mt-1 min-h-[40px] w-full rounded-lg border border-[#EAE8F1] bg-white px-3 text-sm"
            >
              <option value="">-- Not specified --</option>
              {CITIZEN_RESIDENCE_TYPES.map((rt) => (
                <option key={rt} value={rt}>
                  {RESIDENCE_LABELS[rt]}
                </option>
              ))}
            </select>
          </label>
        </div>

        <label className="flex items-start gap-2 rounded-lg bg-[#F4F2FA] p-3 text-xs text-[#25263A]">
          <input
            type="checkbox"
            checked={consentHousehold}
            onChange={(e) => setConsentHousehold(e.target.checked)}
            className="mt-0.5 h-4 w-4 accent-[#6257D9]"
          />
          <span>
            Consent to optional household profile storage ({CITIZEN_CONSENT_VERSION}). You choose per emergency report whether this context is shared with responders.
          </span>
        </label>

        <Button type="submit" variant="primary" disabled={saving}>
          {saving ? 'Saving Profile...' : 'Save Profile Changes'}
        </Button>
      </form>

      {/* Password Update Section */}
      <form
        onSubmit={(e) => void handlePasswordChange(e)}
        className="rounded-xl border border-[#EAE8F1] bg-white p-5 space-y-3"
      >
        <h3 className="text-sm font-bold text-[#25263A]">Account Security &amp; Password Change</h3>
        <div className="grid gap-3 sm:grid-cols-3">
          {!profile.mustChangePassword ? (
            <label className="text-xs font-semibold text-[#25263A]">
              Current Password *
              <input
                type="password"
                required
                value={curPw}
                onChange={(e) => setCurPw(e.target.value)}
                className="mt-1 min-h-[38px] w-full rounded-lg border border-[#EAE8F1] px-3 text-sm"
              />
            </label>
          ) : null}
          <label className="text-xs font-semibold text-[#25263A]">
            New Password * (min 10 chars)
            <input
              type="password"
              required
              minLength={10}
              value={newPw}
              onChange={(e) => setNewPw(e.target.value)}
              className="mt-1 min-h-[38px] w-full rounded-lg border border-[#EAE8F1] px-3 text-sm"
            />
          </label>
          <label className="text-xs font-semibold text-[#25263A]">
            Confirm New Password *
            <input
              type="password"
              required
              minLength={10}
              value={confPw}
              onChange={(e) => setConfPw(e.target.value)}
              className="mt-1 min-h-[38px] w-full rounded-lg border border-[#EAE8F1] px-3 text-sm"
            />
          </label>
        </div>
        <Button type="submit" variant="secondary">
          Update Password
        </Button>
      </form>

      {/* Privacy, Consent & Retention-Aware Deletion */}
      <div className="rounded-xl border border-[#EAE8F1] bg-white p-5 space-y-4">
        <h3 className="text-sm font-bold text-[#25263A]">Privacy, Consent &amp; Deletion Controls</h3>
        <div className="flex flex-wrap gap-2 text-xs">
          <Button
            type="button"
            variant="secondary"
            onClick={() => void handleConsentToggle('HOUSEHOLD_PROFILE', true)}
          >
            Grant Household Consent
          </Button>
          <Button
            type="button"
            variant="secondary"
            onClick={() => void handleConsentToggle('HOUSEHOLD_PROFILE', false)}
          >
            Withdraw Household Consent
          </Button>
          <Button
            type="button"
            variant="secondary"
            onClick={() => void handleConsentToggle('SAVED_LOCATIONS', true)}
          >
            Grant Saved Locations Consent
          </Button>
        </div>

        <form onSubmit={(e) => void handleDeletionRequest(e)} className="border-t border-[#EAE8F1] pt-3 space-y-2">
          <h4 className="text-xs font-bold text-[#25263A]">Request Account Deletion (DPDP Retention Notice)</h4>
          <p className="text-[11px] text-[#77798B]">
            Submitting a deletion request records your preference immediately. Active emergency reports and audit records remain retained under statutory disaster-response obligations (DEC-12).
          </p>
          {delResult ? <AlertBanner tone="info" title="Deletion Request Logged" description={delResult} /> : null}
          {profile.deletionRequestedAt ? (
            <p className="text-[11px] font-medium text-amber-900">
              Latest deletion request logged at {new Date(profile.deletionRequestedAt).toLocaleString()}.
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <input
              type="text"
              required
              minLength={3}
              value={delReason}
              onChange={(e) => setDelReason(e.target.value)}
              placeholder="Reason for deletion request"
              className="min-h-[38px] flex-1 rounded-lg border border-[#EAE8F1] px-3 text-xs"
            />
            <Button type="submit" variant="danger">
              Submit Deletion Request
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}

export function SavedLocationsManager({ session }: { session: SessionInfoResponse }) {
  const [locations, setLocations] = useState<CitizenSavedLocation[]>([]);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const [locationType, setLocationType] = useState<CitizenLocationType>('HOME');
  const [label, setLabel] = useState('');
  const [addressText, setAddressText] = useState('');
  const [landmarkText, setLandmarkText] = useState('');
  const [lat, setLat] = useState('');
  const [lng, setLng] = useState('');
  const [gpsCaptured, setGpsCaptured] = useState(false);
  const [mapPinned, setMapPinned] = useState(false);
  const [showMapPicker, setShowMapPicker] = useState(true);
  const [capturingGps, setCapturingGps] = useState(false);
  const [showManualCoords, setShowManualCoords] = useState(false);
  const [isPrimaryHome, setIsPrimaryHome] = useState(true);
  const [isPrimaryWork, setIsPrimaryWork] = useState(false);

  const loadLocations = useCallback(async () => {
    setLoading(true);
    setErr(null);
    try {
      const res = await apiRequest<{ items: CitizenSavedLocation[] }>('/citizens/me/locations');
      setLocations(res.items ?? []);
    } catch (e2) {
      setErr(e2 instanceof ApiRequestError ? `${e2.code}: ${e2.message}` : 'Failed to load locations.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadLocations();
  }, [loadLocations]);

  const fillFromGps = () => {
    setErr(null);
    setMsg(null);
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setShowManualCoords(true);
      setErr('Device GPS is unavailable in this browser. Expand manual coordinates below to enter latitude and longitude.');
      return;
    }
    setCapturingGps(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLat(pos.coords.latitude.toFixed(6));
        setLng(pos.coords.longitude.toFixed(6));
        setGpsCaptured(true);
        setMapPinned(false);
        setCapturingGps(false);
        setMsg('Live GPS location captured automatically — enter your label and address, then save.');
      },
      () => {
        setCapturingGps(false);
        setShowManualCoords(true);
        setErr('Location permission denied or GPS unavailable. Allow browser location access or enter coordinates manually below.');
      },
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 0 }
    );
  };

  const handleAddLocation = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    setMsg(null);
    const parsedLat = Number(lat);
    const parsedLng = Number(lng);
    if (!lat.trim() || !lng.trim() || !Number.isFinite(parsedLat) || !Number.isFinite(parsedLng)) {
      setErr('Please click "Use My Live Location" to capture GPS coordinates (or enter coordinates manually).');
      return;
    }
    try {
      await apiRequest<CitizenSavedLocation>('/citizens/me/locations', {
        method: 'POST',
        csrfToken: session.csrfToken,
        body: {
          locationType,
          label: label.trim(),
          addressText: addressText.trim(),
          landmarkText: landmarkText.trim() || null,
          lat: parsedLat,
          lng: parsedLng,
          isPrimaryHome,
          isPrimaryWork,
          markVerifiedNow: true
        }
      });
      setLabel('');
      setAddressText('');
      setLandmarkText('');
      setLat('');
      setLng('');
      setGpsCaptured(false);
      setMapPinned(false);
      setMsg('Saved location added.');
      await loadLocations();
    } catch (e2) {
      setErr(e2 instanceof ApiRequestError ? `${e2.code}: ${e2.message}` : 'Failed to save location.');
    }
  };

  const handleDelete = async (id: string) => {
    setErr(null);
    try {
      await apiRequest(`/citizens/me/locations/${id}`, {
        method: 'DELETE',
        csrfToken: session.csrfToken
      });
      await loadLocations();
    } catch (e2) {
      setErr(e2 instanceof ApiRequestError ? `${e2.code}: ${e2.message}` : 'Failed to delete location.');
    }
  };

  const handleVerifyOrPrimary = async (loc: CitizenSavedLocation, patch: Record<string, unknown>) => {
    setErr(null);
    try {
      await apiRequest(`/citizens/me/locations/${loc.id}`, {
        method: 'PATCH',
        csrfToken: session.csrfToken,
        body: patch
      });
      await loadLocations();
    } catch (e2) {
      setErr(e2 instanceof ApiRequestError ? `${e2.code}: ${e2.message}` : 'Update failed.');
    }
  };

  return (
    <div className="space-y-4">
      {err ? <AlertBanner tone="warning" title="Saved Locations Error" description={err} /> : null}
      {msg ? <AlertBanner tone="info" title="Saved Locations" description={msg} /> : null}

      <form
        onSubmit={(e) => void handleAddLocation(e)}
        className="rounded-xl border border-[#EAE8F1] bg-white p-5 space-y-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-bold text-[#25263A]">Add Home, Workplace or Frequent Location</h3>
            <p className="text-xs text-[#77798B]">
              Saved locations provide emergency context or fallback selection only — they are never treated as live GPS.
            </p>
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-3">
          <label className="text-xs font-semibold text-[#25263A]">
            Type *
            <select
              value={locationType}
              onChange={(e) => {
                const next = e.target.value as CitizenLocationType;
                setLocationType(next);
                setIsPrimaryHome(next === 'HOME');
                setIsPrimaryWork(next === 'WORK');
              }}
              className="mt-1 min-h-[40px] w-full rounded-lg border border-[#EAE8F1] bg-white px-3 text-sm"
            >
              {CITIZEN_LOCATION_TYPES.map((lt) => (
                <option key={lt} value={lt}>
                  {lt}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs font-semibold text-[#25263A]">
            Location Label *
            <input
              type="text"
              required
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="e.g., Adyar Home"
              className="mt-1 min-h-[40px] w-full rounded-lg border border-[#EAE8F1] px-3 text-sm"
            />
          </label>
          <label className="text-xs font-semibold text-[#25263A]">
            Landmark (Optional)
            <input
              type="text"
              value={landmarkText}
              onChange={(e) => setLandmarkText(e.target.value)}
              placeholder="Near bus stop"
              className="mt-1 min-h-[40px] w-full rounded-lg border border-[#EAE8F1] px-3 text-sm"
            />
          </label>
        </div>

        <label className="block text-xs font-semibold text-[#25263A]">
          Address *
          <input
            type="text"
            required
            minLength={3}
            value={addressText}
            onChange={(e) => setAddressText(e.target.value)}
            placeholder="House no., street, city"
            className="mt-1 min-h-[40px] w-full rounded-lg border border-[#EAE8F1] px-3 text-sm"
          />
        </label>

        <div className="rounded-xl border border-[#EAE8F1] bg-[#F4F2FA]/70 p-3 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <span className="block text-xs font-bold text-[#25263A]">
                Pin Coordinates via Map or GPS *
              </span>
              <span className="text-[11px] text-[#77798B]">
                No need to know latitude or longitude — drop a pin on the map or capture your device GPS automatically.
              </span>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="secondary"
                onClick={() => setShowMapPicker((prev) => !prev)}
              >
                {showMapPicker ? 'Hide Map' : 'Pin on Map'}
              </Button>
              <Button type="button" variant="primary" disabled={capturingGps} onClick={fillFromGps}>
                {capturingGps
                  ? 'Getting Live Location...'
                  : gpsCaptured
                    ? 'Refresh My Live Location'
                    : 'Use My Live Location'}
              </Button>
            </div>
          </div>

          {showMapPicker ? (
            <MapPinPicker
              lat={lat.trim() && Number.isFinite(Number(lat)) ? Number(lat) : null}
              lng={lng.trim() && Number.isFinite(Number(lng)) ? Number(lng) : null}
              ariaLabel="Pin saved location on map"
              onSelectPoint={(pickedLat, pickedLng) => {
                setLat(pickedLat.toFixed(6));
                setLng(pickedLng.toFixed(6));
                setGpsCaptured(false);
                setMapPinned(true);
                setErr(null);
              }}
            />
          ) : null}

          {gpsCaptured && lat && lng ? (
            <p className="text-xs font-semibold text-[#239B73]">
              Live GPS coordinates captured ({Number(lat).toFixed(4)}, {Number(lng).toFixed(4)})
            </p>
          ) : mapPinned && lat && lng ? (
            <p className="text-xs font-semibold text-[#6257D9]">
              Map pin selected ({Number(lat).toFixed(4)}, {Number(lng).toFixed(4)})
            </p>
          ) : null}

          <button
            type="button"
            onClick={() => setShowManualCoords((prev) => !prev)}
            className="text-[11px] font-semibold text-[#6257D9] underline"
          >
            {showManualCoords
              ? 'Hide manual latitude / longitude'
              : 'Not at this address right now? Enter coordinates manually'}
          </button>

          {showManualCoords ? (
            <div className="grid gap-3 pt-1 sm:grid-cols-2">
              <label className="text-xs font-semibold text-[#25263A]">
                Latitude (Optional if GPS or map used)
                <input
                  type="number"
                  step="any"
                  value={lat}
                  onChange={(e) => {
                    setLat(e.target.value);
                    setGpsCaptured(false);
                    setMapPinned(false);
                  }}
                  placeholder="e.g., 13.0827"
                  className="mt-1 min-h-[38px] w-full rounded-lg border border-[#EAE8F1] bg-white px-3 text-sm"
                />
              </label>
              <label className="text-xs font-semibold text-[#25263A]">
                Longitude (Optional if GPS or map used)
                <input
                  type="number"
                  step="any"
                  value={lng}
                  onChange={(e) => {
                    setLng(e.target.value);
                    setGpsCaptured(false);
                    setMapPinned(false);
                  }}
                  placeholder="e.g., 80.2707"
                  className="mt-1 min-h-[38px] w-full rounded-lg border border-[#EAE8F1] bg-white px-3 text-sm"
                />
              </label>
            </div>
          ) : null}
        </div>

        <div className="flex flex-wrap gap-4 text-xs text-[#25263A]">
          <label className="flex items-center gap-1.5">
            <input
              type="checkbox"
              checked={isPrimaryHome}
              onChange={(e) => {
                setIsPrimaryHome(e.target.checked);
                if (e.target.checked) setIsPrimaryWork(false);
              }}
            />
            Primary Home Location
          </label>
          <label className="flex items-center gap-1.5">
            <input
              type="checkbox"
              checked={isPrimaryWork}
              onChange={(e) => {
                setIsPrimaryWork(e.target.checked);
                if (e.target.checked) setIsPrimaryHome(false);
              }}
            />
            Primary Workplace Location
          </label>
        </div>

        <Button type="submit" variant="primary">
          Save Location
        </Button>
      </form>

      <div className="rounded-xl border border-[#EAE8F1] bg-white p-5 space-y-3">
        <h3 className="text-sm font-bold text-[#25263A]">
          Your Saved Locations ({locations.length})
        </h3>
        {loading ? <p className="text-xs text-[#77798B]">Loading saved locations...</p> : null}
        {!loading && locations.length === 0 ? (
          <p className="text-xs text-[#77798B]">No saved locations added yet.</p>
        ) : null}
        <ul className="space-y-2">
          {locations.map((loc) => (
            <li
              key={loc.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#EAE8F1] p-3 text-xs"
            >
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <strong className="text-[#25263A]">{loc.label}</strong>
                  <StatusBadge variant="OK" label={loc.locationType} />
                  {loc.isPrimaryHome ? <StatusBadge variant="OK" label="Primary Home" /> : null}
                  {loc.isPrimaryWork ? <StatusBadge variant="OK" label="Primary Work" /> : null}
                </div>
                <p className="mt-1 text-[#77798B]">
                  {loc.addressText}
                  {loc.landmarkText ? ` • ${loc.landmarkText}` : ''} • ({loc.lat.toFixed(4)},{' '}
                  {loc.lng.toFixed(4)}) • Verified{' '}
                  {new Date(loc.lastVerifiedAt).toLocaleDateString()}
                </p>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {loc.locationType === 'HOME' && !loc.isPrimaryHome ? (
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => void handleVerifyOrPrimary(loc, { isPrimaryHome: true })}
                  >
                    Set Primary Home
                  </Button>
                ) : null}
                {loc.locationType === 'WORK' && !loc.isPrimaryWork ? (
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => void handleVerifyOrPrimary(loc, { isPrimaryWork: true })}
                  >
                    Set Primary Work
                  </Button>
                ) : null}
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => void handleVerifyOrPrimary(loc, { markVerifiedNow: true })}
                >
                  Confirm Still Accurate
                </Button>
                <Button type="button" variant="danger" onClick={() => void handleDelete(loc.id)}>
                  Delete
                </Button>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

export function CitizenEmergencyHistory({
  onTrackReferenceCode
}: {
  onTrackReferenceCode: (referenceCode: string) => void;
}) {
  const [items, setItems] = useState<CitizenHistoryItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [detailById, setDetailById] = useState<Record<string, DistressTrackRedactedResponse>>({});
  const [detailLoadingId, setDetailLoadingId] = useState<string | null>(null);

  const loadHistory = useCallback(async () => {
    setLoading(true);
    setErr(null);
    try {
      const res = await apiRequest<{ items: CitizenHistoryItem[] }>('/citizens/me/distress-requests');
      setItems(res.items ?? []);
    } catch (e2) {
      setErr(e2 instanceof ApiRequestError ? `${e2.code}: ${e2.message}` : 'Failed to load history.');
    } finally {
      setLoading(false);
    }
  }, []);

  const toggleLiveStatus = async (requestId: string) => {
    if (expandedId === requestId) {
      setExpandedId(null);
      return;
    }
    setExpandedId(requestId);
    setDetailLoadingId(requestId);
    setErr(null);
    try {
      const raw = await apiRequest<unknown>(`/citizens/me/distress-requests/${requestId}`);
      const parsed = DistressTrackRedactedResponseSchema.parse(raw);
      setDetailById((prev) => ({ ...prev, [requestId]: parsed }));
    } catch (e2) {
      setErr(e2 instanceof ApiRequestError ? `${e2.code}: ${e2.message}` : 'Unable to load live report status.');
    } finally {
      setDetailLoadingId(null);
    }
  };

  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  return (
    <div className="rounded-xl border border-[#EAE8F1] bg-white p-5 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h3 className="text-base font-bold text-[#25263A]">
            My Submitted Emergency Reports ({items.length})
          </h3>
          <p className="text-xs text-[#77798B]">
            Strictly scoped to your authenticated Citizen account. Internal responder notes are never shown here.
          </p>
        </div>
        <Button type="button" variant="secondary" onClick={() => void loadHistory()}>
          Refresh History
        </Button>
      </div>

      {err ? <AlertBanner tone="warning" title="History Error" description={err} /> : null}
      {loading ? <p className="text-xs text-[#77798B]">Loading your emergency history...</p> : null}
      {!loading && items.length === 0 ? (
        <p className="text-xs text-[#77798B]">No submitted emergency reports are linked to this account yet.</p>
      ) : null}

      <ul className="space-y-2">
        {items.map((item) => {
          const isOpen = expandedId === item.requestId;
          const liveDetail = detailById[item.requestId];
          return (
            <li
              key={item.requestId}
              className="rounded-lg border border-[#EAE8F1] p-3 text-xs space-y-2"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono font-bold text-[#25263A]">{item.referenceCode}</span>
                    <StatusBadge variant="OK" label={item.status} />
                    <StatusBadge variant="OK" label={item.locationSource} />
                  </div>
                  <p className="mt-1 text-[#77798B]">
                    {item.categoryCode} • {item.urgencyLevel} • {item.affectedCount} people •{' '}
                    {item.locationSummary} • Input: {item.inputMode} •{' '}
                    {new Date(item.createdAt).toLocaleString()}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => void toggleLiveStatus(item.requestId)}
                  >
                    {isOpen ? 'Hide Live Status' : 'Live Status'}
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => onTrackReferenceCode(item.referenceCode)}
                  >
                    Open Tracker →
                  </Button>
                </div>
              </div>

              {isOpen ? (
                <div className="rounded-lg border border-[#EAE8F1] bg-[#FAFAFE] p-3 space-y-1.5">
                  {detailLoadingId === item.requestId ? (
                    <p className="text-[#77798B]">Fetching live report status...</p>
                  ) : liveDetail ? (
                    <>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-[#25263A]">
                          Dispatch State: {liveDetail.assignmentStatusSummary}
                        </span>
                        <span>•</span>
                        <span>
                          Effective Urgency: <strong>{liveDetail.effectiveUrgencyLevel}</strong>
                        </span>
                        <span>•</span>
                        <span>
                          Effective People: <strong>{liveDetail.effectiveAffectedCount}</strong>
                        </span>
                      </div>
                      <p className="text-[#77798B]">
                        Region: {liveDetail.regionName} • {liveDetail.locationSummary}
                      </p>
                      {liveDetail.appendHistory.length > 0 ? (
                        <ul className="mt-1 space-y-1 border-t border-[#EAE8F1] pt-1.5">
                          {liveDetail.appendHistory.map((upd) => (
                            <li key={upd.sequenceNo} className="text-[11px] text-[#25263A]">
                              #{upd.sequenceNo} ({upd.actorType}): {upd.updateNote ?? '[Redacted]'} •{' '}
                              {new Date(upd.createdAt).toLocaleString()}
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="text-[11px] text-[#77798B]">No follow-up notes recorded yet.</p>
                      )}
                    </>
                  ) : null}
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function CitizenDashboard({
  session,
  activeTab,
  onNavigate,
  onTrackReferenceCode
}: {
  session: SessionInfoResponse | null;
  activeTab: 'profile' | 'locations' | 'history';
  onNavigate: (route: PageRoute) => void;
  onTrackReferenceCode: (referenceCode: string) => void;
}) {
  const { logout } = useAuth();
  const [profile, setProfile] = useState<CitizenProfileResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!session || session.role !== 'CITIZEN') {
      setProfile(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    void apiRequest<CitizenProfileResponse>('/citizens/me/profile')
      .then((res) => {
        if (!cancelled) setProfile(res);
      })
      .catch((e2) => {
        if (!cancelled) {
          setErr(e2 instanceof ApiRequestError ? `${e2.code}: ${e2.message}` : 'Unable to load profile.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [session]);

  if (!session || session.role !== 'CITIZEN') {
    return (
      <section className="mx-auto max-w-xl rounded-2xl border border-[#EAE8F1] bg-white p-6 shadow-sm space-y-4">
        <h2 className="text-xl font-bold text-[#25263A]">My ORBITRA Citizen Account</h2>
        <p className="text-xs text-[#77798B]">
          Sign in or register an optional Citizen account to manage your emergency profile, saved Home/Workplace locations, and personal report history.
        </p>
        <div className="flex flex-wrap gap-3">
          <Button type="button" variant="primary" onClick={() => onNavigate('/citizen-login')}>
            Citizen Sign In
          </Button>
          <Button type="button" variant="secondary" onClick={() => onNavigate('/citizen-register')}>
            Create Citizen Account
          </Button>
          <Button type="button" variant="danger" onClick={() => onNavigate('/quick-emergency')}>
            Quick Emergency (No Login)
          </Button>
        </div>
      </section>
    );
  }

  return (
    <div className="space-y-5">
      <div className="rounded-2xl border border-[#EAE8F1] bg-white p-5 shadow-sm flex flex-wrap items-center justify-between gap-3">
        <div>
          <span className="inline-flex rounded-full bg-[#6257D9]/10 px-2.5 py-0.5 text-[11px] font-bold text-[#6257D9]">
            CITIZEN ACCOUNT
          </span>
          <h2 className="mt-1 text-xl font-bold text-[#25263A]">
            Welcome, {profile?.fullName ?? session.fullName}
          </h2>
          <p className="text-xs text-[#77798B]">
            {profile?.phone ?? ''} {profile?.email ? `• ${profile.email}` : ''}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="danger" onClick={() => onNavigate('/quick-emergency')}>
            Quick Emergency Help
          </Button>
          <Button type="button" variant="secondary" onClick={() => void logout()}>
            Sign Out
          </Button>
        </div>
      </div>

      {session.mustChangePassword ? (
        <AlertBanner
          tone="warning"
          title="Password Rotation Required"
          description="Your account was recovered with administrator assistance. Please update your password below before continuing."
        />
      ) : null}

      {err ? <AlertBanner tone="warning" title="Account Error" description={err} /> : null}

      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Citizen Account Sections">
        <Button
          type="button"
          variant={activeTab === 'profile' ? 'primary' : 'secondary'}
          onClick={() => onNavigate('/account/profile')}
        >
          Emergency Profile &amp; Privacy
        </Button>
        <Button
          type="button"
          variant={activeTab === 'locations' ? 'primary' : 'secondary'}
          onClick={() => onNavigate('/account/locations')}
        >
          Saved Locations (Home / Work)
        </Button>
        <Button
          type="button"
          variant={activeTab === 'history' ? 'primary' : 'secondary'}
          onClick={() => onNavigate('/account/history')}
        >
          Emergency History
        </Button>
      </div>

      {activeTab === 'profile' ? (
        loading || !profile ? (
          <p className="text-xs text-[#77798B]">Loading Citizen profile...</p>
        ) : (
          <CitizenProfilePage session={session} profile={profile} onProfileUpdated={setProfile} />
        )
      ) : null}

      {activeTab === 'locations' ? <SavedLocationsManager session={session} /> : null}
      {activeTab === 'history' ? (
        <CitizenEmergencyHistory onTrackReferenceCode={onTrackReferenceCode} />
      ) : null}
    </div>
  );
}
