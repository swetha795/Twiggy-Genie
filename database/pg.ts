import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import type { Dish, Restaurant } from '../backend/types.ts';

const { Pool } = pg;
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCHEMA_FILE = path.join(__dirname, 'schema.sql');

let poolInstance: pg.Pool | null = null;

export function getDatabaseUrl(): string | null {
  const url = process.env.DATABASE_URL?.trim();
  return url && url.length > 0 ? url : null;
}

export function isDatabaseConfigured(): boolean {
  return getDatabaseUrl() !== null;
}

function buildSslConfig(connectionString: string): pg.PoolConfig['ssl'] {
  const envFlag = (process.env.PG_SSL ?? '').trim().toLowerCase();
  if (envFlag === 'false' || envFlag === '0' || envFlag === 'disable') {
    return false;
  }
  const requiresSsl =
    envFlag === 'true' ||
    envFlag === '1' ||
    connectionString.includes('sslmode=require') ||
    connectionString.includes('sslmode=verify-full') ||
    connectionString.includes('.neon.tech') ||
    process.env.NODE_ENV === 'production';

  if (!requiresSsl) {
    return false;
  }
  const caCert = process.env.PG_CA_CERT?.trim();
  if (caCert) {
    return { rejectUnauthorized: true, ca: caCert };
  }
  return { rejectUnauthorized: true };
}

export function getPool(): pg.Pool {
  if (poolInstance) return poolInstance;
  const connectionString = getDatabaseUrl();
  if (!connectionString) {
    throw new Error('DATABASE_URL is not configured.');
  }
  poolInstance = new Pool({
    connectionString,
    ssl: buildSslConfig(connectionString),
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  });
  poolInstance.on('error', (err) => {
    console.error('[pg] Unexpected idle client error:', err.message);
  });
  return poolInstance;
}

export async function closePool(): Promise<void> {
  if (poolInstance) {
    const p = poolInstance;
    poolInstance = null;
    await p.end();
  }
}

export async function runMigrations(pool: pg.Pool): Promise<void> {
  const ddl = fs.readFileSync(SCHEMA_FILE, 'utf8');
  await pool.query(ddl);
}

/**
 * Seeds static catalog rows idempotently (ON CONFLICT DO NOTHING) solely so
 * foreign keys on cart_items, orders, and restaurant_overrides stay enforced.
 * Runtime search/menu reads continue to serve 100% from in-memory Maps.
 */
export async function seedCatalogIfNeeded(
  pool: pg.Pool,
  restaurants: Restaurant[],
  dishes: Dish[]
): Promise<{ seededRestaurants: number; seededDishes: number }> {
  const { rows: restCountRows } = await pool.query<{ count: string }>(
    'SELECT COUNT(*)::text AS count FROM restaurants'
  );
  const { rows: dishCountRows } = await pool.query<{ count: string }>(
    'SELECT COUNT(*)::text AS count FROM dishes'
  );
  const existingRests = Number(restCountRows[0]?.count ?? 0);
  const existingDishes = Number(dishCountRows[0]?.count ?? 0);

  if (existingRests >= restaurants.length && existingDishes >= dishes.length) {
    return { seededRestaurants: 0, seededDishes: 0 };
  }

  const client = await pool.connect();
  let seededRestaurants = 0;
  let seededDishes = 0;
  try {
    await client.query('BEGIN');

    if (existingRests < restaurants.length) {
      for (let i = 0; i < restaurants.length; i += 40) {
        const chunk = restaurants.slice(i, i + 40);
        const values: unknown[] = [];
        const placeholders = chunk.map((r, idx) => {
          const base = idx * 18;
          values.push(
            r.id,
            r.name,
            r.cuisines,
            r.area,
            r.city,
            r.location.lat,
            r.location.lng,
            r.location.distance_km,
            r.rating,
            r.review_count,
            r.is_open,
            r.opening_hours,
            r.avg_prep_time_mins,
            r.delivery_fee_inr,
            r.pure_veg,
            r.jain_friendly,
            r.image_url,
            r.description
          );
          const cols = Array.from({ length: 18 }, (_, c) => `$${base + c + 1}`).join(', ');
          return `(${cols})`;
        });
        const res = await client.query(
          `INSERT INTO restaurants (
            id, name, cuisines, area, city, location_lat, location_lng, distance_km,
            rating, review_count, is_open, opening_hours, avg_prep_time_mins,
            delivery_fee_inr, pure_veg, jain_friendly, image_url, description
          ) VALUES ${placeholders.join(', ')}
          ON CONFLICT (id) DO NOTHING`,
          values
        );
        seededRestaurants += res.rowCount ?? 0;
      }
    }

    if (existingDishes < dishes.length) {
      for (let i = 0; i < dishes.length; i += 100) {
        const chunk = dishes.slice(i, i + 100);
        const values: unknown[] = [];
        const placeholders = chunk.map((d, idx) => {
          const base = idx * 16;
          values.push(
            d.id,
            d.restaurant_id,
            d.name,
            d.description,
            d.category,
            d.cuisine,
            d.dietary_type,
            d.is_jain_friendly,
            d.spice_level,
            d.allergens,
            d.price_inr,
            d.prep_time_mins,
            d.rating,
            d.calories,
            d.is_available,
            d.image_url
          );
          const cols = Array.from({ length: 16 }, (_, c) => `$${base + c + 1}`).join(', ');
          return `(${cols})`;
        });
        const res = await client.query(
          `INSERT INTO dishes (
            id, restaurant_id, name, description, category, cuisine, dietary_type,
            is_jain_friendly, spice_level, allergens, price_inr, prep_time_mins,
            rating, calories, is_available, image_url
          ) VALUES ${placeholders.join(', ')}
          ON CONFLICT (id) DO NOTHING`,
          values
        );
        seededDishes += res.rowCount ?? 0;
      }
    }

    await client.query('COMMIT');
    return { seededRestaurants, seededDishes };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export async function pingDatabase(): Promise<boolean> {
  if (!isDatabaseConfigured()) return false;
  try {
    await getPool().query('SELECT 1');
    return true;
  } catch {
    return false;
  }
}
