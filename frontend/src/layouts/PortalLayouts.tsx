import React, { useState } from 'react';
import type { SessionInfoResponse } from '@orbitra/shared';
import type { PageRoute, PortalKind } from '../app/routes.js';
import { LanguageSwitcher } from '../components/LanguageSwitcher.js';
import { OfflineHonestyBanner } from '../components/OfflineHonestyBanner.js';
import { useI18n } from '../i18n/I18nProvider.js';

export interface NavItem {
  route: PageRoute;
  label: string;
  accent?: 'danger' | 'default';
  badgeCount?: number;
}

export interface CrossPortalLink {
  label: string;
  href: string;
}

export interface PortalLayoutProps {
  portal: PortalKind;
  portalLabel: string;
  portalAccentBg: string;
  layoutMode?: 'topbar' | 'sidebar' | 'mobile-first';
  navItems: NavItem[];
  secondaryNavItems?: NavItem[];
  secondaryNavTitle?: string;
  crossPortalLinks?: CrossPortalLink[];
  showStaffPortalsButton?: boolean;
  currentRoute: PageRoute;
  pageTitle: string;
  pageSubtitle: string;
  isOnline: boolean;
  totalQueuedCount: number;
  storageWarning: string | null;
  syncingNow: boolean;
  onSyncNow: () => void;
  selectedRegionName: string;
  session: SessionInfoResponse | null;
  onLogout: () => void;
  onNavigate: (route: PageRoute) => void;
  mobileBottomBar?: boolean | undefined;
  children: React.ReactNode;
}

