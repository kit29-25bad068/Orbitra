import type {
  PublicAlertSummary,
  PublicAlertTranslationItem,
  StaffAlertDetail,
  StaffAlertTranslationItem,
  SupportedLocale
} from '@orbitra/shared';
import type { Kysely, Transaction } from 'kysely';
import type { Phase2Database } from '../../db/types.js';
import { AppError } from '../../lib/errors.js';
import { createKyselyAuditOutboxRepo, recordTransactionalAuditEvent } from '../audit/index.js';
import type { AlertsRepository } from './alertsRepoTypes.js';

async function loadAlertTranslations(
  executor: Kysely<Phase2Database> | Transaction<Phase2Database>,
  alertIds: readonly string[],
  reviewedHumanOnly: boolean
): Promise<Map<string, StaffAlertTranslationItem[]>> {
  const byAlert = new Map<string, StaffAlertTranslationItem[]>();
  if (alertIds.length === 0) return byAlert;

  let query = executor
    .selectFrom('alert_translations')
    .select([
      'id',
      'alert_id',
      'language_code',
      'content_tier',
      'provenance',
      'is_reviewed',
      'reviewer_user_id',
      'content_version',
      'translated_title',
      'translated_body',
      'safety_instructions'
    ])
    .where('alert_id', 'in', [...alertIds]);

  if (reviewedHumanOnly) {
    query = query
      .where('is_reviewed', '=', true)
      .where('provenance', 'in', ['HUMAN_AUTHORED', 'HUMAN_TRANSLATED'])
      .where('content_tier', 'in', ['REVIEWED_SIMPLIFIED', 'TRANSLATED']);
  }

  const rows = await query.orderBy('content_version', 'desc').execute();
  for (const r of rows) {
    const arr = byAlert.get(r.alert_id) ?? [];
    arr.push({
      id: r.id,
      languageCode: r.language_code as SupportedLocale,
      contentTier: r.content_tier,
      provenance: r.provenance,
      isReviewed: r.is_reviewed,
      reviewerUserId: r.reviewer_user_id,
      contentVersion: r.content_version,
      translatedTitle: r.translated_title,
      translatedBody: r.translated_body,
      safetyInstructions: r.safety_instructions
    });
    byAlert.set(r.alert_id, arr);
  }
  return byAlert;
}

function mapStaffDetail(
  row: {
    id: string;
    region_id: string;
    source_type: StaffAlertDetail['sourceType'];
    hazard_category: StaffAlertDetail['hazardCategory'];
    severity: StaffAlertDetail['severity'];
    status: StaffAlertDetail['status'];
    is_simulated: boolean;
    official_title: string;
    official_body: string;
    source_language: string;
    author_user_id: string;
    validator_user_id: string | null;
    reviewer_user_id: string | null;
    authorizer_user_id: string | null;
    publisher_user_id: string | null;
    validated_at: Date | null;
    reviewed_at: Date | null;
    authorized_at: Date | null;
    issued_at: Date | null;
    expires_at: Date | null;
    version: number;
  },
  translations: StaffAlertTranslationItem[]
): StaffAlertDetail {
  return {
    id: row.id,
    regionId: row.region_id,
    sourceType: row.source_type,
    hazardCategory: row.hazard_category,
    severity: row.severity,
    status: row.status,
    isSimulated: row.is_simulated,
    officialTitle: row.official_title,
    officialBody: row.official_body,
    sourceLanguage: row.source_language as SupportedLocale,
    authorUserId: row.author_user_id,
    validatorUserId: row.validator_user_id,
    reviewerUserId: row.reviewer_user_id,
    authorizerUserId: row.authorizer_user_id,
    publisherUserId: row.publisher_user_id,
    validatedAt: row.validated_at ? row.validated_at.toISOString() : null,
    reviewedAt: row.reviewed_at ? row.reviewed_at.toISOString() : null,
    authorizedAt: row.authorized_at ? row.authorized_at.toISOString() : null,
    issuedAt: row.issued_at ? row.issued_at.toISOString() : null,
    expiresAt: row.expires_at ? row.expires_at.toISOString() : null,
    version: row.version,
    translations
  };
}

