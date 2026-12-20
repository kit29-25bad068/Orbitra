import crypto from 'node:crypto';
import { sql, type Kysely, type Transaction } from 'kysely';
import {
  AdminCitizenRecoveryItemSchema,
  CITIZEN_CONSENT_VERSION,
  CitizenDeletionResponseSchema,
  CitizenHistoryItemSchema,
  CitizenProfileResponseSchema,
  CitizenSavedLocationSchema,
  DEFAULT_ROLE_PERMISSIONS,
  DistressTrackRedactedResponseSchema,
  normalizeMobileNumber,
  STANDARD_ERROR_CODES,
  type AdminCitizenRecoveryItem,
  type AssignmentStatusSummary,
  type CitizenDeletionResponse,
  type CitizenHistoryItem,
  type CitizenProfileResponse,
  type CitizenSavedLocation,
  type DistressTrackRedactedResponse,
  type IncidentStatus
} from '@orbitra/shared';
import type { Phase2Database } from '../../db/types.js';
import { AppError } from '../../lib/errors.js';
import { createKyselyAuditOutboxRepo, recordTransactionalAuditEvent } from '../audit/index.js';
import type { CitizenRepository } from './citizensRepoTypes.js';

function isPgUniqueViolation(err: unknown): boolean {
  return Boolean(err && typeof err === 'object' && (err as { code?: string }).code === '23505');
}

async function loadCitizenProfileFromExecutor(
  executor: Kysely<Phase2Database> | Transaction<Phase2Database>,
  userId: string
): Promise<CitizenProfileResponse | null> {
  const row = await executor
    .selectFrom('users as u')
    .innerJoin('user_roles as ur', 'ur.user_id', 'u.id')
    .innerJoin('roles as r', 'r.id', 'ur.role_id')
    .leftJoin('citizen_profiles as cp', 'cp.user_id', 'u.id')
    .select([
      'u.id as user_id',
      'u.full_name',
      'u.phone',
      'u.email',
      'u.must_change_password',
      'u.updated_at as user_updated_at',
      'cp.household_member_count',
      'cp.residence_type',
      'cp.consent_given',
      'cp.consent_version',
      'cp.consent_recorded_at',
      'cp.deletion_requested_at',
      'cp.deletion_request_reason',
      'cp.updated_at as profile_updated_at'
    ])
    .where('u.id', '=', userId)
    .where('r.code', '=', 'CITIZEN')
    .executeTakeFirst();

  if (!row) return null;

  const updatedAt = row.profile_updated_at ?? row.user_updated_at;
  return CitizenProfileResponseSchema.parse({
    userId: row.user_id,
    fullName: row.full_name,
    phone: row.phone,
    email: row.email,
    mustChangePassword: Boolean(row.must_change_password),
    householdMemberCount: row.household_member_count ?? null,
    residenceType: row.residence_type ?? null,
    consentGiven: Boolean(row.consent_given),
    consentVersion: row.consent_version ?? null,
    consentRecordedAt: row.consent_recorded_at ? new Date(row.consent_recorded_at).toISOString() : null,
    deletionRequestedAt: row.deletion_requested_at ? new Date(row.deletion_requested_at).toISOString() : null,
    deletionRequestReason: row.deletion_request_reason ?? null,
    updatedAt: new Date(updatedAt).toISOString()
  });
}

