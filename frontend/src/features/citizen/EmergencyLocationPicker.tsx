import { useState } from 'react';
import type {
  CitizenSavedLocation,
  DistressLocationSource,
  DistrictSummary,
  LocalitySummary
} from '@orbitra/shared';
import { Button } from '../../components/Button.js';
import { MapPinPicker } from '../../components/MapPinPicker.js';

export interface CapturedGpsPoint {
  lat: number;
  lng: number;
  accuracyMeters?: number | undefined;
}

export interface EmergencyLocationPickerProps {
  districts: DistrictSummary[];
  localities: LocalitySummary[];
  districtId: string;
  localityId: string;
  addressText: string;
  landmarkText: string;
  gpsLocation: CapturedGpsPoint | null;
  gpsCapturedAt: string | null;
  locationSource: DistressLocationSource;
  savedLocationId: string | null;
  savedLocations?: CitizenSavedLocation[];
  onDistrictChange: (districtId: string) => void;
  onLocalityChange: (localityId: string) => void;
  onAddressChange: (value: string) => void;
  onLandmarkChange: (value: string) => void;
  onSelectLiveGps: (point: CapturedGpsPoint, capturedAtIso: string) => void;
  onSelectMapPin?: (point: CapturedGpsPoint) => void;
  onSelectSavedLocation: (loc: CitizenSavedLocation) => void;
  onSwitchToManualLocation: () => void;
  isOnline?: boolean;
}

const SOURCE_LABELS: Record<DistressLocationSource, string> = {
  LIVE_GPS: 'LIVE GPS (Fresh device reading)',
  SAVED_HOME: 'SAVED HOME (Account address — not live GPS)',
  SAVED_WORKPLACE: 'SAVED WORKPLACE (Account address — not live GPS)',
  MANUAL: 'MANUAL ENTRY (Typed address / landmark)'
};