export function createKyselyAlertsRepo(db: Kysely<Phase2Database>): AlertsRepository {
  return {
    async listPublicAlerts({ regionId, cursor, limit }) {
      const fetchLimit = Math.min(Math.max(limit, 1), 100);
      const now = new Date();
      let query = db
        .selectFrom('alerts')
        .selectAll()
        .where('status', '=', 'PUBLISHED')
        .where('is_simulated', '=', false)
        .where((eb) => eb.or([eb('expires_at', 'is', null), eb('expires_at', '>', now)]));

      if (regionId) {
        query = query.where('region_id', '=', regionId);
      }
      if (cursor) {
        query = query.where('id', '>', cursor);
      }

      const rows = await query.orderBy('id', 'asc').limit(fetchLimit + 1).execute();
      const hasMore = rows.length > fetchLimit;
      const sliced = hasMore ? rows.slice(0, fetchLimit) : rows;
      const transMap = await loadAlertTranslations(
        db,
        sliced.map((r) => r.id),
        true
      );

      const items: PublicAlertSummary[] = sliced.map((r) => ({
        id: r.id,
        regionId: r.region_id,
        hazardCategory: r.hazard_category,
        severity: r.severity,
        status: 'PUBLISHED',
        isSimulated: false,
        officialTitle: r.official_title,
        officialBody: r.official_body,
        sourceLanguage: r.source_language as SupportedLocale,
        issuedAt: (r.issued_at ?? r.created_at).toISOString(),
        expiresAt: r.expires_at ? r.expires_at.toISOString() : null,
        translations: (transMap.get(r.id) ?? []) as PublicAlertTranslationItem[]
      }));

      return {
        items,
        nextCursor: hasMore ? (items.at(-1)?.id ?? null) : null,
        hasMore
      };
    },

    async getPublicAlert(alertId) {
      const now = new Date();
      const row = await db
        .selectFrom('alerts')
        .selectAll()
        .where('id', '=', alertId)
        .where('status', '=', 'PUBLISHED')
        .where('is_simulated', '=', false)
        .where((eb) => eb.or([eb('expires_at', 'is', null), eb('expires_at', '>', now)]))
        .executeTakeFirst();
      if (!row) return null;

      const transMap = await loadAlertTranslations(db, [row.id], true);
      return {
        id: row.id,
        regionId: row.region_id,
        hazardCategory: row.hazard_category,
        severity: row.severity,
        status: 'PUBLISHED',
        isSimulated: false,
        officialTitle: row.official_title,
        officialBody: row.official_body,
        sourceLanguage: row.source_language as SupportedLocale,
        issuedAt: (row.issued_at ?? row.created_at).toISOString(),
        expiresAt: row.expires_at ? row.expires_at.toISOString() : null,
        translations: (transMap.get(row.id) ?? []) as PublicAlertTranslationItem[]
      };
    },

    async listStaffAlerts({ regionIds, allowGlobalAdmin, includeSimulated, cursor, limit }) {
      const fetchLimit = Math.min(Math.max(limit, 1), 100);
      if (!allowGlobalAdmin && regionIds.length === 0) {
        return { items: [], nextCursor: null, hasMore: false };
      }

      let query = db.selectFrom('alerts').selectAll();
      if (!allowGlobalAdmin) {
        query = query.where('region_id', 'in', [...regionIds]);
      }
      if (!includeSimulated) {
        query = query.where('is_simulated', '=', false);
      }
      if (cursor) {
        query = query.where('id', '>', cursor);
      }

      const rows = await query.orderBy('id', 'asc').limit(fetchLimit + 1).execute();
      const hasMore = rows.length > fetchLimit;
      const sliced = hasMore ? rows.slice(0, fetchLimit) : rows;
      const transMap = await loadAlertTranslations(
        db,
        sliced.map((r) => r.id),
        false
      );

      const items = sliced.map((r) => mapStaffDetail(r, transMap.get(r.id) ?? []));
      return {
        items,
        nextCursor: hasMore ? (items.at(-1)?.id ?? null) : null,
        hasMore
      };
    },

    async getStaffAlert({ alertId, includeSimulated }) {
      let query = db.selectFrom('alerts').selectAll().where('id', '=', alertId);
      if (!includeSimulated) {
        query = query.where('is_simulated', '=', false);
      }
      const row = await query.executeTakeFirst();
      if (!row) return null;
      const transMap = await loadAlertTranslations(db, [row.id], false);
      return mapStaffDetail(row, transMap.get(row.id) ?? []);
    },

    async getAlertRegionId(alertId) {
      const row = await db
        .selectFrom('alerts')
        .select('region_id')
        .where('id', '=', alertId)
        .executeTakeFirst();
      return row?.region_id ?? null;
    },

    async getTranslationRegionId(translationId) {
      const row = await db
        .selectFrom('alert_translations as at')
        .innerJoin('alerts as a', 'a.id', 'at.alert_id')
        .select('a.region_id as regionId')
        .where('at.id', '=', translationId)
        .executeTakeFirst();
      return row?.regionId ?? null;
    },

    async createAlertDraft({ data, actorUserId, actorRole, correlationId }) {
      return db.transaction().execute(async (trx) => {
        const expectedType = data.isSimulated ? 'SIMULATED' : 'COORDINATOR';
        const sourceRow = await trx
          .selectFrom('alert_sources')
          .select(['id', 'source_type'])
          .where('source_type', '=', expectedType)
          .executeTakeFirst();
        if (!sourceRow) {
          throw AppError.badRequest(`Missing configured alert_source for ${expectedType}.`);
        }

        const expiresDate = data.expiresAt ? new Date(data.expiresAt) : null;
        if (expiresDate && expiresDate <= new Date()) {
          throw AppError.unprocessable('expiresAt must be in the future.');
        }

        const inserted = await trx
          .insertInto('alerts')
          .values({
            region_id: data.regionId,
            source_id: sourceRow.id,
            source_type: sourceRow.source_type,
            hazard_category: data.hazardCategory,
            severity: data.severity,
            status: 'DRAFT',
            is_simulated: data.isSimulated,
            official_title: data.officialTitle,
            official_body: data.officialBody,
            source_language: data.sourceLanguage,
            author_user_id: actorUserId,
            expires_at: expiresDate
          })
          .returningAll()
          .executeTakeFirstOrThrow();

        if (data.districtIds && data.districtIds.length > 0) {
          for (const dId of data.districtIds) {
            const districtOk = await trx
              .selectFrom('districts')
              .select('id')
              .where('id', '=', dId)
              .where('region_id', '=', data.regionId)
              .executeTakeFirst();
            if (!districtOk) {
              throw AppError.badRequest('All districtIds must belong to the alert regionId.');
            }
            await trx
              .insertInto('alert_geographies')
              .values({
                alert_id: inserted.id,
                region_id: data.regionId,
                district_id: dId,
                locality_id: null,
                is_simulated: data.isSimulated
              })
              .execute();
          }
        }

        await trx
          .insertInto('alert_status_history')
          .values({
            alert_id: inserted.id,
            is_simulated: inserted.is_simulated,
            from_status: null,
            to_status: 'DRAFT',
            actor_type: 'STAFF_USER',
            actor_user_id: actorUserId,
            reason: 'Initial draft authored'
          })
          .execute();

        await recordTransactionalAuditEvent(createKyselyAuditOutboxRepo(trx), {
          aggregateType: 'alert',
          aggregateId: inserted.id,
          actorType: 'STAFF_USER',
          actorUserId,
          actorRole,
          regionId: inserted.region_id,
          actionCode: 'ALERT_DRAFT_CREATED',
          metadata: { isSimulated: inserted.is_simulated, severity: inserted.severity },
          correlationId
        });

        return mapStaffDetail(inserted, []);
      });
    },

    async patchAlertDraft({ alertId, data, actorUserId, actorRole, correlationId }) {
      return db.transaction().execute(async (trx) => {
        const existing = await trx
          .selectFrom('alerts')
          .selectAll()
          .where('id', '=', alertId)
          .forUpdate()
          .executeTakeFirst();
        if (!existing) return null;

        if (existing.status !== 'DRAFT' && existing.status !== 'VALIDATION') {
          throw AppError.conflict(`Alert cannot be edited in status ${existing.status}.`);
        }
        if (existing.version !== data.version) {
          throw AppError.conflict('Stale alert version; reload latest alert state.');
        }

        const updates: Partial<{
          status: StaffAlertDetail['status'];
          severity: StaffAlertDetail['severity'];
          official_title: string;
          official_body: string;
          expires_at: Date | null;
          validator_user_id: string | null;
          validated_at: Date | null;
          version: number;
          updated_at: Date;
        }> = {
          version: existing.version + 1,
          updated_at: new Date()
        };
        if (existing.status === 'VALIDATION') {
          // Editing after validation invalidates prior validation (requires re-validation)
          updates.status = 'DRAFT';
          updates.validator_user_id = null;
          updates.validated_at = null;
        }
        if (data.severity !== undefined) updates.severity = data.severity;
        if (data.officialTitle !== undefined) updates.official_title = data.officialTitle;
        if (data.officialBody !== undefined) updates.official_body = data.officialBody;
        if (data.expiresAt !== undefined) {
          const expiresDate = new Date(data.expiresAt);
          if (expiresDate <= new Date()) {
            throw AppError.unprocessable('expiresAt must be in the future.');
          }
          updates.expires_at = expiresDate;
        }

        const updated = await trx
          .updateTable('alerts')
          .set(updates)
          .where('id', '=', alertId)
          .returningAll()
          .executeTakeFirstOrThrow();

        await recordTransactionalAuditEvent(createKyselyAuditOutboxRepo(trx), {
          aggregateType: 'alert',
          aggregateId: updated.id,
          actorType: 'STAFF_USER',
          actorUserId,
          actorRole,
          regionId: updated.region_id,
          actionCode: 'ALERT_DRAFT_UPDATED',
          metadata: { version: updated.version, isSimulated: updated.is_simulated },
          correlationId
        });

        const transMap = await loadAlertTranslations(trx, [updated.id], false);
        return mapStaffDetail(updated, transMap.get(updated.id) ?? []);
      });
    },

    async transitionAlertLifecycle({
      alertId,
      action,
      version,
      reason,
      actorUserId,
      actorRole,
      correlationId
    }) {
      return db.transaction().execute(async (trx) => {
        const current = await trx
          .selectFrom('alerts')
          .selectAll()
          .where('id', '=', alertId)
          .forUpdate()
          .executeTakeFirst();
        if (!current) return null;

        if (current.version !== version) {
          throw AppError.conflict('Stale alert version; concurrent modification detected.');
        }

        const now = new Date();
        const updates: Record<string, unknown> = {
          version: current.version + 1,
          updated_at: now
        };
        let nextStatus = current.status;

        if (action === 'VALIDATE') {
          if (current.status !== 'DRAFT') {
            throw AppError.conflict(`Cannot validate alert in status ${current.status}.`);
          }
          nextStatus = 'VALIDATION';
          updates['status'] = nextStatus;
          updates['validator_user_id'] = actorUserId;
          updates['validated_at'] = now;
        } else if (action === 'SUBMIT_REVIEW') {
          if (current.status !== 'VALIDATION') {
            throw AppError.conflict(`Cannot submit alert for review in status ${current.status}.`);
          }
          nextStatus = 'REVIEW';
          updates['status'] = nextStatus;
        } else if (action === 'REVIEW') {
          if (current.status !== 'REVIEW') {
            throw AppError.conflict(`Cannot review alert in status ${current.status}.`);
          }
          if (current.reviewer_user_id !== null) {
            throw AppError.conflict('Alert has already completed peer review.');
          }
          if (actorUserId === current.author_user_id) {
            throw AppError.forbidden(
              'Two-person control violation: alert author cannot review their own alert (DEC-06).'
            );
          }
          updates['reviewer_user_id'] = actorUserId;
          updates['reviewed_at'] = now;
        } else if (action === 'AUTHORIZE') {
          if (current.status !== 'REVIEW' || !current.reviewer_user_id) {
            throw AppError.conflict('Alert must complete peer review before authorization.');
          }
          if (
            actorUserId === current.author_user_id ||
            actorUserId === current.reviewer_user_id
          ) {
            throw AppError.forbidden(
              'Two-person control violation: authorizer must differ from author and reviewer (DEC-06).'
            );
          }
          nextStatus = 'AUTHORIZED';
          updates['status'] = nextStatus;
          updates['authorizer_user_id'] = actorUserId;
          updates['authorized_at'] = now;
        } else if (action === 'PUBLISH') {
          if (current.status !== 'AUTHORIZED') {
            throw AppError.conflict(`Cannot publish alert in status ${current.status}.`);
          }
          if (actorUserId === current.author_user_id) {
            throw AppError.forbidden(
              'Two-person control violation: alert author cannot publish their own alert (DEC-06).'
            );
          }
          if (current.expires_at && current.expires_at <= now) {
            throw AppError.unprocessable('Cannot publish an alert whose expiresAt is in the past.');
          }
          nextStatus = 'PUBLISHED';
          updates['status'] = nextStatus;
          updates['publisher_user_id'] = actorUserId;
          updates['issued_at'] = now;
        } else if (action === 'WITHDRAW') {
          if (current.status !== 'PUBLISHED') {
            throw AppError.conflict(`Only PUBLISHED alerts can be withdrawn.`);
          }
          nextStatus = 'WITHDRAWN';
          updates['status'] = nextStatus;
        }

        const updated = await trx
          .updateTable('alerts')
          .set(updates)
          .where('id', '=', alertId)
          .returningAll()
          .executeTakeFirstOrThrow();

        await trx
          .insertInto('alert_status_history')
          .values({
            alert_id: updated.id,
            is_simulated: updated.is_simulated,
            from_status: current.status,
            to_status: updated.status,
            actor_type: 'STAFF_USER',
            actor_user_id: actorUserId,
            reason: reason ?? `Transition ${action}`
          })
          .execute();

        await recordTransactionalAuditEvent(createKyselyAuditOutboxRepo(trx), {
          aggregateType: 'alert',
          aggregateId: updated.id,
          actorType: 'STAFF_USER',
          actorUserId,
          actorRole,
          regionId: updated.region_id,
          actionCode: `ALERT_${action}`,
          metadata: {
            fromStatus: current.status,
            toStatus: updated.status,
            isSimulated: updated.is_simulated
          },
          correlationId
        });

        const transMap = await loadAlertTranslations(trx, [updated.id], false);
        return mapStaffDetail(updated, transMap.get(updated.id) ?? []);
      });
    },

    async supersedeAlert({ alertId, data, actorUserId, actorRole, correlationId }) {
      return db.transaction().execute(async (trx) => {
        const parent = await trx
          .selectFrom('alerts')
          .selectAll()
          .where('id', '=', alertId)
          .forUpdate()
          .executeTakeFirst();
        if (!parent) return null;

        if (parent.status !== 'PUBLISHED') {
          throw AppError.conflict('Only PUBLISHED alerts can be superseded.');
        }
        if (parent.version !== data.version) {
          throw AppError.conflict('Stale alert version; cannot supersede.');
        }

        const now = new Date();
        await trx
          .updateTable('alerts')
          .set({ status: 'SUPERSEDED', version: parent.version + 1, updated_at: now })
          .where('id', '=', parent.id)
          .execute();

        await trx
          .insertInto('alert_status_history')
          .values({
            alert_id: parent.id,
            is_simulated: parent.is_simulated,
            from_status: 'PUBLISHED',
            to_status: 'SUPERSEDED',
            actor_type: 'STAFF_USER',
            actor_user_id: actorUserId,
            reason: 'Superseded by replacement draft'
          })
          .execute();

        const expiresDate = data.expiresAt ? new Date(data.expiresAt) : null;
        if (expiresDate && expiresDate <= now) {
          throw AppError.unprocessable('expiresAt must be in the future.');
        }
        // Inherits region_id, source, and is_simulated strictly from parent alert (Add #2)
        const child = await trx
          .insertInto('alerts')
          .values({
            region_id: parent.region_id,
            source_id: parent.source_id,
            source_type: parent.source_type,
            hazard_category: parent.hazard_category,
            severity: data.severity,
            status: 'DRAFT',
            is_simulated: parent.is_simulated,
            official_title: data.officialTitle,
            official_body: data.officialBody,
            source_language: data.sourceLanguage,
            author_user_id: actorUserId,
            supersedes_alert_id: parent.id,
            expires_at: expiresDate
          })
          .returningAll()
          .executeTakeFirstOrThrow();

        await trx
          .insertInto('alert_status_history')
          .values({
            alert_id: child.id,
            is_simulated: child.is_simulated,
            from_status: null,
            to_status: 'DRAFT',
            actor_type: 'STAFF_USER',
            actor_user_id: actorUserId,
            reason: `Replacement draft superseding ${parent.id}`
          })
          .execute();

        await recordTransactionalAuditEvent(createKyselyAuditOutboxRepo(trx), {
          aggregateType: 'alert',
          aggregateId: child.id,
          actorType: 'STAFF_USER',
          actorUserId,
          actorRole,
          regionId: child.region_id,
          actionCode: 'ALERT_SUPERSEDED',
          metadata: { parentAlertId: parent.id, isSimulated: child.is_simulated },
          correlationId
        });

        return mapStaffDetail(child, []);
      });
    },

    async createAlertTranslation({ alertId, data, actorUserId, actorRole, correlationId }) {
      return db.transaction().execute(async (trx) => {
        const alert = await trx
          .selectFrom('alerts')
          .select(['id', 'region_id', 'is_simulated'])
          .where('id', '=', alertId)
          .executeTakeFirst();
        if (!alert) return null;

        const maxVer = await trx
          .selectFrom('alert_translations')
          .select('content_version')
          .where('alert_id', '=', alert.id)
          .where('language_code', '=', data.languageCode)
          .where('content_tier', '=', data.contentTier)
          .orderBy('content_version', 'desc')
          .executeTakeFirst();

        const nextVer = (maxVer?.content_version ?? 0) + 1;
        const provenance =
          data.contentTier === 'REVIEWED_SIMPLIFIED' ? 'HUMAN_AUTHORED' : 'HUMAN_TRANSLATED';

        const inserted = await trx
          .insertInto('alert_translations')
          .values({
            alert_id: alert.id,
            is_simulated: alert.is_simulated,
            language_code: data.languageCode,
            content_tier: data.contentTier,
            translated_title: data.translatedTitle,
            translated_body: data.translatedBody,
            safety_instructions: data.safetyInstructions,
            provenance,
            is_reviewed: false,
            reviewer_user_id: null,
            content_version: nextVer
          })
          .returningAll()
          .executeTakeFirstOrThrow();

        await recordTransactionalAuditEvent(createKyselyAuditOutboxRepo(trx), {
          aggregateType: 'alert_translation',
          aggregateId: inserted.id,
          actorType: 'STAFF_USER',
          actorUserId,
          actorRole,
          regionId: alert.region_id,
          actionCode: 'ALERT_TRANSLATION_CREATED',
          metadata: { alertId: alert.id, languageCode: data.languageCode, isSimulated: alert.is_simulated },
          correlationId
        });

        return {
          id: inserted.id,
          languageCode: inserted.language_code as SupportedLocale,
          contentTier: inserted.content_tier,
          provenance: inserted.provenance,
          isReviewed: inserted.is_reviewed,
          reviewerUserId: inserted.reviewer_user_id,
          contentVersion: inserted.content_version,
          translatedTitle: inserted.translated_title,
          translatedBody: inserted.translated_body,
          safetyInstructions: inserted.safety_instructions
        };
      });
    },

    async approveAlertTranslation({ translationId, reviewerUserId, reviewerRole, correlationId }) {
      return db.transaction().execute(async (trx) => {
        const current = await trx
          .selectFrom('alert_translations as at')
          .innerJoin('alerts as a', 'a.id', 'at.alert_id')
          .select([
            'at.id',
            'at.alert_id',
            'at.is_simulated',
            'at.is_reviewed',
            'at.language_code',
            'at.content_tier',
            'at.provenance',
            'at.content_version',
            'at.translated_title',
            'at.translated_body',
            'at.safety_instructions',
            'a.region_id as regionId'
          ])
          .where('at.id', '=', translationId)
          .forUpdate()
          .executeTakeFirst();
        if (!current) return null;
        if (current.is_reviewed) {
          throw AppError.conflict('Alert translation has already been reviewed and approved.');
        }

        const updated = await trx
          .updateTable('alert_translations')
          .set({
            is_reviewed: true,
            reviewer_user_id: reviewerUserId,
            updated_at: new Date()
          })
          .where('id', '=', translationId)
          .returningAll()
          .executeTakeFirstOrThrow();

        await recordTransactionalAuditEvent(createKyselyAuditOutboxRepo(trx), {
          aggregateType: 'alert_translation',
          aggregateId: updated.id,
          actorType: 'STAFF_USER',
          actorUserId: reviewerUserId,
          actorRole: reviewerRole,
          regionId: current.regionId,
          actionCode: 'ALERT_TRANSLATION_APPROVED',
          metadata: { alertId: current.alert_id, isSimulated: current.is_simulated },
          correlationId
        });

        return {
          id: updated.id,
          languageCode: updated.language_code as SupportedLocale,
          contentTier: updated.content_tier,
          provenance: updated.provenance,
          isReviewed: updated.is_reviewed,
          reviewerUserId: updated.reviewer_user_id,
          contentVersion: updated.content_version,
          translatedTitle: updated.translated_title,
          translatedBody: updated.translated_body,
          safetyInstructions: updated.safety_instructions
        };
      });
    }
  };
}
