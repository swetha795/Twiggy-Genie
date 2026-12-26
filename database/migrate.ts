import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { closePool, getPool, isDatabaseConfigured, runMigrations, seedCatalogIfNeeded } from './pg.ts';
import type { Dish, Restaurant } from '../backend/types.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATASET_DIR = path.resolve(__dirname, '../dataset');

async function main() {
  if (!isDatabaseConfigured()) {
    console.error('ERROR: DATABASE_URL environment secret is not set. Add it in AI Studio Secrets or .env before running db:migrate.');
    process.exit(1);
  }

  const pool = getPool();
  console.log('Running Twiggy Genie PostgreSQL schema migrations...');
  await runMigrations(pool);

  const restaurants = JSON.parse(
    fs.readFileSync(path.join(DATASET_DIR, 'restaurants.json'), 'utf8')
  ) as Restaurant[];
  const dishes = JSON.parse(
    fs.readFileSync(path.join(DATASET_DIR, 'dishes.json'), 'utf8')
  ) as Dish[];

  const seeded = await seedCatalogIfNeeded(pool, restaurants, dishes);
  console.log(
    `Migration complete. Seeded ${seeded.seededRestaurants} restaurant(s) and ${seeded.seededDishes} dish(es) (runtime reads remain in memory).`
  );
  await closePool();
}

main().catch(async (err) => {
  console.error('Migration failed:', err instanceof Error ? err.message : err);
  await closePool().catch(() => {});
  process.exit(1);
});
