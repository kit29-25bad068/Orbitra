import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

export interface MapPinPickerProps {
  lat: number | null;
  lng: number | null;
  onSelectPoint: (lat: number, lng: number) => void;
  isOnline?: boolean;
  heightClassName?: string;
  ariaLabel?: string;
  districtNameHint?: string;
}

const DEFAULT_CENTER: [number, number] = [11.1271, 78.6569]; // Tamil Nadu center
const DEFAULT_ZOOM = 7;

const TN_QUICK_CENTERS: ReadonlyArray<{ label: string; lat: number; lng: number; zoom?: number }> = [
  { label: 'Ariyalur', lat: 11.1401, lng: 79.0786 },
  { label: 'Chengalpattu', lat: 12.6921, lng: 79.9765 },
  { label: 'Chennai', lat: 13.0827, lng: 80.2707 },
  { label: 'Coimbatore', lat: 11.0168, lng: 76.9558 },
  { label: 'Cuddalore', lat: 11.748, lng: 79.7714 },
  { label: 'Dharmapuri', lat: 12.1211, lng: 78.1582 },
  { label: 'Dindigul', lat: 10.3624, lng: 77.9695 },
  { label: 'Erode', lat: 11.341, lng: 77.7172 },
  { label: 'Kallakurichi', lat: 11.7384, lng: 78.9639 },
  { label: 'Kancheepuram', lat: 12.8342, lng: 79.7036 },
  { label: 'Kanniyakumari (Nagercoil)', lat: 8.1833, lng: 77.4119 },
  { label: 'Karur', lat: 10.9601, lng: 78.0766 },
  { label: 'Krishnagiri', lat: 12.5186, lng: 78.2137 },
  { label: 'Madurai', lat: 9.9252, lng: 78.1198 },
  { label: 'Mayiladuthurai', lat: 11.1025, lng: 79.6526 },
  { label: 'Nagapattinam', lat: 10.7672, lng: 79.8449 },
  { label: 'Namakkal', lat: 11.2189, lng: 78.1674 },
  { label: 'Nilgiris (Ooty)', lat: 11.4102, lng: 76.695 },
  { label: 'Perambalur', lat: 11.2342, lng: 78.8807 },
  { label: 'Pudukkottai', lat: 10.3797, lng: 78.8208 },
  { label: 'Ramanathapuram', lat: 9.3639, lng: 78.8395 },
  { label: 'Ranipet', lat: 12.9224, lng: 79.333 },
  { label: 'Salem', lat: 11.6643, lng: 78.146 },
  { label: 'Sivaganga', lat: 9.8433, lng: 78.4809 },
  { label: 'Tenkasi', lat: 8.9594, lng: 77.3152 },
  { label: 'Thanjavur', lat: 10.787, lng: 79.1378 },
  { label: 'Theni', lat: 10.0104, lng: 77.4768 },
  { label: 'Thoothukudi', lat: 8.7642, lng: 78.1348 },
  { label: 'Tiruchirappalli', lat: 10.7905, lng: 78.7047 },
  { label: 'Tirunelveli', lat: 8.7139, lng: 77.7567 },
  { label: 'Tirupathur', lat: 12.495, lng: 78.5678 },
  { label: 'Tiruppur', lat: 11.1085, lng: 77.3411 },
  { label: 'Tiruvallur', lat: 13.1438, lng: 79.9089 },
  { label: 'Tiruvannamalai', lat: 12.2253, lng: 79.0747 },
  { label: 'Tiruvarur', lat: 10.7726, lng: 79.6368 },
  { label: 'Vellore', lat: 12.9165, lng: 79.1325 },
  { label: 'Viluppuram', lat: 11.9401, lng: 79.4861 },
  { label: 'Virudhunagar', lat: 9.568, lng: 77.9624 }
];

function round6(n: number): number {
  return Number(n.toFixed(6));
}

function createPinIcon(): L.DivIcon {
  return L.divIcon({
    className: 'orbitra-map-pin-icon',
    html: `<svg width="28" height="36" viewBox="0 0 28 36" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <path d="M14 0C6.268 0 0 6.268 0 14c0 9.625 14 22 14 22s14-12.375 14-22C28 6.268 21.732 0 14 0z" fill="#6257D9"/>
      <circle cx="14" cy="14" r="5.5" fill="#FFFFFF"/>
    </svg>`,
    iconSize: [28, 36],
    iconAnchor: [14, 36]
  });
}

