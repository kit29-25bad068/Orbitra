import React from 'react';
import type { PageRoute } from '../../app/routes.js';
import { Button } from '../../components/Button.js';
import { LanguageSwitcher } from '../../components/LanguageSwitcher.js';
import { StatusBadge } from '../../components/StatusBadge.js';
import { useI18n } from '../../i18n/I18nProvider.js';

export interface CitizenEntryGatewayPageProps {
  isOnline: boolean;
  onNavigate: (route: PageRoute) => void;
  title?: string;
  backRoute?: PageRoute;
  children?: React.ReactNode;
}

/**
 * Clean front-page gateway for the Citizen Portal (`http://localhost:5173/`).
 * Shows the two primary citizen paths (Quick Emergency without login vs. Optional Citizen Account)
 * before entering the inner Citizen Portal dashboard, matching the pre-login entry structure of the other portals.
 */
export function CitizenEntryGatewayPage({
  isOnline,
  onNavigate,
  title = 'Citizen Emergency Portal',
  backRoute,
  children
}: CitizenEntryGatewayPageProps) {
  const { t } = useI18n();
  const hasChildren = React.Children.toArray(children).filter(Boolean).length > 0;

  return (
    <div className="min-h-screen w-full bg-[#F4F2FA] text-[#25263A] flex flex-col p-3 sm:p-6">
      <div className="mx-auto flex w-full max-w-5xl flex-1 flex-col overflow-hidden rounded-2xl border border-[#EAE8F1] bg-white shadow-sm">
        <header className="border-b border-[#EAE8F1] bg-white px-4 py-4 sm:px-8">
          <div className="flex w-full flex-wrap items-center justify-between gap-4">
            <button
              type="button"
              onClick={() => onNavigate('/')}
              className="flex items-center gap-3 text-left focus:outline-none focus:ring-2 focus:ring-[#6257D9] rounded-xl"
            >
              <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#6257D9] text-lg font-extrabold text-white shadow-sm">
                O
              </span>
              <div>
                <h1 className="text-lg font-bold tracking-tight text-[#25263A]">{t('app.name')}</h1>
                <p className="text-xs text-[#77798B]">
                  {title} • {t('app.tagline')}
                </p>
              </div>
            </button>

            <div className="flex flex-wrap items-center gap-3">
              {backRoute ? (
                <button
                  type="button"
                  onClick={() => onNavigate(backRoute)}
                  className="min-h-[40px] rounded-xl border border-[#EAE8F1] bg-[#F4F2FA] px-3.5 py-2 text-xs font-semibold text-[#6257D9] hover:bg-[#EAE8F1]"
                >
                  ← Back to Citizen Front Page
                </button>
              ) : null}
              <StatusBadge
                variant={isOnline ? 'OK' : 'LOCAL_ONLY'}
                label={isOnline ? 'Online' : 'Offline Ready'}
              />
              <LanguageSwitcher />
            </div>
          </div>
        </header>

        <main className="flex flex-1 flex-col items-center justify-center bg-[#FAFAFE] px-4 py-8 sm:px-8">
          {hasChildren ? (
            <div className="w-full max-w-2xl">{children}</div>
          ) : (
            <div className="w-full max-w-4xl space-y-6">
              <div className="text-center space-y-2">
                <span className="inline-flex items-center rounded-full bg-[#6257D9]/10 px-3 py-1 text-xs font-semibold text-[#6257D9]">
                  Public Emergency &amp; Citizen Assistance Gateway
                </span>
                <h2 className="text-2xl font-bold tracking-tight text-[#25263A] sm:text-3xl">
                  Choose How You Want to Continue
                </h2>
                <p className="mx-auto max-w-2xl text-xs leading-relaxed text-[#77798B] sm:text-sm">
                  You never need an account to ask for emergency help, track a report, check official alerts, or view nearby shelters.
                </p>
              </div>

              <section aria-label="Citizen Front Entry Options" className="grid gap-5 md:grid-cols-2">
                <div className="flex flex-col justify-between rounded-2xl border-2 border-[#D94B55]/40 bg-white p-6 shadow-sm">
                  <div>
                    <span className="inline-flex items-center rounded-full bg-[#D94B55]/10 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider text-[#D94B55]">
                      Path 1 • No Account Needed
                    </span>
                    <h3 className="mt-2.5 text-xl font-bold text-[#25263A]">
                      Quick Emergency Request
                    </h3>
                    <p className="mt-2 text-xs leading-relaxed text-[#77798B]">
                      Request immediate emergency assistance using fresh device GPS, district/village selection, manual address/landmark entry, or optional voice-to-text. Works offline via local queue.
                    </p>
                  </div>

                  <div className="mt-5 space-y-2.5">
                    <div className="flex flex-wrap gap-2">
                      <Button
                        type="button"
                        variant="danger"
                        onClick={() => onNavigate('/quick-emergency')}
                      >
                        Open Quick Emergency →
                      </Button>
                      <Button
                        type="button"
                        variant="secondary"
                        onClick={() => onNavigate('/report')}
                      >
                        Guided 5-Step Report
                      </Button>
                    </div>
                    <div className="flex flex-wrap items-center gap-3 pt-1 text-xs">
                      <button
                        type="button"
                        onClick={() => onNavigate('/track')}
                        className="font-semibold text-[#6257D9] underline"
                      >
                        Track Existing Request
                      </button>
                      <span className="text-[#EAE8F1]">|</span>
                      <button
                        type="button"
                        onClick={() => onNavigate('/citizen-home')}
                        className="font-semibold text-[#25263A] underline"
                      >
                        Enter Citizen Portal Overview →
                      </button>
                    </div>
                  </div>
                </div>

                <div className="flex flex-col justify-between rounded-2xl border border-[#6257D9]/35 bg-white p-6 shadow-sm">
                  <div>
                    <span className="inline-flex items-center rounded-full bg-[#6257D9]/10 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider text-[#6257D9]">
                      Path 2 • Optional Profile
                    </span>
                    <h3 className="mt-2.5 text-xl font-bold text-[#25263A]">
                      Citizen Emergency Profile
                    </h3>
                    <p className="mt-2 text-xs leading-relaxed text-[#77798B]">
                      Sign in or voluntarily register to manage your Home &amp; Workplace addresses, optional household member count &amp; residence type, privacy consent, and submitted report history.
                    </p>
                  </div>

                  <div className="mt-5 space-y-2.5">
                    <div className="flex flex-wrap gap-2">
                      <Button
                        type="button"
                        variant="primary"
                        onClick={() => onNavigate('/citizen-login')}
                      >
                        Citizen Sign In
                      </Button>
                      <Button
                        type="button"
                        variant="secondary"
                        onClick={() => onNavigate('/citizen-register')}
                      >
                        Optional Registration
                      </Button>
                    </div>
                    <div className="pt-1 text-xs">
                      <button
                        type="button"
                        onClick={() => onNavigate('/citizen-recovery')}
                        className="font-semibold text-[#6257D9] underline"
                      >
                        Account Recovery (Admin-Assisted)
                      </button>
                    </div>
                  </div>
                </div>
              </section>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}

export default CitizenEntryGatewayPage;
