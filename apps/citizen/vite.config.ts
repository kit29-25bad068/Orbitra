import { createPortalViteConfig } from '@orbitra/shared-config/viteBase';

export default createPortalViteConfig({
  portalTitle: 'ORBITRA Citizen Portal',
  shortName: 'ORBITRA Citizen',
  description: 'Connect • Inform • Protect — Public Emergency Alerts, Distress Intake & Shelters',
  port: 5173,
  themeColor: '#6257D9',
  offlinePublicCaching: true
});
