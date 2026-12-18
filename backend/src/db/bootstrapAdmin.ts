import crypto from 'node:crypto';
import readline from 'node:readline/promises';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';
import type { Kysely } from 'kysely';
import { loadConfig } from '../config/env.js';
import { AppError } from '../lib/errors.js';
import { createLogger } from '../lib/logger.js';
import { createKyselyAuditOutboxRepo, recordTransactionalAuditEvent } from '../modules/audit/index.js';
import { hashPasswordArgon2id } from '../modules/auth/index.js';
import { createDbClients } from './pool.js';
import type { Phase2Database } from './types.js';

const BootstrapAdminInputSchema = z.object({
  email: z.string().trim().email('A valid administrator email address is required.').max(255),
  fullName: z.string().trim().min(2, 'Administrator full name must be at least 2 characters.').max(120),
  password: z
    .string()
    .min(12, 'Administrator password must be at least 12 characters.')
    .max(128)
    .refine(
      (pw) => /[A-Z]/.test(pw) && /[a-z]/.test(pw) && /[0-9!@#$%^&*()_+\-=[\]{};':"\\|,.<>/?]/.test(pw),
      'Administrator password must include uppercase, lowercase, and a number or symbol.'
    ),
  employeeCode: z.string().trim().max(40).optional(),
  agencyName: z.string().trim().max(120).optional(),
  designation: z.string().trim().max(120).optional(),
  mustChangePassword: z.boolean().optional()
});

export type BootstrapAdminInput = z.infer<typeof BootstrapAdminInputSchema>;

export interface BootstrapAdminResult {
  userId: string;
  email: string;
  fullName: string;
  role: 'ADMINISTRATOR';
  mustChangePassword: boolean;
}

/**
 * One-time secure first-administrator CLI provisioning helper.
 * Rejects execution if any ACTIVE ADMINISTRATOR already exists or if RBAC roles were not seeded.
 */
export async function bootstrapInitialAdministrator(
  db: Kysely<Phase2Database>,
  rawInput: BootstrapAdminInput
): Promise<BootstrapAdminResult> {
  const input = BootstrapAdminInputSchema.parse(rawInput);
  const normalizedEmail = input.email.toLowerCase();
  const mustChangePassword = input.mustChangePassword ?? false;
  const correlationId = crypto.randomUUID();

  const passwordHash = await hashPasswordArgon2id(input.password);
  const userId = crypto.randomUUID();

  await db.transaction().execute(async (trx) => {
    const adminRole = await trx
      .selectFrom('roles')
      .select(['id', 'code'])
      .where('code', '=', 'ADMINISTRATOR')
      .executeTakeFirst();

    if (!adminRole) {
      throw AppError.unprocessable(
        'ADMINISTRATOR role is missing. Run db:migrate and db:seed before admin:bootstrap.',
        'RBAC_NOT_SEEDED'
      );
    }

    const existingActiveAdmin = await trx
      .selectFrom('user_roles as ur')
      .innerJoin('users as u', 'u.id', 'ur.user_id')
      .select(['u.id'])
      .where('ur.role_id', '=', adminRole.id)
      .where('u.account_status', '=', 'ACTIVE')
      .limit(1)
      .executeTakeFirst();

    if (existingActiveAdmin) {
      throw AppError.conflict(
        'An ACTIVE ADMINISTRATOR account already exists. Use the Administrator Portal to provision additional staff.',
        'ADMIN_BOOTSTRAP_ALREADY_EXISTS'
      );
    }

    const dupEmail = await trx
      .selectFrom('users')
      .select(['id'])
      .where('email', '=', normalizedEmail)
      .executeTakeFirst();

    if (dupEmail) {
      throw AppError.conflict(
        'An account with this email already exists.',
        'DUPLICATE_BOOTSTRAP_EMAIL'
      );
    }

    await trx
      .insertInto('users')
      .values({
        id: userId,
        email: normalizedEmail,
        phone: null,
        password_hash: passwordHash,
        full_name: input.fullName,
        account_status: 'ACTIVE',
        must_change_password: mustChangePassword,
        failed_login_count: 0,
        locked_until: null
      })
      .execute();

    await trx
      .insertInto('user_roles')
      .values({
        user_id: userId,
        role_id: adminRole.id,
        granted_by: userId
      })
      .execute();

    await trx
      .insertInto('staff_profiles')
      .values({
        user_id: userId,
        employee_code: input.employeeCode ?? 'ADMIN-001',
        agency_name: input.agencyName ?? 'ORBITRA Platform Governance',
        designation: input.designation ?? 'Initial Platform Administrator',
        verified_by: userId
      })
      .execute();

    await recordTransactionalAuditEvent(createKyselyAuditOutboxRepo(trx), {
      aggregateType: 'user_account',
      aggregateId: userId,
      actorType: 'STAFF_USER',
      actorUserId: userId,
      actorRole: 'ADMINISTRATOR',
      regionId: null,
      actionCode: 'ADMIN_BOOTSTRAP_PROVISIONED',
      metadata: {
        role: 'ADMINISTRATOR',
        mustChangePassword
      },
      correlationId
    });
  });

  return {
    userId,
    email: normalizedEmail,
    fullName: input.fullName,
    role: 'ADMINISTRATOR',
    mustChangePassword
  };
}

async function resolveCliInputs(): Promise<BootstrapAdminInput> {
  const envEmail = process.env['BOOTSTRAP_ADMIN_EMAIL']?.trim();
  const envName = process.env['BOOTSTRAP_ADMIN_FULL_NAME']?.trim();
  const envPass = process.env['BOOTSTRAP_ADMIN_PASSWORD'];
  const mustChangeFlag = process.env['BOOTSTRAP_ADMIN_REQUIRE_PW_CHANGE'] === 'true';

  if (envEmail && envName && envPass) {
    return {
      email: envEmail,
      fullName: envName,
      password: envPass,
      ...(process.env['BOOTSTRAP_ADMIN_EMPLOYEE_CODE']
        ? { employeeCode: process.env['BOOTSTRAP_ADMIN_EMPLOYEE_CODE'] }
        : {}),
      ...(process.env['BOOTSTRAP_ADMIN_AGENCY']
        ? { agencyName: process.env['BOOTSTRAP_ADMIN_AGENCY'] }
        : {}),
      mustChangePassword: mustChangeFlag
    };
  }

  if (!process.stdin.isTTY) {
    throw new Error(
      'Provide BOOTSTRAP_ADMIN_EMAIL, BOOTSTRAP_ADMIN_FULL_NAME, and BOOTSTRAP_ADMIN_PASSWORD when running non-interactively.'
    );
  }

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    const email = (await rl.question('Initial Administrator Email: ')).trim();
    const fullName = (await rl.question('Initial Administrator Full Name: ')).trim();
    const password = await rl.question('Initial Administrator Password (>= 12 chars, mixed case + digit/symbol): ');
    return {
      email,
      fullName,
      password,
      mustChangePassword: mustChangeFlag
    };
  } finally {
    rl.close();
  }
}

async function runCli(): Promise<void> {
  const config = loadConfig();
  const logger = createLogger({ level: config.LOG_LEVEL });
  if (!config.DATABASE_URL) {
    throw new Error('DATABASE_URL must be configured to bootstrap the initial administrator.');
  }

  const input = await resolveCliInputs();
  const { pool, db } = createDbClients(config.DATABASE_URL);
  try {
    const created = await bootstrapInitialAdministrator(db, input);
    logger.info(
      {
        userId: created.userId,
        role: created.role,
        mustChangePassword: created.mustChangePassword
      },
      'Initial ORBITRA administrator provisioned successfully'
    );
  } finally {
    await pool.end();
  }
}

const isMainEntry =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isMainEntry) {
  runCli().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
