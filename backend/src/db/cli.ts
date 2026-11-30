import { loadConfig } from '../config/env.js';
import { createLogger } from '../lib/logger.js';
import { migrateDownLast, migrateUp } from './migrate.js';
import { createDbClients } from './pool.js';
import {
  seedAlertSources,
  seedPreparednessAndShelters,
  seedRbacAndPlatformConfig,
  seedRequestCategories,
  seedResourceCategories,
  seedTamilNaduDemoGeography
} from './seed.js';

async function main(): Promise<void> {
  const cmd = process.argv[2];
  const config = loadConfig();
  const logger = createLogger({ level: config.LOG_LEVEL });
  if (!config.DATABASE_URL) {
    throw new Error('DATABASE_URL is required for DB CLI commands.');
  }

  const { pool } = createDbClients(config.DATABASE_URL);
  try {
    if (cmd === 'up') {
      const result = await migrateUp(pool);
      logger.info({ result }, 'Database migrations applied');
    } else if (cmd === 'down') {
      const result = await migrateDownLast(pool);
      logger.info({ result }, 'Database migration rolled back');
    } else if (cmd === 'seed') {
      const geoResult = await seedTamilNaduDemoGeography(pool);
      const rbacResult = await seedRbacAndPlatformConfig(pool);
      const phase4Result = await seedPreparednessAndShelters(pool);
      const phase5Result = await seedAlertSources(pool);
      const phase6Result = await seedRequestCategories(pool);
      const phase7Result = await seedResourceCategories(pool);
      logger.info(
        { geoResult, rbacResult, phase4Result, phase5Result, phase6Result, phase7Result },
        'Tamil Nadu demo geography, RBAC, Phase 4 preparedness/shelters, Phase 5 alert sources, Phase 6 request categories & Phase 7 resource categories seeded'
      );
    } else {
      throw new Error(`Unknown DB command "${cmd ?? ''}". Expected: up | down | seed`);
    }
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
