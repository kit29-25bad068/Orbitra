export type OrbitraPortalKey = 'citizen' | 'volunteer' | 'coordinator' | 'responder' | 'administrator';

export interface PortalEndpointInfo {
  key: OrbitraPortalKey;
  name: string;
  localPort: number;
  localUrl: string;
  prodDomain: string;
  prodUrl: string;
}

export const ORBITRA_PORTALS: Record<OrbitraPortalKey, PortalEndpointInfo> = {
  citizen: {
    key: 'citizen',
    name: 'Citizen Portal',
    localPort: 5173,
    localUrl: 'http://localhost:5173',
    prodDomain: 'citizen.orbitra.in',
    prodUrl: 'https://citizen.orbitra.in'
  },
  volunteer: {
    key: 'volunteer',
    name: 'Volunteer Portal',
    localPort: 5174,
    localUrl: 'http://localhost:5174',
    prodDomain: 'volunteer.orbitra.in',
    prodUrl: 'https://volunteer.orbitra.in'
  },
  coordinator: {
    key: 'coordinator',
    name: 'Coordinator Portal',
    localPort: 5175,
    localUrl: 'http://localhost:5175',
    prodDomain: 'coordinator.orbitra.in',
    prodUrl: 'https://coordinator.orbitra.in'
  },
  responder: {
    key: 'responder',
    name: 'Field Responder Portal',
    localPort: 5176,
    localUrl: 'http://localhost:5176',
    prodDomain: 'responder.orbitra.in',
    prodUrl: 'https://responder.orbitra.in'
  },
  administrator: {
    key: 'administrator',
    name: 'Administrator Portal',
    localPort: 5177,
    localUrl: 'http://localhost:5177',
    prodDomain: 'admin.orbitra.in',
    prodUrl: 'https://admin.orbitra.in'
  }
};

export function getPortalUrl(
  key: OrbitraPortalKey,
  env: Record<string, string | boolean | undefined> = {}
): string {
  const envMap: Record<OrbitraPortalKey, string> = {
    citizen: 'VITE_CITIZEN_URL',
    volunteer: 'VITE_VOLUNTEER_URL',
    coordinator: 'VITE_COORDINATOR_URL',
    responder: 'VITE_RESPONDER_URL',
    administrator: 'VITE_ADMIN_URL'
  };
  const override = env[envMap[key]];
  if (typeof override === 'string' && override.trim().length > 0) {
    return override.trim().replace(/\/+$/, '');
  }
  const info = ORBITRA_PORTALS[key];
  if (typeof window !== 'undefined' && window.location.hostname.endsWith('orbitra.in')) {
    return info.prodUrl;
  }
  return info.localUrl;
}
