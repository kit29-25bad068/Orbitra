export const SUPPORTED_LOCALES = ['ta', 'en', 'hi', 'te', 'ml', 'kn'] as const;
export type SupportedLocale = (typeof SUPPORTED_LOCALES)[number];

export interface LocaleMetadata {
  code: SupportedLocale;
  nativeName: string;
  englishName: string;
  scriptLabel: string;
}

export const LOCALE_METADATA: Record<SupportedLocale, LocaleMetadata> = {
  ta: { code: 'ta', nativeName: 'தமிழ்', englishName: 'Tamil', scriptLabel: 'Tamil' },
  en: { code: 'en', nativeName: 'English', englishName: 'English', scriptLabel: 'Latin' },
  hi: { code: 'hi', nativeName: 'हिन्दी', englishName: 'Hindi', scriptLabel: 'Devanagari' },
  te: { code: 'te', nativeName: 'తెలుగు', englishName: 'Telugu', scriptLabel: 'Telugu' },
  ml: { code: 'ml', nativeName: 'മലയാളം', englishName: 'Malayalam', scriptLabel: 'Malayalam' },
  kn: { code: 'kn', nativeName: 'ಕನ್ನಡ', englishName: 'Kannada', scriptLabel: 'Kannada' }
};

export interface Phase2TranslationKeys {
  'app.name': string;
  'app.tagline': string;
  'app.phaseBadge': string;
  'nav.skipToMain': string;
  'nav.languageLabel': string;
  'status.online': string;
  'status.offlineCached': string;
  'status.localOnlyBanner': string;
  'status.simulatedBadge': string;
  'status.serverConfirmed': string;
  'tier.official': string;
  'tier.reviewedSimplified': string;
  'tier.translated': string;
  'tier.aiDisabledNote': string;
  'health.heading': string;
  'health.database': string;
  'health.postgis': string;
  'health.worker': string;
  'health.checkAction': string;
  'privacy.notice': string;
  'actions.dismiss': string;
  'auth.loginHeading': string;
  'auth.identifierLabel': string;
  'auth.passwordLabel': string;
  'auth.loginAction': string;
  'auth.logoutAction': string;
  'auth.forgotPasswordLink': string;
  'auth.resetPasswordHeading': string;
  'auth.signedInAs': string;
  'volunteer.registerHeading': string;
  'volunteer.fullNameLabel': string;
  'volunteer.phoneLabel': string;
  'volunteer.emailOptionalLabel': string;
  'volunteer.skillsLabel': string;
  'volunteer.regionLabel': string;
  'volunteer.registerAction': string;
  'volunteer.statusLabel': string;
  'volunteer.pendingGateNotice': string;
  'volunteer.verifiedNotice': string;
  'volunteer.opportunitiesHeading': string;
  'coordinator.verifyHeading': string;
  'coordinator.approveAction': string;
  'coordinator.rejectAction': string;
  'regions.heading': string;
  'regions.selectDistrict': string;
  'nav.tabPreparedness': string;
  'nav.tabShelters': string;
  'nav.tabFamilyCard': string;
  'nav.tabAccountOps': string;
  'prep.heading': string;
  'prep.contactsHeading': string;
  'prep.audioHeading': string;
  'prep.audioFallbackNotice': string;
  'prep.noGuides': string;
  'shelters.heading': string;
  'shelters.staleWarning': string;
  'shelters.verifiedAtLabel': string;
  'shelters.unverifiedNotice': string;
  'shelters.updateAction': string;
  'shelters.createHeading': string;
  'shelters.noShelters': string;
  'familyCard.heading': string;
  'familyCard.zeroSyncNotice': string;
  'familyCard.sharedDeviceWarning': string;
  'familyCard.evictionNotice': string;
  'familyCard.saveAction': string;
  'familyCard.deleteAction': string;
  'familyCard.deletedNotice': string;
  'alerts.heading': string;
  'alerts.noAlerts': string;
  'alerts.fallbackNote': string;
  'alerts.liveStreamLabel': string;
  'alerts.pollingFallbackLabel': string;
  'alerts.coordinatorHeading': string;
  'alerts.authorAction': string;
  'alerts.includeSimulatedToggle': string;
  'alerts.translationHeading': string;
  'alerts.approveTranslationAction': string;
  'nav.tabReportHelp': string;
  'nav.tabTrackRequest': string;
  'distress.submitHeading': string;
  'distress.offlineQueueNotice': string;
  'distress.localQueueHeading': string;
  'distress.flushQueueAction': string;
  'distress.retryWithNewSecretAction': string;
  'distress.receiptTitle': string;
  'distress.secretOneTimeWarning': string;
  'distress.secretUnrecoverableNotice': string;
  'track.heading': string;
  'track.lookupAction': string;
  'track.appendHeading': string;
  'track.appendAction': string;
  'incidents.coordinatorHeading': string;
  'incidents.createAction': string;
  'incidents.verifyAction': string;
  'incidents.priorityOverrideAction': string;
  'ops.coordinatorHeading': string;
  'ops.registerResourceAction': string;
  'ops.createTeamAction': string;
  'ops.createInventoryAction': string;
  'ops.recordMovementAction': string;
  'ops.dispatchAssignmentAction': string;
  'ops.resolveConflictAction': string;
  'responder.heading': string;
  'responder.acceptAction': string;
  'responder.declineAction': string;
  'responder.startAction': string;
  'responder.sendUpdateAction': string;
  'responder.completeAction': string;
  'responder.conflictPurgeNotice': string;
  'offline.syncNowAction': string;
  'offline.quotaWarning': string;
  'notifications.heading': string;
  'notifications.markReadAction': string;
  'notifications.smsDeferredNotice': string;
  'analytics.heading': string;
  'admin.heading': string;
  'admin.usersHeading': string;
  'admin.auditLogsHeading': string;
  'admin.dlqHeading': string;
  'admin.purgeHeading': string;
  'admin.configHeading': string;
}

export type TranslationKey = keyof Phase2TranslationKeys;
