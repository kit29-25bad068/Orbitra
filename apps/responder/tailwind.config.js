import { orbitraTailwindTheme } from '@orbitra/shared-config/tailwindPreset';

export default {
  content: [
    './index.html',
    './src/**/*.{ts,tsx}',
    '../../frontend/src/**/*.{ts,tsx}'
  ],
  theme: orbitraTailwindTheme,
  plugins: []
};