export function PortalLayout({
  portalLabel,
  portalAccentBg,
  layoutMode = 'topbar',
  navItems,
  secondaryNavItems = [],
  crossPortalLinks = [],
  showStaffPortalsButton = true,
  currentRoute,
  pageTitle,
  pageSubtitle,
  isOnline,
  totalQueuedCount,
  storageWarning,
  syncingNow,
  onSyncNow,
  selectedRegionName,
  session,
  onLogout,
  onNavigate,
  mobileBottomBar = false,
  children
}: PortalLayoutProps) {
  const { t } = useI18n();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const linkClass = (target: PageRoute, accent: 'danger' | 'default' = 'default') => {
    const active = currentRoute === target;
    if (active) {
      if (accent === 'danger') {
        return 'inline-flex min-h-[40px] items-center rounded-xl border border-[#D94B55] bg-[#D94B55] px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm sm:text-sm';
      }
      return 'inline-flex min-h-[40px] items-center rounded-xl border border-[#6257D9] bg-[#6257D9] px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm sm:text-sm';
    }
    if (accent === 'danger') {
      return 'inline-flex min-h-[40px] items-center rounded-xl border border-[#D94B55]/30 bg-[#D94B55]/10 px-3.5 py-1.5 text-xs font-semibold text-[#D94B55] hover:bg-[#D94B55] hover:text-white transition-colors sm:text-sm';
    }
    return 'inline-flex min-h-[40px] items-center rounded-xl px-3.5 py-1.5 text-xs font-medium text-[#25263A] hover:bg-[#F4F2FA] hover:text-[#6257D9] transition-colors sm:text-sm';
  };

  const secondaryLinkClass = (target: PageRoute) => {
    const active = currentRoute === target;
    return active
      ? 'inline-flex min-h-[34px] items-center rounded-lg border border-[#6257D9]/40 bg-[#6257D9]/10 px-3 py-1 text-xs font-semibold text-[#6257D9]'
      : 'inline-flex min-h-[34px] items-center rounded-lg border border-[#EAE8F1] bg-white px-3 py-1 text-xs font-medium text-[#77798B] hover:bg-[#F4F2FA] hover:text-[#25263A]';
  };

  const handleNavClick = (e: React.MouseEvent, target: PageRoute) => {
    e.preventDefault();
    setMobileMenuOpen(false);
    onNavigate(target);
  };

  const isSidebar = layoutMode === 'sidebar';

  return (
    <div className="min-h-screen w-full bg-[#F4F2FA] p-2 text-[#25263A] sm:p-4 lg:p-6">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-[#6257D9] focus:px-4 focus:py-2 focus:text-white"
      >
        {t('nav.skipToMain')}
      </a>

      {/* Floating Rounded White Application Workspace (Section 5 SaaS Composition) */}
      <div
        className={`mx-auto flex min-h-[calc(100vh-1rem)] w-full max-w-[1600px] overflow-hidden rounded-2xl border border-[#EAE8F1] bg-white shadow-sm sm:min-h-[calc(100vh-2rem)] lg:min-h-[calc(100vh-3rem)] ${
          isSidebar ? 'flex-col lg:flex-row' : 'flex-col'
        }`}
      >
        {/* Structured Sidebar (Volunteer / Coordinator / Administrator) */}
        {isSidebar && (
          <aside className="flex w-full flex-col justify-between border-b border-[#EAE8F1] bg-[#FAFAFE] text-[#25263A] lg:w-64 lg:shrink-0 lg:border-b-0 lg:border-r">
            <div>
              <div className="flex items-center justify-between border-b border-[#EAE8F1] px-4 py-4">
                <button
                  type="button"
                  onClick={() => onNavigate('/')}
                  className="flex items-center gap-3 rounded-xl text-left"
                >
                  <span
                    className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-base font-extrabold text-white shadow-sm ${portalAccentBg}`}
                  >
                    O
                  </span>
                  <div>
                    <span className="block text-sm font-bold text-[#25263A]">{t('app.name')}</span>
                    <span className="block text-[11px] font-semibold text-[#6257D9]">
                      {portalLabel}
                    </span>
                  </div>
                </button>
                <button
                  type="button"
                  aria-expanded={mobileMenuOpen}
                  aria-label="Toggle navigation menu"
                  onClick={() => setMobileMenuOpen((prev) => !prev)}
                  className="min-h-[38px] rounded-xl border border-[#EAE8F1] bg-white px-3 text-xs font-semibold text-[#25263A] lg:hidden"
                >
                  {mobileMenuOpen ? 'Close' : 'Menu'}
                </button>
              </div>

              <nav
                aria-label="Citizen Shell Navigation"
                className={`${mobileMenuOpen ? 'block' : 'hidden'} space-y-5 px-3 py-4 lg:block`}
              >
                <div className="space-y-1">
                  {navItems.map((item) => (
                    <a
                      key={item.route}
                      href={`#${item.route}`}
                      aria-current={currentRoute === item.route ? 'page' : undefined}
                      onClick={(e) => handleNavClick(e, item.route)}
                      className={`flex w-full items-center justify-between ${linkClass(item.route, item.accent ?? 'default')}`}
                    >
                      <span>{item.label}</span>
                      {typeof item.badgeCount === 'number' && item.badgeCount > 0 && (
                        <span className="ml-2 inline-flex min-w-[20px] items-center justify-center rounded-full bg-rose-600 px-1.5 py-0.5 text-[11px] font-bold text-white">
                          {item.badgeCount}
                        </span>
                      )}
                    </a>
                  ))}
                </div>
                {secondaryNavItems.length > 0 && (
                  <div className="space-y-1 border-t border-[#EAE8F1] pt-3">
                    {secondaryNavItems.map((item) => (
                      <a
                        key={item.route}
                        href={`#${item.route}`}
                        onClick={(e) => handleNavClick(e, item.route)}
                        className={`flex w-full ${secondaryLinkClass(item.route)}`}
                      >
                        {item.label}
                      </a>
                    ))}
                  </div>
                )}
                {crossPortalLinks.length > 0 && (
                  <div className="space-y-1.5 border-t border-[#EAE8F1] pt-4">
                    <p className="px-2 text-[11px] font-semibold uppercase tracking-wider text-[#77798B]">
                      Ecosystem Portals
                    </p>
                    {crossPortalLinks.map((ext) => (
                      <a
                        key={ext.href}
                        href={ext.href}
                        className="flex min-h-[34px] w-full items-center justify-between rounded-lg px-3 py-1.5 text-xs font-medium text-[#77798B] hover:bg-[#F4F2FA] hover:text-[#6257D9]"
                      >
                        <span>{ext.label}</span>
                        <span aria-hidden="true">↗</span>
                      </a>
                    ))}
                  </div>
                )}
              </nav>
            </div>

            <div className="hidden border-t border-[#EAE8F1] px-4 py-3 text-[11px] text-[#77798B] lg:block">
              <p className="font-semibold text-[#25263A]">Region Scope</p>
              <p className="truncate">{selectedRegionName}</p>
            </div>
          </aside>
        )}

        <div className="flex min-w-0 flex-1 flex-col">
          {/* Top Header */}
          <header className="sticky top-0 z-30 w-full border-b border-[#EAE8F1] bg-white/95 backdrop-blur">
            <div className="flex w-full flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-6 lg:px-8">
              <div className="flex items-center gap-3">
                {!isSidebar && (
                  <button
                    type="button"
                    onClick={() => onNavigate('/')}
                    className="flex items-center gap-3 rounded-xl text-left focus:outline-none focus:ring-2 focus:ring-[#6257D9]"
                  >
                    <span
                      className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-base font-extrabold text-white shadow-sm ${portalAccentBg}`}
                    >
                      O
                    </span>
                    <div>
                      <div className="flex items-center gap-2">
                        <h1 className="text-base font-bold tracking-tight text-[#25263A] sm:text-lg">
                          {t('app.name')}
                        </h1>
                        <span className="rounded-lg border border-[#EAE8F1] bg-[#F4F2FA] px-2.5 py-0.5 text-[11px] font-semibold text-[#6257D9]">
                          {pageTitle}
                        </span>
                      </div>
                      <p className="text-xs text-[#77798B]">{pageSubtitle}</p>
                    </div>
                  </button>
                )}
                {isSidebar && (
                  <div>
                    <h1 className="text-base font-bold tracking-tight text-[#25263A] sm:text-lg">
                      {pageTitle}
                    </h1>
                    <p className="text-xs text-[#77798B]">{pageSubtitle}</p>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold ${
                    isOnline
                      ? 'border-[#239B73]/30 bg-[#239B73]/10 text-[#239B73]'
                      : 'border-[#E5A33B]/30 bg-[#E5A33B]/10 text-[#B45309]'
                  }`}
                >
                  <span
                    className={`h-2 w-2 rounded-full ${isOnline ? 'bg-[#239B73]' : 'bg-[#E5A33B]'}`}
                  />
                  {isOnline ? 'Online' : 'Offline Mode'}
                </span>
                <span className="hidden rounded-full border border-[#EAE8F1] bg-[#F4F2FA] px-3 py-1 text-xs font-medium text-[#25263A] md:inline-flex">
                  {selectedRegionName}
                </span>
                <LanguageSwitcher />

                {session ? (
                  <div className="flex items-center gap-2 rounded-xl border border-[#EAE8F1] bg-[#F4F2FA] px-2.5 py-1">
                    <span className="hidden text-xs font-semibold text-[#25263A] sm:inline">
                      {session.fullName} ({session.role})
                    </span>
                    <button
                      type="button"
                      onClick={onLogout}
                      className="min-h-[32px] rounded-lg border border-[#EAE8F1] bg-white px-2.5 py-1 text-xs font-semibold text-[#25263A] hover:bg-[#EAE8F1]"
                    >
                      Log Out
                    </button>
                  </div>
                ) : (
                  showStaffPortalsButton && (
                    <button
                      type="button"
                      onClick={() => onNavigate('/portals')}
                      className="min-h-[38px] rounded-xl border border-[#EAE8F1] bg-[#F4F2FA] px-3 py-1.5 text-xs font-semibold text-[#6257D9] hover:bg-[#EAE8F1]"
                    >
                      Staff Portals
                    </button>
                  )
                )}

                {!isSidebar && (
                  <button
                    type="button"
                    aria-expanded={mobileMenuOpen}
                    aria-label="Toggle navigation menu"
                    onClick={() => setMobileMenuOpen((prev) => !prev)}
                    className="min-h-[38px] rounded-xl border border-[#EAE8F1] bg-[#F4F2FA] px-3 text-xs font-semibold text-[#25263A] lg:hidden"
                  >
                    {mobileMenuOpen ? 'Close' : 'Menu'}
                  </button>
                )}
              </div>
            </div>

            {/* Single-Row Top Navigation (Citizen & Responder) */}
            {!isSidebar && (
              <nav
                aria-label="Citizen Shell Navigation"
                className={`${
                  mobileMenuOpen ? 'block' : 'hidden'
                } border-t border-[#EAE8F1] bg-[#FAFAFE] px-4 py-2 sm:px-6 lg:block lg:px-8`}
              >
                <div className="flex w-full flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {navItems.map((item) => (
                      <a
                        key={item.route}
                        href={`#${item.route}`}
                        aria-current={currentRoute === item.route ? 'page' : undefined}
                        onClick={(e) => handleNavClick(e, item.route)}
                        className={linkClass(item.route, item.accent ?? 'default')}
                      >
                        {item.label}
                      </a>
                    ))}
                  </div>

                  {(secondaryNavItems.length > 0 || crossPortalLinks.length > 0) && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      {secondaryNavItems.map((item) => (
                        <a
                          key={item.route}
                          href={`#${item.route}`}
                          aria-current={currentRoute === item.route ? 'page' : undefined}
                          onClick={(e) => handleNavClick(e, item.route)}
                          className={secondaryLinkClass(item.route)}
                        >
                          {item.label}
                        </a>
                      ))}
                      {crossPortalLinks.map((ext) => (
                        <a
                          key={ext.href}
                          href={ext.href}
                          className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-[#EAE8F1] bg-white px-3 py-1 text-xs font-medium text-[#6257D9] hover:bg-[#F4F2FA]"
                        >
                          <span>{ext.label}</span>
                          <span aria-hidden="true">↗</span>
                        </a>
                      ))}
                    </div>
                  )}
                </div>
              </nav>
            )}
          </header>

          {/* Workspace Main Content */}
          <main
            id="main-content"
            className={`w-full flex-1 space-y-5 bg-white px-4 py-5 sm:px-6 lg:px-8 ${
              mobileBottomBar ? 'pb-24 lg:pb-6' : ''
            }`}
          >
            <OfflineHonestyBanner
              isOnline={isOnline}
              hasLocalUnsyncedItems={!isOnline || totalQueuedCount > 0}
              queuedCount={totalQueuedCount}
              storageWarning={storageWarning}
              syncingNow={syncingNow}
              onSyncNow={onSyncNow}
            />
            {children}
          </main>

          {mobileBottomBar && (
            <nav
              aria-label="Mobile Field Navigation"
              className="fixed bottom-0 left-0 right-0 z-30 flex border-t border-[#EAE8F1] bg-white shadow-lg lg:hidden"
            >
              {navItems.map((item) => {
                const active = currentRoute === item.route;
                return (
                  <button
                    key={item.route}
                    type="button"
                    onClick={() => onNavigate(item.route)}
                    className={`flex-1 py-3.5 text-center text-xs font-bold ${
                      active ? 'bg-[#6257D9] text-white' : 'text-[#25263A] hover:bg-[#F4F2FA]'
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </nav>
          )}

          <footer className="border-t border-[#EAE8F1] bg-[#FAFAFE] px-4 py-3 sm:px-6 lg:px-8">
            <div className="flex w-full flex-wrap items-center justify-between gap-4 text-xs text-[#77798B]">
              <span>
                {t('app.name')} — {t('app.tagline')} ({portalLabel})
              </span>
              <span>Deterministic Mode (AI Disabled) • SMS Deferred • Privacy Minimized</span>
            </div>
          </footer>
        </div>
      </div>
    </div>
  );
}