async function fetchSavedLocationById(
  executor: Kysely<Phase2Database> | Transaction<Phase2Database>,
  userId: string,
  locationId: string
): Promise<CitizenSavedLocation | null> {
  const res = await sql<{
    id: string;
    user_id: string;
    location_type: 'HOME' | 'WORK' | 'OTHER';
    label: string;
    region_id: string | null;
    district_id: string | null;
    locality_id: string | null;
    address_text: string;
    landmark_text: string | null;
    lng: number;
    lat: number;
    is_primary_home: boolean;
    is_primary_work: boolean;
    last_verified_at: Date;
    updated_at: Date;
  }>`
    SELECT
      id, user_id, location_type, label, region_id, district_id, locality_id,
      address_text, landmark_text,
      ST_X(location_point) AS lng,
      ST_Y(location_point) AS lat,
      is_primary_home, is_primary_work, last_verified_at, updated_at
    FROM citizen_saved_locations
    WHERE id = ${locationId}::uuid AND user_id = ${userId}::uuid
  `.execute(executor);

  const row = res.rows[0];
  if (!row) return null;
  return CitizenSavedLocationSchema.parse({
    id: row.id,
    userId: row.user_id,
    locationType: row.location_type,
    label: row.label,
    regionId: row.region_id,
    districtId: row.district_id,
    localityId: row.locality_id,
    addressText: row.address_text,
    landmarkText: row.landmark_text,
    lat: Number(row.lat),
    lng: Number(row.lng),
    isPrimaryHome: Boolean(row.is_primary_home),
    isPrimaryWork: Boolean(row.is_primary_work),
    lastVerifiedAt: new Date(row.last_verified_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString()
  });
}

export function createKyselyCitizensRepo(db: Kysely<Phase2Database>): CitizenRepository {
  return {
    async registerCitizen(input) {
      return db.transaction().execute(async (trx) => {
        const lowerEmail = input.email ? input.email.toLowerCase() : null;
        const normalizedPhone = normalizeMobileNumber(input.phone);

        const dup = await trx
          .selectFrom('users')
          .select(['id'])
          .where((eb) =>
            lowerEmail
              ? eb.or([eb('phone', '=', normalizedPhone), sql<boolean>`lower(email) = ${lowerEmail}`])
              : eb('phone', '=', normalizedPhone)
          )
          .executeTakeFirst();

        if (dup) {
          throw AppError.conflict('An account with this mobile number or email already exists.');
        }

        let userRow;
        try {
          userRow = await trx
            .insertInto('users')
            .values({
              full_name: input.fullName,
              phone: normalizedPhone,
              email: lowerEmail,
              password_hash: input.passwordHash,
              account_status: 'ACTIVE',
              must_change_password: false
            })
            .returning(['id', 'full_name'])
            .executeTakeFirstOrThrow();
        } catch (err) {
          if (isPgUniqueViolation(err)) {
            throw AppError.conflict('An account with this mobile number or email already exists.');
          }
          throw err;
        }

        const roleRow = await trx
          .selectFrom('roles')
          .select(['id'])
          .where('code', '=', 'CITIZEN')
          .executeTakeFirstOrThrow();

        await trx
          .insertInto('user_roles')
          .values({ user_id: userRow.id, role_id: roleRow.id, granted_by: null })
          .execute();

        const now = new Date();
        await trx
          .insertInto('citizen_profiles')
          .values({
            user_id: userRow.id,
            household_member_count: null,
            residence_type: null,
            consent_given: true,
            consent_version: input.consentVersion,
            consent_recorded_at: now
          })
          .execute();

        await trx
          .insertInto('citizen_consent_records')
          .values({
            user_id: userRow.id,
            consent_type: 'ACCOUNT_TERMS',
            granted: true,
            consent_version: input.consentVersion,
            notes: 'Voluntary citizen registration consent'
          })
          .execute();

        const permRows = await trx
          .selectFrom('role_permissions as rp')
          .innerJoin('permissions as p', 'p.id', 'rp.permission_id')
          .select(['p.code'])
          .where('rp.role_id', '=', roleRow.id)
          .execute();
        const permissions =
          permRows.length > 0 ? permRows.map((p) => p.code) : [...DEFAULT_ROLE_PERMISSIONS.CITIZEN];

        await recordTransactionalAuditEvent(createKyselyAuditOutboxRepo(trx), {
          aggregateType: 'citizen_profile',
          aggregateId: userRow.id,
          actorType: 'CITIZEN_PUBLIC',
          actorUserId: null,
          actorRole: 'CITIZEN',
          actionCode: 'CITIZEN_REGISTERED',
          metadata: { citizenUserId: userRow.id, consentVersion: input.consentVersion },
          correlationId: input.correlationId
        });

        const profile = (await loadCitizenProfileFromExecutor(trx, userRow.id))!;
        return {
          userId: userRow.id,
          fullName: userRow.full_name,
          permissions,
          profile
        };
      });
    },

    async getCitizenProfile(userId) {
      return loadCitizenProfileFromExecutor(db, userId);
    },

    async patchCitizenProfile({ userId, patch, correlationId }) {
      return db.transaction().execute(async (trx) => {
        const current = await loadCitizenProfileFromExecutor(trx, userId);
        if (!current) return null;

        const now = new Date();
        const userUpdates: Record<string, unknown> = { updated_at: now };
        if (patch.fullName !== undefined) userUpdates['full_name'] = patch.fullName;
        if (patch.phone !== undefined) userUpdates['phone'] = normalizeMobileNumber(patch.phone);
        if (patch.email !== undefined) userUpdates['email'] = patch.email;

        if (Object.keys(userUpdates).length > 1) {
          try {
            await trx.updateTable('users').set(userUpdates).where('id', '=', userId).execute();
          } catch (err) {
            if (isPgUniqueViolation(err)) {
              throw AppError.conflict('Mobile number or email is already used by another account.');
            }
            throw err;
          }
        }

        const profileExists = await trx
          .selectFrom('citizen_profiles')
          .select(['user_id'])
          .where('user_id', '=', userId)
          .executeTakeFirst();

        const consentVersion = patch.consentVersion ?? CITIZEN_CONSENT_VERSION;
        const profileValues = {
          household_member_count:
            patch.householdMemberCount !== undefined
              ? patch.householdMemberCount
              : current.householdMemberCount,
          residence_type:
            patch.residenceType !== undefined ? patch.residenceType : current.residenceType,
          consent_given: patch.consentAccepted !== undefined ? patch.consentAccepted : current.consentGiven,
          consent_version: patch.consentAccepted !== undefined ? consentVersion : current.consentVersion,
          consent_recorded_at:
            patch.consentAccepted !== undefined
              ? now
              : current.consentRecordedAt
                ? new Date(current.consentRecordedAt)
                : null,
          updated_at: now
        };

        if (profileExists) {
          await trx
            .updateTable('citizen_profiles')
            .set(profileValues)
            .where('user_id', '=', userId)
            .execute();
        } else {
          await trx
            .insertInto('citizen_profiles')
            .values({ user_id: userId, ...profileValues })
            .execute();
        }

        if (patch.consentAccepted !== undefined) {
          await trx
            .insertInto('citizen_consent_records')
            .values({
              user_id: userId,
              consent_type: 'HOUSEHOLD_PROFILE',
              granted: patch.consentAccepted,
              consent_version: consentVersion,
              notes: 'Updated via Citizen Profile'
            })
            .execute();
        }

        await recordTransactionalAuditEvent(createKyselyAuditOutboxRepo(trx), {
          aggregateType: 'citizen_profile',
          aggregateId: userId,
          actorType: 'CITIZEN_PUBLIC',
          actorUserId: null,
          actorRole: 'CITIZEN',
          actionCode: 'CITIZEN_PROFILE_UPDATED',
          metadata: {
            citizenUserId: userId,
            updatedFields: Object.keys(patch)
          },
          correlationId
        });

        return loadCitizenProfileFromExecutor(trx, userId);
      });
    },

    async recordCitizenConsent({ userId, consent, correlationId }) {
      return db.transaction().execute(async (trx) => {
        const current = await loadCitizenProfileFromExecutor(trx, userId);
        if (!current) return null;

        const now = new Date();
        await trx
          .insertInto('citizen_consent_records')
          .values({
            user_id: userId,
            consent_type: consent.consentType,
            granted: consent.granted,
            consent_version: consent.consentVersion,
            notes: null
          })
          .execute();

        const exists = await trx
          .selectFrom('citizen_profiles')
          .select(['user_id'])
          .where('user_id', '=', userId)
          .executeTakeFirst();

        if (exists) {
          await trx
            .updateTable('citizen_profiles')
            .set({
              consent_given: consent.granted,
              consent_version: consent.consentVersion,
              consent_recorded_at: now,
              updated_at: now
            })
            .where('user_id', '=', userId)
            .execute();
        } else {
          await trx
            .insertInto('citizen_profiles')
            .values({
              user_id: userId,
              consent_given: consent.granted,
              consent_version: consent.consentVersion,
              consent_recorded_at: now
            })
            .execute();
        }

        await recordTransactionalAuditEvent(createKyselyAuditOutboxRepo(trx), {
          aggregateType: 'citizen_consent',
          aggregateId: userId,
          actorType: 'CITIZEN_PUBLIC',
          actorUserId: null,
          actorRole: 'CITIZEN',
          actionCode: 'CITIZEN_CONSENT_RECORDED',
          metadata: { citizenUserId: userId, consentType: consent.consentType, granted: consent.granted },
          correlationId
        });

        return loadCitizenProfileFromExecutor(trx, userId);
      });
    },

    async recordDeletionRequest({ userId, reason, correlationId }): Promise<CitizenDeletionResponse | null> {
      return db.transaction().execute(async (trx) => {
        const current = await loadCitizenProfileFromExecutor(trx, userId);
        if (!current) return null;

        const now = new Date();
        const exists = await trx
          .selectFrom('citizen_profiles')
          .select(['user_id'])
          .where('user_id', '=', userId)
          .executeTakeFirst();

        if (exists) {
          await trx
            .updateTable('citizen_profiles')
            .set({
              deletion_requested_at: now,
              deletion_request_reason: reason,
              updated_at: now
            })
            .where('user_id', '=', userId)
            .execute();
        } else {
          await trx
            .insertInto('citizen_profiles')
            .values({
              user_id: userId,
              deletion_requested_at: now,
              deletion_request_reason: reason
            })
            .execute();
        }

        await trx
          .insertInto('citizen_consent_records')
          .values({
            user_id: userId,
            consent_type: 'ACCOUNT_DELETION_REQUEST',
            granted: false,
            consent_version: CITIZEN_CONSENT_VERSION,
            notes: reason
          })
          .execute();

        await recordTransactionalAuditEvent(createKyselyAuditOutboxRepo(trx), {
          aggregateType: 'citizen_profile',
          aggregateId: userId,
          actorType: 'CITIZEN_PUBLIC',
          actorUserId: null,
          actorRole: 'CITIZEN',
          actionCode: 'CITIZEN_DELETION_REQUESTED',
          metadata: { citizenUserId: userId, recorded: true },
          correlationId
        });

        return CitizenDeletionResponseSchema.parse({
          status: 'RECORDED_PENDING_RETENTION_REVIEW',
          requestedAt: now.toISOString(),
          message:
            'Your deletion request has been recorded. Account purge is subject to active incident handling and legal/audit retention obligations (DEC-12).'
        });
      });
    },

    async changeCitizenPassword({
      userId,
      currentPassword,
      newPasswordHash,
      verifyCurrentPassword,
      correlationId
    }) {
      await db.transaction().execute(async (trx) => {
        const userRow = await trx
          .selectFrom('users')
          .select(['id', 'password_hash', 'must_change_password'])
          .where('id', '=', userId)
          .executeTakeFirst();

        if (!userRow) {
          throw AppError.notFound('Citizen account not found.');
        }

        if (!userRow.must_change_password) {
          if (!currentPassword) {
            throw AppError.badRequest('Current password is required.');
          }
          const ok = await verifyCurrentPassword(userRow.password_hash, currentPassword);
          if (!ok) {
            throw AppError.unauthorized('Current password is incorrect.');
          }
        }

        await trx
          .updateTable('users')
          .set({
            password_hash: newPasswordHash,
            must_change_password: false,
            failed_login_count: 0,
            locked_until: null,
            updated_at: new Date()
          })
          .where('id', '=', userId)
          .execute();

        await recordTransactionalAuditEvent(createKyselyAuditOutboxRepo(trx), {
          aggregateType: 'user_security',
          aggregateId: userId,
          actorType: 'CITIZEN_PUBLIC',
          actorUserId: null,
          actorRole: 'CITIZEN',
          actionCode: 'CITIZEN_PASSWORD_CHANGED',
          metadata: { citizenUserId: userId },
          correlationId
        });
      });
    },

    async listSavedLocations(userId) {
      const res = await sql<{
        id: string;
        user_id: string;
        location_type: 'HOME' | 'WORK' | 'OTHER';
        label: string;
        region_id: string | null;
        district_id: string | null;
        locality_id: string | null;
        address_text: string;
        landmark_text: string | null;
        lng: number;
        lat: number;
        is_primary_home: boolean;
        is_primary_work: boolean;
        last_verified_at: Date;
        updated_at: Date;
      }>`
        SELECT
          id, user_id, location_type, label, region_id, district_id, locality_id,
          address_text, landmark_text,
          ST_X(location_point) AS lng,
          ST_Y(location_point) AS lat,
          is_primary_home, is_primary_work, last_verified_at, updated_at
        FROM citizen_saved_locations
        WHERE user_id = ${userId}::uuid
        ORDER BY is_primary_home DESC, is_primary_work DESC, updated_at DESC
      `.execute(db);

      return res.rows.map((row) =>
        CitizenSavedLocationSchema.parse({
          id: row.id,
          userId: row.user_id,
          locationType: row.location_type,
          label: row.label,
          regionId: row.region_id,
          districtId: row.district_id,
          localityId: row.locality_id,
          addressText: row.address_text,
          landmarkText: row.landmark_text,
          lat: Number(row.lat),
          lng: Number(row.lng),
          isPrimaryHome: Boolean(row.is_primary_home),
          isPrimaryWork: Boolean(row.is_primary_work),
          lastVerifiedAt: new Date(row.last_verified_at).toISOString(),
          updatedAt: new Date(row.updated_at).toISOString()
        })
      );
    },

    async createSavedLocation({ userId, data, correlationId }) {
      return db.transaction().execute(async (trx) => {
        const isPrimaryHome = Boolean(data.isPrimaryHome);
        const isPrimaryWork = !isPrimaryHome && Boolean(data.isPrimaryWork);

        if (isPrimaryHome) {
          await trx
            .updateTable('citizen_saved_locations')
            .set({ is_primary_home: false, updated_at: new Date() })
            .where('user_id', '=', userId)
            .where('is_primary_home', '=', true)
            .execute();
        }
        if (isPrimaryWork) {
          await trx
            .updateTable('citizen_saved_locations')
            .set({ is_primary_work: false, updated_at: new Date() })
            .where('user_id', '=', userId)
            .where('is_primary_work', '=', true)
            .execute();
        }

        const newId = crypto.randomUUID();
        try {
          await sql`
            INSERT INTO citizen_saved_locations (
              id, user_id, location_type, label, region_id, district_id, locality_id,
              address_text, landmark_text, location_point,
              is_primary_home, is_primary_work, last_verified_at
            ) VALUES (
              ${newId}::uuid,
              ${userId}::uuid,
              ${data.locationType}::citizen_location_type,
              ${data.label},
              ${data.regionId ?? null}::uuid,
              ${data.districtId ?? null}::uuid,
              ${data.localityId ?? null}::uuid,
              ${data.addressText},
              ${data.landmarkText ?? null},
              ST_SetSRID(ST_Point(${data.lng}, ${data.lat}), 4326),
              ${isPrimaryHome},
              ${isPrimaryWork},
              now()
            )
          `.execute(trx);
        } catch (err) {
          const pgCode = (err as { code?: string })?.code;
          if (pgCode === '23503') {
            throw AppError.unprocessable(
              'Selected region, district, or locality hierarchy is invalid.',
              STANDARD_ERROR_CODES.VALIDATION_ERROR
            );
          }
          throw err;
        }

        await recordTransactionalAuditEvent(createKyselyAuditOutboxRepo(trx), {
          aggregateType: 'citizen_saved_location',
          aggregateId: newId,
          actorType: 'CITIZEN_PUBLIC',
          actorUserId: null,
          actorRole: 'CITIZEN',
          regionId: data.regionId ?? null,
          actionCode: 'CITIZEN_SAVED_LOCATION_CREATED',
          metadata: { citizenUserId: userId, locationType: data.locationType, isPrimaryHome, isPrimaryWork },
          correlationId
        });

        return (await fetchSavedLocationById(trx, userId, newId))!;
      });
    },

    async patchSavedLocation({ userId, locationId, patch, correlationId }) {
      return db.transaction().execute(async (trx) => {
        const current = await fetchSavedLocationById(trx, userId, locationId);
        if (!current) return null;

        const nextPrimaryHome = patch.isPrimaryHome ?? current.isPrimaryHome;
        const nextPrimaryWork = nextPrimaryHome
          ? false
          : (patch.isPrimaryWork ?? current.isPrimaryWork);

        if (nextPrimaryHome && !current.isPrimaryHome) {
          await trx
            .updateTable('citizen_saved_locations')
            .set({ is_primary_home: false, updated_at: new Date() })
            .where('user_id', '=', userId)
            .where('is_primary_home', '=', true)
            .execute();
        }
        if (nextPrimaryWork && !current.isPrimaryWork) {
          await trx
            .updateTable('citizen_saved_locations')
            .set({ is_primary_work: false, updated_at: new Date() })
            .where('user_id', '=', userId)
            .where('is_primary_work', '=', true)
            .execute();
        }

        const nextLat = patch.lat ?? current.lat;
        const nextLng = patch.lng ?? current.lng;
        const nextRegionId = patch.regionId !== undefined ? patch.regionId : current.regionId;
        const nextDistrictId = patch.districtId !== undefined ? patch.districtId : current.districtId;
        const nextLocalityId = patch.localityId !== undefined ? patch.localityId : current.localityId;

        await sql`
          UPDATE citizen_saved_locations
          SET location_type = ${patch.locationType ?? current.locationType}::citizen_location_type,
              label = ${patch.label ?? current.label},
              region_id = ${nextRegionId}::uuid,
              district_id = ${nextDistrictId}::uuid,
              locality_id = ${nextLocalityId}::uuid,
              address_text = ${patch.addressText ?? current.addressText},
              landmark_text = ${patch.landmarkText !== undefined ? patch.landmarkText : current.landmarkText},
              location_point = ST_SetSRID(ST_Point(${nextLng}, ${nextLat}), 4326),
              is_primary_home = ${nextPrimaryHome},
              is_primary_work = ${nextPrimaryWork},
              last_verified_at = ${patch.markVerifiedNow ? sql`now()` : sql`last_verified_at`},
              updated_at = now()
          WHERE id = ${locationId}::uuid AND user_id = ${userId}::uuid
        `.execute(trx);

        await recordTransactionalAuditEvent(createKyselyAuditOutboxRepo(trx), {
          aggregateType: 'citizen_saved_location',
          aggregateId: locationId,
          actorType: 'CITIZEN_PUBLIC',
          actorUserId: null,
          actorRole: 'CITIZEN',
          regionId: nextRegionId,
          actionCode: 'CITIZEN_SAVED_LOCATION_UPDATED',
          metadata: { citizenUserId: userId, updatedFields: Object.keys(patch) },
          correlationId
        });

        return fetchSavedLocationById(trx, userId, locationId);
      });
    },

    async deleteSavedLocation({ userId, locationId, correlationId }) {
      return db.transaction().execute(async (trx) => {
        const deleted = await trx
          .deleteFrom('citizen_saved_locations')
          .where('id', '=', locationId)
          .where('user_id', '=', userId)
          .returning(['id', 'region_id'])
          .executeTakeFirst();

        if (!deleted) return false;

        await recordTransactionalAuditEvent(createKyselyAuditOutboxRepo(trx), {
          aggregateType: 'citizen_saved_location',
          aggregateId: locationId,
          actorType: 'CITIZEN_PUBLIC',
          actorUserId: null,
          actorRole: 'CITIZEN',
          regionId: deleted.region_id,
          actionCode: 'CITIZEN_SAVED_LOCATION_DELETED',
          metadata: { citizenUserId: userId },
          correlationId
        });
        return true;
      });
    },

    async listCitizenDistressHistory(userId): Promise<CitizenHistoryItem[]> {
      const rows = await db
        .selectFrom('distress_requests as dr')
        .innerJoin('districts as d', 'd.id', 'dr.district_id')
        .leftJoin('localities as l', 'l.id', 'dr.locality_id')
        .select([
          'dr.id',
          'dr.reference_code',
          'dr.status',
          'dr.category_code',
          'dr.effective_urgency_level',
          'dr.effective_affected_count',
          'dr.location_source',
          'dr.input_mode',
          'dr.landmark_text',
          'dr.gps_captured_at',
          'dr.created_at',
          'dr.updated_at',
          'd.name_en as district_name',
          'l.name_en as locality_name'
        ])
        .where('dr.submitted_by_user_id', '=', userId)
        .where('dr.is_simulated', '=', false)
        .orderBy('dr.created_at', 'desc')
        .limit(50)
        .execute();

      return rows.map((r) => {
        const locParts = [r.locality_name, r.district_name, r.landmark_text].filter(Boolean);
        return CitizenHistoryItemSchema.parse({
          requestId: r.id,
          referenceCode: r.reference_code,
          status: r.status,
          categoryCode: r.category_code,
          urgencyLevel: r.effective_urgency_level,
          affectedCount: r.effective_affected_count,
          locationSource: r.location_source,
          inputMode: r.input_mode,
          districtName: r.district_name,
          localityName: r.locality_name ?? null,
          locationSummary: locParts.join(' • ') || r.district_name,
          gpsCapturedAt: r.gps_captured_at ? new Date(r.gps_captured_at).toISOString() : null,
          createdAt: new Date(r.created_at).toISOString(),
          updatedAt: new Date(r.updated_at).toISOString()
        });
      });
    },

    async getCitizenDistressStatus(userId, requestId): Promise<DistressTrackRedactedResponse | null> {
      const row = await db
        .selectFrom('distress_requests as dr')
        .innerJoin('regions as r', 'r.id', 'dr.region_id')
        .innerJoin('districts as d', 'd.id', 'dr.district_id')
        .leftJoin('localities as l', 'l.id', 'dr.locality_id')
        .select([
          'dr.id',
          'dr.reference_code',
          'dr.status',
          'dr.is_simulated',
          'dr.category_code',
          'dr.effective_urgency_level',
          'dr.effective_affected_count',
          'dr.effective_water_depth_cm',
          'dr.anonymized_at',
          'dr.created_at',
          'dr.updated_at',
          'r.name_en as region_name',
          'd.name_en as district_name',
          'l.name_en as locality_name'
        ])
        .where('dr.id', '=', requestId)
        .where('dr.submitted_by_user_id', '=', userId)
        .where('dr.is_simulated', '=', false)
        .executeTakeFirst();

      if (!row) return null;

      const activeLink = await db
        .selectFrom('incident_requests as ir')
        .innerJoin('incidents as i', 'i.id', 'ir.incident_id')
        .select(['i.status as incident_status'])
        .where('ir.distress_request_id', '=', requestId)
        .where('ir.link_status', '=', 'ACTIVE')
        .executeTakeFirst();

      const updates = await db
        .selectFrom('distress_request_updates')
        .select([
          'sequence_no',
          'actor_type',
          'update_note',
          'affected_count_delta',
          'resulting_effective_count',
          'created_at'
        ])
        .where('distress_request_id', '=', requestId)
        .orderBy('sequence_no', 'asc')
        .execute();

      const incStatus: IncidentStatus | undefined = activeLink?.incident_status;
      const assignmentStatusSummary: AssignmentStatusSummary = !incStatus
        ? 'UNASSIGNED'
        : incStatus === 'IN_PROGRESS'
          ? 'IN_PROGRESS'
          : incStatus === 'RESOLVED' ||
              incStatus === 'CLOSED' ||
              incStatus === 'INVALID' ||
              incStatus === 'DUPLICATE_CLOSED'
            ? 'COMPLETED'
            : 'ASSIGNED';

      const locationSummary = row.anonymized_at
        ? `${row.district_name} (Anonymized)`
        : row.locality_name
          ? `${row.locality_name}, ${row.district_name}`
          : row.district_name;

      return DistressTrackRedactedResponseSchema.parse({
        requestId: row.id,
        referenceCode: row.reference_code,
        status: row.status,
        isSimulated: row.is_simulated,
        categoryCode: row.category_code,
        effectiveUrgencyLevel: row.effective_urgency_level,
        effectiveAffectedCount: row.effective_affected_count,
        effectiveWaterDepthCm: row.effective_water_depth_cm,
        regionName: row.region_name,
        districtName: row.district_name,
        locationSummary,
        assignmentStatusSummary,
        appendHistory: updates.map((u) => ({
          sequenceNo: u.sequence_no,
          actorType: u.actor_type,
          updateNote: row.anonymized_at ? null : u.update_note,
          affectedCountDelta: u.affected_count_delta,
          resultingEffectiveCount: u.resulting_effective_count,
          createdAt: new Date(u.created_at).toISOString()
        })),
        createdAt: new Date(row.created_at).toISOString(),
        updatedAt: new Date(row.updated_at).toISOString()
      });
    },

    async buildConsentedDistressSnapshot({ userId, savedLocationId }) {
      const profile = await loadCitizenProfileFromExecutor(db, userId);
      if (!profile || !profile.consentGiven) return null;

      let savedPlace: { locationType: string; label: string } | null = null;
      if (savedLocationId) {
        const loc = await fetchSavedLocationById(db, userId, savedLocationId);
        if (loc) {
          savedPlace = { locationType: loc.locationType, label: loc.label };
        }
      }

      return {
        consentedAt: new Date().toISOString(),
        householdMemberCount: profile.householdMemberCount,
        residenceType: profile.residenceType,
        ...(savedPlace ? { savedPlace } : {})
      };
    },

    async createRecoveryRequestIfEligible({ identifier, contactHint, correlationId }) {
      const trimmed = identifier.trim();
      const lower = trimmed.toLowerCase();
      const normPhone = normalizeMobileNumber(trimmed);

      const user = await db
        .selectFrom('users as u')
        .innerJoin('user_roles as ur', 'ur.user_id', 'u.id')
        .innerJoin('roles as r', 'r.id', 'ur.role_id')
        .select(['u.id', 'u.account_status'])
        .where('r.code', '=', 'CITIZEN')
        .where((eb) =>
          eb.or([
            sql<boolean>`lower(u.email) = ${lower}`,
            eb('u.phone', '=', trimmed),
            eb('u.phone', '=', normPhone)
          ])
        )
        .executeTakeFirst();

      if (!user || user.account_status !== 'ACTIVE') return;

      await db.transaction().execute(async (trx) => {
        const ev = await trx
          .insertInto('citizen_recovery_events')
          .values({
            user_id: user.id,
            requested_identifier_hint: contactHint ? contactHint.slice(0, 120) : trimmed.slice(0, 120),
            status: 'PENDING_ADMIN_REVIEW'
          })
          .returning(['id'])
          .executeTakeFirstOrThrow();

        await recordTransactionalAuditEvent(createKyselyAuditOutboxRepo(trx), {
          aggregateType: 'citizen_recovery',
          aggregateId: ev.id,
          actorType: 'CITIZEN_PUBLIC',
          actorUserId: null,
          actorRole: 'CITIZEN',
          actionCode: 'CITIZEN_RECOVERY_REQUESTED',
          metadata: { citizenUserId: user.id },
          correlationId
        });
      });
    },

    async listAdminCitizenRecoveryRequests(): Promise<AdminCitizenRecoveryItem[]> {
      const rows = await db
        .selectFrom('citizen_recovery_events as cre')
        .innerJoin('users as u', 'u.id', 'cre.user_id')
        .select([
          'cre.id',
          'cre.user_id',
          'cre.status',
          'cre.requested_identifier_hint',
          'cre.verification_method',
          'cre.created_at',
          'cre.resolved_at',
          'u.full_name',
          'u.phone',
          'u.email'
        ])
        .orderBy('cre.created_at', 'desc')
        .limit(50)
        .execute();

      return rows.map((r) =>
        AdminCitizenRecoveryItemSchema.parse({
          id: r.id,
          userId: r.user_id,
          fullName: r.full_name,
          phone: r.phone,
          email: r.email,
          status: r.status,
          requestedIdentifierHint: r.requested_identifier_hint,
          verificationMethod: r.verification_method,
          createdAt: new Date(r.created_at).toISOString(),
          resolvedAt: r.resolved_at ? new Date(r.resolved_at).toISOString() : null
        })
      );
    },

    async issueAdminCitizenRecoveryToken({
      targetUserId,
      adminUserId,
      adminRole,
      verificationMethod,
      verificationNotes,
      requirePasswordChangeOnNextLogin,
      tokenHash,
      expiresAt,
      correlationId
    }) {
      return db.transaction().execute(async (trx) => {
        const target = await trx
          .selectFrom('users as u')
          .innerJoin('user_roles as ur', 'ur.user_id', 'u.id')
          .innerJoin('roles as r', 'r.id', 'ur.role_id')
          .select(['u.id', 'u.account_status'])
          .where('u.id', '=', targetUserId)
          .where('r.code', '=', 'CITIZEN')
          .executeTakeFirst();

        if (!target) return null;

        await trx
          .insertInto('background_jobs')
          .values({
            job_type: 'PASSWORD_RESET_TOKEN',
            dedup_key: tokenHash,
            payload_json: {
              userId: targetUserId,
              expiresAtIso: expiresAt.toISOString(),
              issuedByAdminId: adminUserId
            },
            status: 'QUEUED'
          })
          .execute();

        if (requirePasswordChangeOnNextLogin) {
          await trx
            .updateTable('users')
            .set({ must_change_password: true, updated_at: new Date() })
            .where('id', '=', targetUserId)
            .execute();
        }

        // Revoke active sessions for safety during account recovery
        await trx
          .updateTable('sessions')
          .set({ revoked_at: new Date() })
          .where('user_id', '=', targetUserId)
          .where('revoked_at', 'is', null)
          .execute();

        const pendingRow = await trx
          .selectFrom('citizen_recovery_events')
          .select(['id'])
          .where('user_id', '=', targetUserId)
          .where('status', '=', 'PENDING_ADMIN_REVIEW')
          .orderBy('created_at', 'desc')
          .executeTakeFirst();

        if (pendingRow) {
          await trx
            .updateTable('citizen_recovery_events')
            .set({
              status: 'TOKEN_ISSUED',
              verified_by_admin_id: adminUserId,
              verification_method: verificationMethod,
              verification_notes: verificationNotes,
              expires_at: expiresAt
            })
            .where('id', '=', pendingRow.id)
            .execute();
        } else {
          await trx
            .insertInto('citizen_recovery_events')
            .values({
              user_id: targetUserId,
              status: 'TOKEN_ISSUED',
              verified_by_admin_id: adminUserId,
              verification_method: verificationMethod,
              verification_notes: verificationNotes,
              expires_at: expiresAt
            })
            .execute();
        }

        await recordTransactionalAuditEvent(createKyselyAuditOutboxRepo(trx), {
          aggregateType: 'citizen_recovery',
          aggregateId: targetUserId,
          actorType: 'STAFF_USER',
          actorUserId: adminUserId,
          actorRole: adminRole,
          actionCode: 'ADMIN_CITIZEN_RECOVERY_TOKEN_ISSUED',
          metadata: {
            verificationMethod,
            requirePasswordChangeOnNextLogin
          },
          correlationId
        });

        return {
          userId: targetUserId,
          expiresAt: expiresAt.toISOString(),
          mustChangePassword: requirePasswordChangeOnNextLogin
        };
      });
    }
  };
}