export function MapPinPicker({
  lat,
  lng,
  onSelectPoint,
  isOnline = typeof navigator !== 'undefined' ? navigator.onLine : true,
  heightClassName = 'h-64',
  ariaLabel = 'Interactive location pin map',
  districtNameHint
}: MapPinPickerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markerRef = useRef<L.Marker | null>(null);
  const onSelectRef = useRef(onSelectPoint);
  onSelectRef.current = onSelectPoint;
  const initialCoordsRef = useRef<{ lat: number | null; lng: number | null }>({ lat, lng });

  const [mapUnavailable, setMapUnavailable] = useState(false);
  const [quickJump, setQuickJump] = useState('');

  useEffect(() => {
    const el = containerRef.current;
    if (!el || mapRef.current) return;

    try {
      const initLat = initialCoordsRef.current.lat;
      const initLng = initialCoordsRef.current.lng;
      const hasCoords =
        initLat !== null && initLng !== null && Number.isFinite(initLat) && Number.isFinite(initLng);
      const map = L.map(el, {
        center: hasCoords ? [initLat, initLng] : DEFAULT_CENTER,
        zoom: hasCoords ? 15 : DEFAULT_ZOOM,
        zoomControl: true
      });

      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; OpenStreetMap contributors',
        maxZoom: 19
      }).addTo(map);

      const upsertMarker = (nextLat: number, nextLng: number) => {
        if (!markerRef.current) {
          const marker = L.marker([nextLat, nextLng], {
            draggable: true,
            icon: createPinIcon()
          }).addTo(map);
          marker.on('dragend', () => {
            const pos = marker.getLatLng();
            onSelectRef.current(round6(pos.lat), round6(pos.lng));
          });
          markerRef.current = marker;
        } else {
          markerRef.current.setLatLng([nextLat, nextLng]);
        }
      };

      if (hasCoords) {
        upsertMarker(initLat, initLng);
      }

      map.on('click', (ev: L.LeafletMouseEvent) => {
        const nextLat = round6(ev.latlng.lat);
        const nextLng = round6(ev.latlng.lng);
        upsertMarker(nextLat, nextLng);
        onSelectRef.current(nextLat, nextLng);
      });

      mapRef.current = map;

      // Ensure tiles align cleanly after conditional/collapsible mount
      const timer = setTimeout(() => {
        map.invalidateSize();
      }, 120);

      return () => {
        clearTimeout(timer);
        markerRef.current = null;
        map.remove();
        mapRef.current = null;
      };
    } catch {
      setMapUnavailable(true);
      return undefined;
    }
  }, []);

  // Keep marker synced when lat/lng updates externally (e.g. GPS capture or manual edit)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (lat === null || lng === null || !Number.isFinite(lat) || !Number.isFinite(lng)) {
      if (markerRef.current) {
        markerRef.current.remove();
        markerRef.current = null;
      }
      return;
    }
    if (!markerRef.current) {
      const marker = L.marker([lat, lng], {
        draggable: true,
        icon: createPinIcon()
      }).addTo(map);
      marker.on('dragend', () => {
        const pos = marker.getLatLng();
        onSelectRef.current(round6(pos.lat), round6(pos.lng));
      });
      markerRef.current = marker;
    } else {
      markerRef.current.setLatLng([lat, lng]);
    }
    const targetZoom = Math.max(map.getZoom(), 14);
    map.setView([lat, lng], targetZoom, { animate: true });
  }, [lat, lng]);

  // Center map on selected district name if user hasn't dropped a pin yet
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !districtNameHint) return;
    if (lat !== null && lng !== null) return;
    const normalized = districtNameHint.toLowerCase();
    const match = TN_QUICK_CENTERS.find((c) => normalized.includes(c.label.toLowerCase().split(' ')[0]!));
    if (match) {
      map.setView([match.lat, match.lng], match.zoom ?? 12, { animate: true });
    }
  }, [districtNameHint, lat, lng]);

  const handleQuickJump = (label: string) => {
    setQuickJump(label);
    const match = TN_QUICK_CENTERS.find((c) => c.label === label);
    const map = mapRef.current;
    if (match && map) {
      map.setView([match.lat, match.lng], match.zoom ?? 13, { animate: true });
    }
  };

  return (
    <div className="space-y-2 rounded-xl border border-[#EAE8F1] bg-white p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[11px] font-medium text-[#25263A]">
          Click anywhere on the map or drag the purple pin to mark the exact spot.
        </p>
        <label className="flex items-center gap-1.5 text-[11px] font-semibold text-[#25263A]">
          <span>Jump to District:</span>
          <select
            aria-label="Jump map to Tamil Nadu district"
            value={quickJump}
            onChange={(e) => handleQuickJump(e.target.value)}
            className="min-h-[30px] rounded-md border border-[#EAE8F1] bg-[#FAFAFE] px-2 text-[11px] text-[#25263A]"
          >
            <option value="">-- Tamil Nadu --</option>
            {TN_QUICK_CENTERS.map((d) => (
              <option key={d.label} value={d.label}>
                {d.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      {!isOnline ? (
        <p className="rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-950">
          Offline mode: street map tiles require internet, so you can still use Use My Live Location (GPS) or select your district/address directly.
        </p>
      ) : null}

      {mapUnavailable ? (
        <div
          role="region"
          aria-label={ariaLabel}
          className="flex h-32 items-center justify-center rounded-lg border border-dashed border-[#EAE8F1] bg-[#FAFAFE] px-3 text-center text-xs text-[#77798B]"
        >
          Interactive street map preview is unavailable in this environment; use GPS capture or manual coordinates.
        </div>
      ) : (
        <div
          ref={containerRef}
          role="region"
          aria-label={ariaLabel}
          className={`${heightClassName} w-full overflow-hidden rounded-lg border border-[#EAE8F1] z-0`}
        />
      )}
    </div>
  );
}

export default MapPinPicker;
