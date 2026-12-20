import React, { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { StatusBadge } from '../components/StatusBadge.js';

export type MapLayerType = 'INCIDENT' | 'DISTRESS' | 'SHELTER' | 'RESOURCE' | 'ALERT';

export interface MapMarkerItem {
  id: string;
  layer: MapLayerType;
  title: string;
  subtitle?: string;
  latitude: number;
  longitude: number;
  status?: string;
  isSimulated?: boolean;
  details?: Record<string, string | number | boolean | null | undefined>;
}

export interface OperationsMapProps {
  title: string;
  markers: MapMarkerItem[];
  enabledLayers?: MapLayerType[];
  emptyMessage?: string;
}

const LAYER_META: Record<MapLayerType, { label: string; color: string; pillClass: string }> = {
  INCIDENT: {
    label: 'Incidents',
    color: '#dc2626',
    pillClass: 'bg-red-100 text-red-900 border-red-300'
  },
  DISTRESS: {
    label: 'Distress',
    color: '#ea580c',
    pillClass: 'bg-orange-100 text-orange-900 border-orange-300'
  },
  SHELTER: {
    label: 'Shelters',
    color: '#059669',
    pillClass: 'bg-emerald-100 text-emerald-900 border-emerald-300'
  },
  RESOURCE: {
    label: 'Resources',
    color: '#2563eb',
    pillClass: 'bg-blue-100 text-blue-900 border-blue-300'
  },
  ALERT: {
    label: 'Alerts',
    color: '#7c3aed',
    pillClass: 'bg-purple-100 text-purple-900 border-purple-300'
  }
};

export function OperationsMap({
  title,
  markers,
  enabledLayers = ['INCIDENT', 'DISTRESS', 'SHELTER', 'RESOURCE', 'ALERT'],
  emptyMessage = 'No geocoded coordinates available for the active filters.'
}: OperationsMapProps) {
  const [activeLayers, setActiveLayers] = useState<Set<MapLayerType>>(
    () => new Set(enabledLayers)
  );
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [zoom, setZoom] = useState<number>(1);
  const [viewMode, setViewMode] = useState<'STREET' | 'PLOT'>('STREET');
  const [leafletFailed, setLeafletFailed] = useState(false);
  const leafletElRef = useRef<HTMLDivElement | null>(null);
  const leafletMapRef = useRef<L.Map | null>(null);
  const leafletLayerGroupRef = useRef<L.LayerGroup | null>(null);

  const visibleMarkers = useMemo(
    () =>
      markers.filter(
        (m) =>
          activeLayers.has(m.layer) &&
          Number.isFinite(m.latitude) &&
          Number.isFinite(m.longitude)
      ),
    [markers, activeLayers]
  );

  const bounds = useMemo(() => {
    if (visibleMarkers.length === 0) {
      return { minLat: 8.0, maxLat: 13.6, minLng: 76.2, maxLng: 80.5 };
    }
    const lats = visibleMarkers.map((m) => m.latitude);
    const lngs = visibleMarkers.map((m) => m.longitude);
    const minLat = Math.min(...lats);
    const maxLat = Math.max(...lats);
    const minLng = Math.min(...lngs);
    const maxLng = Math.max(...lngs);
    const padLat = Math.max(0.08, (maxLat - minLat) * 0.18) / zoom;
    const padLng = Math.max(0.08, (maxLng - minLng) * 0.18) / zoom;
    return {
      minLat: minLat - padLat,
      maxLat: maxLat + padLat,
      minLng: minLng - padLng,
      maxLng: maxLng + padLng
    };
  }, [visibleMarkers, zoom]);

  const selectedMarker = visibleMarkers.find((m) => m.id === selectedId) ?? visibleMarkers[0] ?? null;
  const useStreetMap = viewMode === 'STREET' && !leafletFailed;

  useEffect(() => {
    const el = leafletElRef.current;
    if (!useStreetMap || !el || visibleMarkers.length === 0) {
      if (leafletMapRef.current) {
        leafletMapRef.current.remove();
        leafletMapRef.current = null;
        leafletLayerGroupRef.current = null;
      }
      return;
    }

    try {
      if (!leafletMapRef.current) {
        const map = L.map(el, {
          center: [11.1271, 78.6569],
          zoom: 7,
          zoomControl: false
        });
        L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
          attribution: '&copy; OpenStreetMap contributors',
          maxZoom: 19
        }).addTo(map);
        leafletLayerGroupRef.current = L.layerGroup().addTo(map);
        leafletMapRef.current = map;
        setTimeout(() => map.invalidateSize(), 120);
      }

      const map = leafletMapRef.current;
      const group = leafletLayerGroupRef.current;
      if (!map || !group) return;
      group.clearLayers();

      for (const marker of visibleMarkers) {
        const meta = LAYER_META[marker.layer];
        const isSelected = selectedMarker?.id === marker.id;
        const icon = L.divIcon({
          className: 'orbitra-ops-marker',
          html: `<span style="display:inline-flex;align-items:center;justify-content:center;width:${isSelected ? 22 : 16}px;height:${isSelected ? 22 : 16}px;border-radius:9999px;background:${meta.color};border:2.5px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,0.45);"></span>`,
          iconSize: [isSelected ? 22 : 16, isSelected ? 22 : 16],
          iconAnchor: [isSelected ? 11 : 8, isSelected ? 11 : 8]
        });
        const lMarker = L.marker([marker.latitude, marker.longitude], { icon });
        lMarker.on('click', () => setSelectedId(marker.id));
        lMarker.bindTooltip(`${marker.title} (${meta.label})`);
        lMarker.addTo(group);
      }

      if (visibleMarkers.length === 1) {
        map.setView([visibleMarkers[0]!.latitude, visibleMarkers[0]!.longitude], 13);
      } else {
        const latLngs = visibleMarkers.map((m) => [m.latitude, m.longitude] as [number, number]);
        map.fitBounds(L.latLngBounds(latLngs), { padding: [28, 28], maxZoom: 14 });
      }
    } catch {
      setLeafletFailed(true);
    }
  }, [useStreetMap, visibleMarkers, selectedMarker?.id]);

  useEffect(() => {
    return () => {
      if (leafletMapRef.current) {
        leafletMapRef.current.remove();
        leafletMapRef.current = null;
        leafletLayerGroupRef.current = null;
      }
    };
  }, []);

  const toggleLayer = (layer: MapLayerType) => {
    setActiveLayers((prev) => {
      const next = new Set(prev);
      if (next.has(layer)) {
        next.delete(layer);
      } else {
        next.add(layer);
      }
      return next;
    });
  };

  const projectX = (lng: number) => {
    const span = Math.max(0.001, bounds.maxLng - bounds.minLng);
    return 40 + ((lng - bounds.minLng) / span) * 520;
  };
  const projectY = (lat: number) => {
    const span = Math.max(0.001, bounds.maxLat - bounds.minLat);
    return 280 - ((lat - bounds.minLat) / span) * 240;
  };

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-bold text-slate-900">{title}</h3>
          <p className="text-xs text-slate-600">
            Interactive WGS84 coordinate view ({visibleMarkers.length} markers visible)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!leafletFailed ? (
            <button
              type="button"
              onClick={() => setViewMode((m) => (m === 'STREET' ? 'PLOT' : 'STREET'))}
              className="min-h-[36px] rounded-lg border border-[#EAE8F1] bg-[#F4F2FA] px-2.5 py-1 text-xs font-semibold text-[#6257D9] hover:bg-[#EAE8F1]"
            >
              {useStreetMap ? 'Coordinate Plot' : 'Street Map'}
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => {
              if (useStreetMap && leafletMapRef.current) {
                leafletMapRef.current.zoomIn();
              } else {
                setZoom((z) => Math.min(4, Number((z + 0.5).toFixed(1))));
              }
            }}
            className="min-h-[36px] rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-800 hover:bg-slate-100"
          >
            Zoom +
          </button>
          <button
            type="button"
            onClick={() => {
              if (useStreetMap && leafletMapRef.current) {
                leafletMapRef.current.zoomOut();
              } else {
                setZoom((z) => Math.max(0.5, Number((z - 0.5).toFixed(1))));
              }
            }}
            className="min-h-[36px] rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-800 hover:bg-slate-100"
          >
            Zoom −
          </button>
          <button
            type="button"
            onClick={() => {
              if (useStreetMap && leafletMapRef.current && visibleMarkers.length > 0) {
                const latLngs = visibleMarkers.map((m) => [m.latitude, m.longitude] as [number, number]);
                leafletMapRef.current.fitBounds(L.latLngBounds(latLngs), { padding: [28, 28], maxZoom: 14 });
              } else {
                setZoom(1);
              }
            }}
            className="min-h-[36px] rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-800 hover:bg-slate-100"
          >
            Reset
          </button>
        </div>
      </div>

      {/* Layer Controls */}
      <div className="flex flex-wrap gap-2" role="group" aria-label="Map layer filters">
        {enabledLayers.map((layer) => {
          const meta = LAYER_META[layer];
          const active = activeLayers.has(layer);
          const count = markers.filter((m) => m.layer === layer).length;
          return (
            <button
              key={layer}
              type="button"
              aria-pressed={active}
              onClick={() => toggleLayer(layer)}
              className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold transition ${
                active
                  ? meta.pillClass
                  : 'border-slate-200 bg-slate-50 text-slate-400 hover:bg-slate-100'
              }`}
            >
              <span
                className="inline-block h-2.5 w-2.5 rounded-full"
                style={{ backgroundColor: active ? meta.color : '#94a3b8' }}
              />
              {meta.label} ({count})
            </button>
          );
        })}
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        {/* Coordinate Canvas / Street Map */}
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-slate-950 lg:col-span-2">
          {visibleMarkers.length === 0 ? (
            <div className="flex h-72 items-center justify-center p-6 text-center text-sm text-slate-300">
              {emptyMessage}
            </div>
          ) : useStreetMap ? (
            <div
              ref={leafletElRef}
              role="img"
              aria-label={title}
              className="h-72 w-full bg-slate-100 z-0"
            />
          ) : (
            <svg
              viewBox="0 0 600 320"
              className="h-72 w-full select-none"
              role="img"
              aria-label={title}
            >
              {/* Subtle coordinate grid */}
              {[80, 140, 200, 260].map((y) => (
                <line
                  key={`hy-${y}`}
                  x1="20"
                  y1={y}
                  x2="580"
                  y2={y}
                  stroke="#1e293b"
                  strokeDasharray="4 4"
                />
              ))}
              {[120, 240, 360, 480].map((x) => (
                <line
                  key={`vx-${x}`}
                  x1={x}
                  y1="20"
                  x2={x}
                  y2="300"
                  stroke="#1e293b"
                  strokeDasharray="4 4"
                />
              ))}

              {visibleMarkers.map((marker) => {
                const cx = Math.max(28, Math.min(572, projectX(marker.longitude)));
                const cy = Math.max(28, Math.min(292, projectY(marker.latitude)));
                const isSelected = selectedMarker?.id === marker.id;
                const fill = LAYER_META[marker.layer].color;
                return (
                  <g
                    key={marker.id}
                    className="cursor-pointer"
                    onClick={() => setSelectedId(marker.id)}
                  >
                    {isSelected && (
                      <circle cx={cx} cy={cy} r={14} fill={fill} fillOpacity={0.25} />
                    )}
                    <circle
                      cx={cx}
                      cy={cy}
                      r={isSelected ? 8 : 6}
                      fill={fill}
                      stroke="#ffffff"
                      strokeWidth={isSelected ? 2.5 : 1.5}
                    />
                    <title>
                      {marker.title} ({marker.latitude.toFixed(4)}, {marker.longitude.toFixed(4)})
                    </title>
                  </g>
                );
              })}

              <text x="24" y="310" className="fill-slate-400 text-[10px]">
                Lat {bounds.minLat.toFixed(2)}..{bounds.maxLat.toFixed(2)} | Lng{' '}
                {bounds.minLng.toFixed(2)}..{bounds.maxLng.toFixed(2)}
              </text>
            </svg>
          )}
        </div>

        {/* Selected Marker Detail Panel */}
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
          <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500">
            Selected Marker Details
          </h4>
          {selectedMarker ? (
            <div className="mt-3 space-y-2.5 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`rounded-md border px-2 py-0.5 text-xs font-bold ${
                    LAYER_META[selectedMarker.layer].pillClass
                  }`}
                >
                  {LAYER_META[selectedMarker.layer].label}
                </span>
                {selectedMarker.isSimulated && (
                  <StatusBadge variant="SIMULATED" label="[SIMULATED]" />
                )}
              </div>
              <p className="font-bold text-slate-900">{selectedMarker.title}</p>
              {selectedMarker.subtitle && (
                <p className="text-xs text-slate-600">{selectedMarker.subtitle}</p>
              )}
              <p className="font-mono text-xs text-slate-700">
                {selectedMarker.latitude.toFixed(5)}, {selectedMarker.longitude.toFixed(5)}
              </p>
              {selectedMarker.status && (
                <p className="text-xs text-slate-700">
                  Status: <strong>{selectedMarker.status}</strong>
                </p>
              )}
              {selectedMarker.details && (
                <dl className="space-y-1 border-t border-slate-200 pt-2 text-xs">
                  {Object.entries(selectedMarker.details).map(([k, v]) =>
                    v !== undefined && v !== null ? (
                      <div key={k} className="flex justify-between gap-2">
                        <dt className="text-slate-500">{k}</dt>
                        <dd className="font-semibold text-slate-800">{String(v)}</dd>
                      </div>
                    ) : null
                  )}
                </dl>
              )}
              <a
                href={`https://www.openstreetmap.org/?mlat=${selectedMarker.latitude}&mlon=${selectedMarker.longitude}#map=15/${selectedMarker.latitude}/${selectedMarker.longitude}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-block pt-1 text-xs font-semibold text-blue-700 hover:underline"
              >
                Open in OpenStreetMap ↗
              </a>
            </div>
          ) : (
            <p className="mt-3 text-xs text-slate-500">
              Select a marker on the map to inspect coordinates and status details.
            </p>
          )}
        </div>
      </div>
    </section>
  );
}
