import { Kysely, PostgresDialect } from 'kysely';
import { Pool } from 'pg';
import type { Phase2Database } from './types.js';

export interface DbClients {
  pool: Pool;
  db: Kysely<Phase2Database>;
}

export function createDbClients(databaseUrl: string): DbClients {
  const pool = new Pool({
    connectionString: databaseUrl,
    max: 15,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 15_000
  });
  const db = new Kysely<Phase2Database>({
    dialect: new PostgresDialect({ pool })
  });
  return { pool, db };
}