export function EmergencyLocationPicker({
  districts,
  localities,
  districtId,
  localityId,
  addressText,
  landmarkText,
  gpsLocation,
  gpsCapturedAt,
  locationSource,
  savedLocationId,
  savedLocations = [],
  onDistrictChange,
  onLocalityChange,
  onAddressChange,
  onLandmarkChange,
  onSelectLiveGps,
  onSelectMapPin,
  onSelectSavedLocation,
  onSwitchToManualLocation,
  isOnline
}: EmergencyLocationPickerProps) {
  const [capturingGps, setCapturingGps] = useState(false);
  const [gpsFeedback, setGpsFeedback] = useState<string | null>(null);
  const [showMapPicker, setShowMapPicker] = useState(false);
  const selectedDistrictName = districts.find((d) => d.id === districtId)?.nameEn;

  const requestFreshGps = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGpsFeedback(
        'GPS geolocation is unavailable in this browser. Enter your location manually or choose a saved location.'
      );
      onSwitchToManualLocation();
      return;
    }

    setCapturingGps(true);
    setGpsFeedback('Requesting fresh device GPS permission...');

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const capturedAtIso = new Date().toISOString();
        const pt: CapturedGpsPoint = {
          lat: Number(pos.coords.latitude.toFixed(6)),
          lng: Number(pos.coords.longitude.toFixed(6)),
          accuracyMeters: Number.isFinite(pos.coords.accuracy)
            ? Math.round(pos.coords.accuracy)
            : undefined
        };
        onSelectLiveGps(pt, capturedAtIso);
        setGpsFeedback(
          `Fresh GPS locked at ${pt.lat}, ${pt.lng}${pt.accuracyMeters !== undefined ? ` (±${pt.accuracyMeters} m)` : ''} at ${new Date(capturedAtIso).toLocaleTimeString()}.`
        );
        setCapturingGps(false);
      },
      (err) => {
        setCapturingGps(false);
        if (err.code === err.PERMISSION_DENIED) {
          setGpsFeedback(
            'Location permission denied. Saved locations remain distinct — please enter your current address or select a saved place manually.'
          );
        } else {
          setGpsFeedback(
            'Fresh GPS signal timed out or unavailable. Enter your location manually or choose a saved location below.'
          );
        }
      },
      { enableHighAccuracy: true, timeout: 12_000, maximumAge: 0 }
    );
  };

  return (
    <div className="rounded-xl border border-[#EAE8F1] bg-white p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-bold text-[#25263A]">Emergency Location</h3>
          <p className="text-[11px] text-[#77798B]">
            Active source:{' '}
            <span className="font-semibold text-[#6257D9]">{SOURCE_LABELS[locationSource]}</span>
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {onSelectMapPin ? (
            <Button
              type="button"
              variant="secondary"
              onClick={() => setShowMapPicker((prev) => !prev)}
            >
              {showMapPicker ? 'Hide Map' : 'Pin Location on Map'}
            </Button>
          ) : null}
          <Button type="button" variant="primary" disabled={capturingGps} onClick={requestFreshGps}>
            {capturingGps ? 'Capturing Fresh GPS...' : 'Capture Fresh GPS'}
          </Button>
        </div>
      </div>

      {showMapPicker && onSelectMapPin ? (
        <MapPinPicker
          lat={gpsLocation?.lat ?? null}
          lng={gpsLocation?.lng ?? null}
          {...(isOnline !== undefined ? { isOnline } : {})}
          {...(selectedDistrictName ? { districtNameHint: selectedDistrictName } : {})}
          heightClassName="h-56"
          ariaLabel="Pin emergency location on map"
          onSelectPoint={(pickedLat, pickedLng) => {
            onSelectMapPin({ lat: pickedLat, lng: pickedLng });
            setGpsFeedback(
              `Map pin selected at ${pickedLat.toFixed(5)}, ${pickedLng.toFixed(5)} (Manual pin — not live GPS).`
            );
          }}
        />
      ) : null}

      {gpsFeedback ? (
        <p
          role="status"
          aria-live="polite"
          className={`rounded-lg px-3 py-2 text-xs font-medium ${
            locationSource === 'LIVE_GPS' && gpsLocation
              ? 'bg-[#239B73]/10 text-[#239B73] border border-[#239B73]/30'
              : 'bg-amber-50 text-amber-950 border border-amber-200'
          }`}
        >
          {gpsFeedback}
        </p>
      ) : null}

      {locationSource === 'LIVE_GPS' && gpsLocation && gpsCapturedAt ? (
        <div className="rounded-lg border border-[#239B73]/30 bg-[#239B73]/5 px-3 py-2 text-xs text-[#25263A]">
          <strong>LIVE GPS Coordinates:</strong> {gpsLocation.lat.toFixed(5)},{' '}
          {gpsLocation.lng.toFixed(5)}
          {gpsLocation.accuracyMeters !== undefined
            ? ` • Accuracy ±${gpsLocation.accuracyMeters}m`
            : ''}
          {' • '}Captured {new Date(gpsCapturedAt).toLocaleString()}
        </div>
      ) : locationSource === 'MANUAL' && gpsLocation ? (
        <div className="rounded-lg border border-[#6257D9]/30 bg-[#6257D9]/5 px-3 py-2 text-xs text-[#25263A]">
          <strong>Manual Map Pin Coordinates:</strong> {gpsLocation.lat.toFixed(5)},{' '}
          {gpsLocation.lng.toFixed(5)} (Manually pinned — not live GPS)
        </div>
      ) : null}

      {savedLocations.length > 0 ? (
        <div className="rounded-lg border border-[#EAE8F1] bg-[#F4F2FA]/70 p-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-[#25263A]">
              Saved Account Locations (Optional Fallback — NOT Live GPS)
            </span>
            {locationSource !== 'MANUAL' && savedLocationId ? (
              <button
                type="button"
                className="text-[11px] font-semibold text-[#6257D9] underline"
                onClick={onSwitchToManualLocation}
              >
                Switch to Manual Location
              </button>
            ) : null}
          </div>
          <div className="flex flex-wrap gap-2">
            {savedLocations.map((loc) => {
              const selected =
                savedLocationId === loc.id &&
                locationSource !== 'LIVE_GPS' &&
                locationSource !== 'MANUAL';
              return (
                <button
                  key={loc.id}
                  type="button"
                  onClick={() => onSelectSavedLocation(loc)}
                  className={`rounded-lg border px-3 py-1.5 text-left text-xs transition ${
                    selected
                      ? 'border-[#6257D9] bg-[#6257D9] text-white'
                      : 'border-[#EAE8F1] bg-white text-[#25263A] hover:border-[#8B82E8]'
                  }`}
                >
                  <span className="font-semibold">
                    [{loc.locationType}] {loc.label}
                  </span>
                  <span
                    className={`block text-[10px] ${selected ? 'text-white/90' : 'text-[#77798B]'}`}
                  >
                    {loc.addressText} • Verified {new Date(loc.lastVerifiedAt).toLocaleDateString()}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-xs font-semibold text-[#25263A]">
          District *
          <select
            value={districtId}
            onChange={(e) => onDistrictChange(e.target.value)}
            className="mt-1 min-h-[42px] w-full rounded-lg border border-[#EAE8F1] bg-white px-3 text-sm text-[#25263A]"
          >
            {districts.map((d) => (
              <option key={d.id} value={d.id}>
                {d.nameEn}
              </option>
            ))}
          </select>
        </label>

        <label className="text-xs font-semibold text-[#25263A]">
          Village / Town / Locality
          <select
            value={localityId}
            onChange={(e) => onLocalityChange(e.target.value)}
            className="mt-1 min-h-[42px] w-full rounded-lg border border-[#EAE8F1] bg-white px-3 text-sm text-[#25263A]"
          >
            <option value="">-- Select Village / Town / Ward --</option>
            {localities.map((l) => (
              <option key={l.id} value={l.id}>
                {l.nameEn}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-xs font-semibold text-[#25263A]">
          Street / Building / Address {locationSource === 'LIVE_GPS' || gpsLocation ? '(Optional with GPS / Map Pin)' : '*'}
          <input
            type="text"
            value={addressText}
            onChange={(e) => {
              onAddressChange(e.target.value);
              if (locationSource !== 'LIVE_GPS') {
                onSwitchToManualLocation();
              }
            }}
            placeholder="House no., street, or building"
            className="mt-1 min-h-[42px] w-full rounded-lg border border-[#EAE8F1] bg-white px-3 text-sm text-[#25263A]"
          />
        </label>

        <label className="text-xs font-semibold text-[#25263A]">
          Nearby Landmark
          <input
            type="text"
            value={landmarkText}
            onChange={(e) => {
              onLandmarkChange(e.target.value);
              if (locationSource !== 'LIVE_GPS') {
                onSwitchToManualLocation();
              }
            }}
            placeholder="School, temple, bus stand, junction"
            className="mt-1 min-h-[42px] w-full rounded-lg border border-[#EAE8F1] bg-white px-3 text-sm text-[#25263A]"
          />
        </label>
      </div>
    </div>
  );
}

export default EmergencyLocationPicker;
