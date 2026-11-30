import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export interface SqlExecutorClient {
  query<R = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<{ rows: R[] }>;
}

export interface MigrationPair {
  id: string;
  upFile: string;
  downFile: string;
  upSql: string;
  downSql: string;
  checksumSha256: string;
}

const DEFAULT_MIGRATIONS_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  'migrations'
);

export async function loadMigrations(migrationsDir = DEFAULT_MIGRATIONS_DIR): Promise<MigrationPair[]> {
  const entries = await fs.readdir(migrationsDir);
  const upFiles = entries.filter((f) => f.endsWith('.up.sql')).sort();
  const pairs: MigrationPair[] = [];

  for (const upFile of upFiles) {
    const id = upFile.replace(/\.up\.sql$/, '');
    const downFile = `${id}.down.sql`;
    if (!entries.includes(downFile)) {
      throw new Error(`Missing rollback SQL migration file: ${downFile}`);
    }
    const upSql = await fs.readFile(path.join(migrationsDir, upFile), 'utf8');
    const downSql = await fs.readFile(path.join(migrationsDir, downFile), 'utf8');
    const checksumSha256 = crypto.createHash('sha256').update(upSql, 'utf8').digest('hex');
    pairs.push({ id, upFile, downFile, upSql, downSql, checksumSha256 });
  }
  return pairs;
}

async function ensureSchemaMigrationsTable(client: SqlExecutorClient): Promise<void> {
  await client.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      id VARCHAR(120) PRIMARY KEY,
      checksum_sha256 CHAR(64) NOT NULL,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
  `);
}

export async function migrateUp(
  client: SqlExecutorClient,
  migrationsDir = DEFAULT_MIGRATIONS_DIR
): Promise<{ applied: string[]; skipped: string[] }> {
  await ensureSchemaMigrationsTable(client);
  const pairs = await loadMigrations(migrationsDir);
  const { rows: existing } = await client.query<{ id: string; checksum_sha256: string }>(
    'SELECT id, checksum_sha256 FROM schema_migrations ORDER BY id ASC'
  );
  const existingMap = new Map(existing.map((r) => [r.id, r.checksum_sha256]));

  const applied: string[] = [];
  const skipped: string[] = [];

  for (const m of pairs) {
    const prevChecksum = existingMap.get(m.id);
    if (prevChecksum) {
      if (prevChecksum !== m.checksumSha256) {
        throw new Error(
          `Migration checksum mismatch for ${m.id}: recorded=${prevChecksum} current=${m.checksumSha256}`
        );
      }
      skipped.push(m.id);
      continue;
    }

    await client.query('BEGIN');
    try {
      await client.query(m.upSql);
      await client.query(
        'INSERT INTO schema_migrations (id, checksum_sha256) VALUES ($1, $2)',
        [m.id, m.checksumSha256]
      );
      await client.query('COMMIT');
      applied.push(m.id);
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    }
  }

  return { applied, skipped };
}

export async function migrateDownLast(
  client: SqlExecutorClient,
  migrationsDir = DEFAULT_MIGRATIONS_DIR
): Promise<{ rolledBack: string | null }> {
  await ensureSchemaMigrationsTable(client);
  const pairs = await loadMigrations(migrationsDir);
  const { rows } = await client.query<{ id: string }>(
    'SELECT id FROM schema_migrations ORDER BY id DESC LIMIT 1'
  );
  const latestId = rows[0]?.id;
  if (!latestId) {
    return { rolledBack: null };
  }
  const target = pairs.find((p) => p.id === latestId);
  if (!target) {
    throw new Error(`Cannot rollback unknown migration ${latestId}: SQL file not found.`);
  }

  await client.query('BEGIN');
  try {
    await client.query(target.downSql);
    await client.query('DELETE FROM schema_migrations WHERE id = $1', [target.id]);
    await client.query('COMMIT');
    return { rolledBack: target.id };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  }
}
