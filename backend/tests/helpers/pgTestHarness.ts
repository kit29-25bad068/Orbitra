import { promises as fs } from 'node:fs';
import path from 'node:path';
import pg from 'pg';

const { Pool } = pg;

export interface PgTestSecrets {
  bootstrapUser: string;
  bootstrapPass: string;
  migratorUser: string;
  migratorPass: string;
  appUser: string;
  appPass: string;
  sessionSecret: string;
  guestHmacKey: string;
}

export interface PgTestConfig {
  pgHost: string;
  pgPort: number;
  secrets: PgTestSecrets;
}

export async function resolvePgTestConfig(): Promise<PgTestConfig> {
  const localAppData =
    process.env['LOCALAPPDATA'] ?? path.join(process.env['USERPROFILE'] ?? '', 'AppData', 'Local');
  const secretsPath = path.join(localAppData, 'orbitra', 'pg16-local-secrets.json');

  try {
    const raw = await fs.readFile(secretsPath, 'utf8');
    const secrets = JSON.parse(raw.replace(/^\uFEFF/, '')) as PgTestSecrets;
    return {
      pgHost: process.env['ORBITRA_PG_HOST'] ?? '127.0.0.1',
      pgPort: Number(process.env['ORBITRA_PG_PORT'] ?? '5433'),
      secrets
    };
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw err;
    }
  }

  const databaseUrl = process.env['DATABASE_URL'];
  if (!databaseUrl) {
    throw new Error(
      `Neither ${secretsPath} nor DATABASE_URL is available for live PostgreSQL 16 integration tests.`
    );
  }

  const parsed = new URL(databaseUrl);
  return {
    pgHost: parsed.hostname || '127.0.0.1',
    pgPort: Number(parsed.port || '5432'),
    secrets: {
      bootstrapUser: decodeURIComponent(parsed.username || 'postgres'),
      bootstrapPass: decodeURIComponent(parsed.password || ''),
      migratorUser: 'orbitra_migrator',
      migratorPass: 'orbitra_migrator_ci_test_password',
      appUser: 'orbitra_app',
      appPass: 'orbitra_app_ci_test_password',
      sessionSecret:
        process.env['SESSION_SECRET'] ?? 'ci_test_only_session_secret_min_32_characters_long',
      guestHmacKey:
        process.env['GUEST_TOKEN_HMAC_KEY'] ?? 'ci_test_only_hmac_key_min_32_characters_long'
    }
  };
}

export async function provisionIsolatedPgTestDb(testDbName: string): Promise<{
  pgHost: string;
  pgPort: number;
  secrets: PgTestSecrets;
  adminPool: pg.Pool;
  migratorPool: pg.Pool;
  appUrl: string;
}> {
  const { pgHost, pgPort, secrets } = await resolvePgTestConfig();
  const adminPool = new Pool({
    connectionString: `postgres://${encodeURIComponent(secrets.bootstrapUser)}:${encodeURIComponent(secrets.bootstrapPass)}@${pgHost}:${pgPort}/postgres`
  });
  adminPool.on('error', () => {});

  // Ensure non-superuser migrator & app roles exist in fresh CI Postgres containers.
  await adminPool.query(
    `DO $$
     BEGIN
       IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${secrets.migratorUser}') THEN
         CREATE ROLE ${secrets.migratorUser} WITH LOGIN PASSWORD '${secrets.migratorPass}' NOSUPERUSER NOCREATEDB NOCREATEROLE;
       END IF;
       IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${secrets.appUser}') THEN
         CREATE ROLE ${secrets.appUser} WITH LOGIN PASSWORD '${secrets.appPass}' NOSUPERUSER NOCREATEDB NOCREATEROLE;
       END IF;
     END
     $$;`
  );

  await adminPool.query(
    `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
    [testDbName]
  );
  await adminPool.query(`DROP DATABASE IF EXISTS ${testDbName}`);
  await adminPool.query(`CREATE DATABASE ${testDbName} OWNER ${secrets.migratorUser}`);

  const superPool = new Pool({
    connectionString: `postgres://${encodeURIComponent(secrets.bootstrapUser)}:${encodeURIComponent(secrets.bootstrapPass)}@${pgHost}:${pgPort}/${testDbName}`
  });
  await superPool.query('CREATE EXTENSION IF NOT EXISTS postgis');
  await superPool.query('CREATE EXTENSION IF NOT EXISTS pgcrypto');
  await superPool.query(`GRANT USAGE, CREATE ON SCHEMA public TO ${secrets.migratorUser}`);
  await superPool.query(`GRANT USAGE ON SCHEMA public TO ${secrets.appUser}`);
  await superPool.query(
    `ALTER DEFAULT PRIVILEGES FOR ROLE ${secrets.migratorUser} IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${secrets.appUser}`
  );
  await superPool.query(
    `ALTER DEFAULT PRIVILEGES FOR ROLE ${secrets.migratorUser} IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO ${secrets.appUser}`
  );
  await superPool.end();

  const migratorPool = new Pool({
    connectionString: `postgres://${encodeURIComponent(secrets.migratorUser)}:${encodeURIComponent(secrets.migratorPass)}@${pgHost}:${pgPort}/${testDbName}`
  });
  migratorPool.on('error', () => {});
  const appUrl = `postgres://${encodeURIComponent(secrets.appUser)}:${encodeURIComponent(secrets.appPass)}@${pgHost}:${pgPort}/${testDbName}`;

  return { pgHost, pgPort, secrets, adminPool, migratorPool, appUrl };
}
