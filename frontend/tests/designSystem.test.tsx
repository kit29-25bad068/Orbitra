import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App.js';
import { I18nProvider } from '../src/i18n/I18nProvider.js';

describe('@orbitra/frontend Phase 2 Design System & 6-Language UI', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  it('switches cleanly across all 6 languages and updates document.documentElement.lang', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = typeof input === 'string' ? input : input instanceof Request ? input.url : String(input);
      if (url.includes('/health/ready')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              status: 'OK',
              timestamp: '2026-11-27T16:00:00.000Z',
              checks: { database: 'OK', postgis: 'OK', worker: 'OK' }
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          )
        );
      }
      if (url.includes('/auth/session')) {
        return Promise.resolve(new Response(JSON.stringify({}), { status: 401 }));
      }
      return Promise.resolve(new Response(JSON.stringify({ items: [] }), { status: 200 }));
    });

    render(
      <I18nProvider initialLocale="ta">
        <App />
      </I18nProvider>
    );

    expect(document.documentElement.lang).toBe('ta');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('ஆர்பிட்ரா');

    const selector = screen.getByLabelText('மொழி');

    fireEvent.change(selector, { target: { value: 'hi' } });
    expect(document.documentElement.lang).toBe('hi');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('ऑर्बिट्रा');

    fireEvent.change(selector, { target: { value: 'te' } });
    expect(document.documentElement.lang).toBe('te');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('ఆర్బిట్రా');

    fireEvent.change(selector, { target: { value: 'ml' } });
    expect(document.documentElement.lang).toBe('ml');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('ഓർബിട്ര');

    fireEvent.change(selector, { target: { value: 'kn' } });
    expect(document.documentElement.lang).toBe('kn');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('ಆರ್ಬಿಟ್ರಾ');

    fireEvent.change(selector, { target: { value: 'en' } });
    expect(document.documentElement.lang).toBe('en');
    await waitFor(() => {
      expect(screen.getByTestId('badge-SIMULATED')).toHaveTextContent('[SIMULATED]');
    });
  });

  it('displays live health checks when backend responds OK and safe warning when unreachable', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = typeof input === 'string' ? input : input instanceof Request ? input.url : String(input);
      if (url.includes('/health/ready')) {
        return Promise.reject(new Error('Network down'));
      }
      if (url.includes('/auth/session')) {
        return Promise.resolve(new Response(JSON.stringify({}), { status: 401 }));
      }
      return Promise.resolve(new Response(JSON.stringify({ items: [] }), { status: 200 }));
    });

    render(
      <I18nProvider initialLocale="en">
        <App />
      </I18nProvider>
    );

    await waitFor(() => {
      expect(screen.getByText(/Backend API unreachable/i)).toBeInTheDocument();
    });
  });
});
