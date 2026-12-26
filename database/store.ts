import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type pg from 'pg';
import {
  getPool,
  isDatabaseConfigured,
  pingDatabase,
  runMigrations,
  seedCatalogIfNeeded,
} from './pg.ts';
import type {
  AgentAuditLog,
  CartItem,
  ConfirmationToken,
  Dish,
  OrderRecord,
  OrderStatus,
  OrderStatusEvent,
  Restaurant,
  UserPreferences,
  UserRecord,
} from '../backend/types.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const DATASET_DIR = path.join(ROOT_DIR, 'dataset');

export const DEFAULT_PREFERENCES: UserPreferences = {
  dietaryPreference: 'none',
  jainOnly: false,
  allergens: [],
  spicePreference: 'medium',
  maxBudgetInr: 500,
  city: 'Bengaluru',
  deliveryAddress: 'Indiranagar 100ft Rd, Bengaluru',
  location: { lat: 12.9719, lng: 77.6412 },
};

export const VALID_ORDER_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  PLACED: ['ACCEPTED', 'CANCELLED'],
  ACCEPTED: ['PREPARING', 'CANCELLED'],
  PREPARING: ['OUT_FOR_DELIVERY', 'CANCELLED'],
  OUT_FOR_DELIVERY: ['DELIVERED', 'CANCELLED'],
  DELIVERED: [],
  CANCELLED: [],
};

export function isValidOrderTransition(from: OrderStatus, to: OrderStatus): boolean {
  return VALID_ORDER_TRANSITIONS[from]?.includes(to) ?? false;
}

function toIso(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string') return value;
  return new Date().toISOString();
}

interface UserRow {
  id: string;
  email: string;
  password_hash: string | null;
  name: string;
  role: 'customer' | 'admin';
  auth_provider: 'jwt' | 'firebase';
  dietary_preference: UserPreferences['dietaryPreference'];
  jain_only: boolean;
  allergens: string[];
  spice_preference: UserPreferences['spicePreference'];
  max_budget_inr: number;
  city: string | null;
  delivery_address: string;
  location_lat: number;
  location_lng: number;
  created_at: Date | string;
  updated_at: Date | string;
}

function mapUserRow(row: UserRow): UserRecord {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role,
    passwordHash: row.password_hash ?? undefined,
    authProvider: row.auth_provider ?? 'jwt',
    preferences: {
      dietaryPreference: row.dietary_preference,
      jainOnly: Boolean(row.jain_only),
      allergens: Array.isArray(row.allergens) ? row.allergens : [],
      spicePreference: row.spice_preference,
      maxBudgetInr: Number(row.max_budget_inr),
      city: row.city ?? undefined,
      deliveryAddress: row.delivery_address,
      location: {
        lat: Number(row.location_lat),
        lng: Number(row.location_lng),
      },
    },
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
}

interface ConfirmationRow {
  confirmation_id: string;
  user_id: string;
  requires_extra_confirmation: boolean;
  cart_snapshot: ConfirmationToken['cart_snapshot'];
  expires_at: Date | string;
  used_at: Date | string | null;
  created_at: Date | string;
}

function mapConfirmationRow(row: ConfirmationRow): ConfirmationToken {
  return {
    confirmation_id: row.confirmation_id,
    user_id: row.user_id,
    cart_snapshot: row.cart_snapshot,
    requires_extra_confirmation: Boolean(row.requires_extra_confirmation),
    expires_at: toIso(row.expires_at),
    used_at: row.used_at ? toIso(row.used_at) : null,
    created_at: toIso(row.created_at),
  };
}

interface OrderRow {
  id: string;
  user_id: string;
  restaurant_id: string;
  restaurant_name: string;
  confirmation_id: string;
  items: CartItem[];
  subtotal_inr: number;
  delivery_fee_inr: number;
  tax_inr: number;
  total_inr: number;
  eta_mins: number;
  distance_km: string | number;
  status: OrderStatus;
  delivery_address: string;
  status_history: OrderStatusEvent[];
  created_at: Date | string;
  updated_at: Date | string;
}

function mapOrderRow(row: OrderRow): OrderRecord {
  return {
    id: row.id,
    user_id: row.user_id,
    restaurant_id: row.restaurant_id,
    restaurant_name: row.restaurant_name,
    confirmation_id: row.confirmation_id,
    items: Array.isArray(row.items) ? row.items : [],
    subtotal_inr: Number(row.subtotal_inr),
    delivery_fee_inr: Number(row.delivery_fee_inr),
    tax_inr: Number(row.tax_inr),
    total_inr: Number(row.total_inr),
    eta_mins: Number(row.eta_mins),
    distance_km: Number(row.distance_km),
    delivery_address: row.delivery_address,
    status: row.status,
    status_history: Array.isArray(row.status_history) ? row.status_history : [],
    created_at: toIso(row.created_at),
    updated_at: toIso(row.updated_at),
  };
}

interface AuditLogRow {
  id: string;
  user_id: string | null;
  tool_name: string;
  blocked_by_guardrail: boolean;
  guardrail_reason: string | null;
  latency_ms: number | null;
  created_at: Date | string;
}

function mapAuditRow(row: AuditLogRow): AgentAuditLog {
  return {
    id: row.id,
    user_id: row.user_id ?? '__anon__',
    tool_name: row.tool_name,
    blocked_by_guardrail: Boolean(row.blocked_by_guardrail),
    guardrail_reason: row.guardrail_reason,
    latency_ms: Number(row.latency_ms ?? 0),
    created_at: toIso(row.created_at),
  };
}

interface MemoryState {
  users: Map<string, UserRecord>;
  usersByEmail: Map<string, string>;
  carts: Map<string, CartItem[]>;
  confirmations: Map<string, ConfirmationToken>;
  orders: Map<string, OrderRecord>;
  auditLogs: AgentAuditLog[];
  evalRuns: Array<Record<string, unknown>>;
  restaurantOverrides: Map<string, boolean>;
}

/**
 * Authoritative DataStore backed by Neon PostgreSQL when DATABASE_URL is configured.
 * Static catalog (120 restaurants, 3,000 dishes) is ALWAYS served from in-memory Maps
 * loaded from dataset/*.json to avoid unnecessary DB reads on every search/menu query.
 */
class DataStore {
  public readonly restaurants: Restaurant[];
  public readonly restaurantsById: Map<string, Restaurant>;
  public readonly dishes: Dish[];
  public readonly dishesById: Map<string, Dish>;
  public readonly dishesByRestaurant: Map<string, Dish[]>;

  private pool: pg.Pool | null = null;
  private initialized = false;
  private mode: 'postgresql' | 'dev-memory' = 'dev-memory';
  private mem: MemoryState = {
    users: new Map(),
    usersByEmail: new Map(),
    carts: new Map(),
    confirmations: new Map(),
    orders: new Map(),
    auditLogs: [],
    evalRuns: [],
    restaurantOverrides: new Map(),
  };

  constructor() {
    this.restaurants = JSON.parse(
      fs.readFileSync(path.join(DATASET_DIR, 'restaurants.json'), 'utf8')
    ) as Restaurant[];
    this.dishes = JSON.parse(
      fs.readFileSync(path.join(DATASET_DIR, 'dishes.json'), 'utf8')
    ) as Dish[];

    this.restaurantsById = new Map(this.restaurants.map((r) => [r.id, r]));
    this.dishesById = new Map(this.dishes.map((d) => [d.id, d]));
    this.dishesByRestaurant = new Map();
    for (const d of this.dishes) {
      const list = this.dishesByRestaurant.get(d.restaurant_id) ?? [];
      list.push(d);
      this.dishesByRestaurant.set(d.restaurant_id, list);
    }
  }

  public getStorageMode(): 'postgresql' | 'dev-memory' {
    return this.mode;
  }

  public async health(): Promise<{ mode: 'postgresql' | 'dev-memory'; connected: boolean }> {
    if (this.mode === 'postgresql') {
      const connected = await pingDatabase();
      return { mode: 'postgresql', connected };
    }
    return { mode: 'dev-memory', connected: false };
  }

  public async init(): Promise<void> {
    if (this.initialized) return;

    if (isDatabaseConfigured()) {
      const pool = getPool();
      await runMigrations(pool);
      const seeded = await seedCatalogIfNeeded(pool, this.restaurants, this.dishes);

      const { rows: overrides } = await pool.query<{ restaurant_id: string; is_open: boolean }>(
        'SELECT restaurant_id, is_open FROM restaurant_overrides'
      );
      for (const row of overrides) {
        this.applyRestaurantOverrideInMemory(row.restaurant_id, Boolean(row.is_open));
      }

      this.pool = pool;
      this.mode = 'postgresql';
      this.initialized = true;
      console.log(
        `[store] Connected to Neon PostgreSQL (seeded ${seeded.seededRestaurants} restaurants, ${seeded.seededDishes} dishes; applied ${overrides.length} override(s)).`
      );
      return;
    }

    if (process.env.NODE_ENV === 'production') {
      throw new Error(
        'FATAL: DATABASE_URL is required in production. Configure Neon PostgreSQL in environment secrets.'
      );
    }

    console.warn(
      '[store] WARNING: DATABASE_URL is not set. Running in ephemeral dev-memory mode (data will NOT persist across restarts). Add DATABASE_URL in Settings → Secrets to activate Neon PostgreSQL.'
    );
    this.mode = 'dev-memory';
    this.initialized = true;
  }

  private applyRestaurantOverrideInMemory(restaurantId: string, isOpen: boolean): Restaurant | null {
    const rest = this.restaurantsById.get(restaurantId);
    if (!rest) return null;
    rest.is_open = isOpen;
    rest.opening_hours = isOpen ? '09:00 – 23:30' : '11:00 – 21:00 (Closed now)';
    return rest;
  }

  // ── Users ───────────────────────────────────────────────────────────────────
  async getUserById(id: string): Promise<UserRecord | undefined> {
    if (!this.pool) return this.mem.users.get(id);
    const { rows } = await this.pool.query<UserRow>('SELECT * FROM users WHERE id = $1 LIMIT 1', [
      id,
    ]);
    return rows[0] ? mapUserRow(rows[0]) : undefined;
  }

  async getUserByEmail(email: string): Promise<UserRecord | undefined> {
    const normalized = email.trim().toLowerCase();
    if (!this.pool) {
      const id = this.mem.usersByEmail.get(normalized);
      return id ? this.mem.users.get(id) : undefined;
    }
    const { rows } = await this.pool.query<UserRow>(
      'SELECT * FROM users WHERE LOWER(email) = $1 LIMIT 1',
      [normalized]
    );
    return rows[0] ? mapUserRow(rows[0]) : undefined;
  }

  async upsertUser(user: UserRecord): Promise<UserRecord> {
    const normalizedEmail = user.email.trim().toLowerCase();
    const record: UserRecord = { ...user, email: normalizedEmail };
    if (!this.pool) {
      this.mem.users.set(record.id, record);
      this.mem.usersByEmail.set(normalizedEmail, record.id);
      return record;
    }
    const { rows } = await this.pool.query<UserRow>(
      `INSERT INTO users (
        id, email, password_hash, name, role, auth_provider,
        dietary_preference, jain_only, allergens, spice_preference,
        max_budget_inr, city, delivery_address, location_lat, location_lng,
        created_at, updated_at
      ) VALUES (
        $1, $2, $3, $4, $5, $6,
        $7, $8, $9::text[], $10,
        $11, $12, $13, $14, $15,
        $16, $17
      )
      ON CONFLICT (id) DO UPDATE SET
        name = EXCLUDED.name,
        password_hash = COALESCE(EXCLUDED.password_hash, users.password_hash),
        dietary_preference = EXCLUDED.dietary_preference,
        jain_only = EXCLUDED.jain_only,
        allergens = EXCLUDED.allergens,
        spice_preference = EXCLUDED.spice_preference,
        max_budget_inr = EXCLUDED.max_budget_inr,
        city = COALESCE(EXCLUDED.city, users.city),
        delivery_address = EXCLUDED.delivery_address,
        location_lat = EXCLUDED.location_lat,
        location_lng = EXCLUDED.location_lng,
        updated_at = NOW()
      RETURNING *`,
      [
        record.id,
        normalizedEmail,
        record.passwordHash ?? null,
        record.name,
        record.role,
        record.authProvider,
        record.preferences.dietaryPreference,
        record.preferences.jainOnly,
        record.preferences.allergens.map((a) => a.trim().toLowerCase()).filter(Boolean),
        record.preferences.spicePreference,
        Math.round(record.preferences.maxBudgetInr),
        record.preferences.city ?? null,
        record.preferences.deliveryAddress,
        record.preferences.location.lat,
        record.preferences.location.lng,
        record.createdAt,
        record.updatedAt,
      ]
    );
    return mapUserRow(rows[0]);
  }

  async updateUserPreferences(
    userId: string,
    partial: Partial<UserPreferences>
  ): Promise<UserRecord | null> {
    const current = await this.getUserById(userId);
    if (!current) return null;
    const nextPrefs: UserPreferences = {
      ...current.preferences,
      ...partial,
      allergens: partial.allergens
        ? Array.from(new Set(partial.allergens.map((a) => a.trim().toLowerCase()).filter(Boolean)))
        : current.preferences.allergens,
      location: partial.location ?? current.preferences.location,
    };

    if (!this.pool) {
      current.preferences = nextPrefs;
      current.updatedAt = new Date().toISOString();
      this.mem.users.set(userId, current);
      return current;
    }

    const { rows } = await this.pool.query<UserRow>(
      `UPDATE users SET
        dietary_preference = $2,
        jain_only = $3,
        allergens = $4::text[],
        spice_preference = $5,
        max_budget_inr = $6,
        city = $7,
        delivery_address = $8,
        location_lat = $9,
        location_lng = $10,
        updated_at = NOW()
      WHERE id = $1
      RETURNING *`,
      [
        userId,
        nextPrefs.dietaryPreference,
        nextPrefs.jainOnly,
        nextPrefs.allergens,
        nextPrefs.spicePreference,
        Math.round(nextPrefs.maxBudgetInr),
        nextPrefs.city ?? null,
        nextPrefs.deliveryAddress,
        nextPrefs.location.lat,
        nextPrefs.location.lng,
      ]
    );
    return rows[0] ? mapUserRow(rows[0]) : null;
  }

  async countUsers(): Promise<number> {
    if (!this.pool) return this.mem.users.size;
    const { rows } = await this.pool.query<{ count: string }>('SELECT COUNT(*)::text AS count FROM users');
    return Number(rows[0]?.count ?? 0);
  }

  // ── Carts (hydrated from in-memory catalog Maps) ────────────────────────────
  async getCart(userId: string): Promise<CartItem[]> {
    if (!this.pool) {
      const items = this.mem.carts.get(userId);
      return items ? items.map((i) => ({ ...i })) : [];
    }
    const { rows } = await this.pool.query<{
      restaurant_id: string;
      dish_id: string;
      quantity: number;
    }>(
      'SELECT restaurant_id, dish_id, quantity FROM cart_items WHERE user_id = $1 ORDER BY added_at ASC',
      [userId]
    );
    const items: CartItem[] = [];
    for (const row of rows) {
      const dish = this.dishesById.get(row.dish_id);
      const rest = this.restaurantsById.get(row.restaurant_id);
      if (!dish || !rest) continue;
      items.push({
        dish_id: dish.id,
        restaurant_id: rest.id,
        restaurant_name: rest.name,
        dish_name: dish.name,
        unit_price_inr: dish.price_inr,
        quantity: Number(row.quantity),
        dietary_type: dish.dietary_type,
        is_jain_friendly: dish.is_jain_friendly,
        spice_level: dish.spice_level,
        allergens: dish.allergens,
        prep_time_mins: dish.prep_time_mins,
        image_url: dish.image_url,
      });
    }
    return items;
  }

  async setCart(userId: string, items: CartItem[]): Promise<void> {
    if (!this.pool) {
      this.mem.carts.set(userId, items.map((i) => ({ ...i })));
      return;
    }
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('DELETE FROM cart_items WHERE user_id = $1', [userId]);
      for (const item of items) {
        const id = `ci_${crypto.randomBytes(10).toString('hex')}`;
        await client.query(
          `INSERT INTO cart_items (id, user_id, restaurant_id, dish_id, quantity)
           VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (user_id, dish_id) DO UPDATE SET quantity = EXCLUDED.quantity`,
          [id, userId, item.restaurant_id, item.dish_id, item.quantity]
        );
      }
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async clearCart(userId: string): Promise<void> {
    if (!this.pool) {
      this.mem.carts.set(userId, []);
      return;
    }
    await this.pool.query('DELETE FROM cart_items WHERE user_id = $1', [userId]);
  }

  // ── Confirmations ───────────────────────────────────────────────────────────
  async saveConfirmation(token: ConfirmationToken): Promise<void> {
    if (!this.pool) {
      this.mem.confirmations.set(token.confirmation_id, { ...token });
      return;
    }
    await this.pool.query(
      `INSERT INTO order_confirmations (
        confirmation_id, user_id, subtotal_inr, delivery_fee_inr, tax_inr,
        total_inr, eta_mins, requires_extra_confirmation, cart_snapshot,
        expires_at, used_at, created_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10, $11, $12)`,
      [
        token.confirmation_id,
        token.user_id,
        token.cart_snapshot.subtotal_inr,
        token.cart_snapshot.delivery_fee_inr,
        token.cart_snapshot.tax_inr,
        token.cart_snapshot.total_inr,
        token.cart_snapshot.eta_mins ?? 28,
        token.requires_extra_confirmation,
        JSON.stringify(token.cart_snapshot),
        token.expires_at,
        token.used_at,
        token.created_at,
      ]
    );
  }

  async getConfirmation(confirmationId: string): Promise<ConfirmationToken | undefined> {
    if (!this.pool) return this.mem.confirmations.get(confirmationId);
    const { rows } = await this.pool.query<ConfirmationRow>(
      'SELECT * FROM order_confirmations WHERE confirmation_id = $1 LIMIT 1',
      [confirmationId]
    );
    return rows[0] ? mapConfirmationRow(rows[0]) : undefined;
  }

  /**
   * Atomically consumes a confirmation token, creates the order, and clears the user's cart
   * inside one PostgreSQL transaction so concurrent replay attacks cannot succeed.
   */
  async commitOrderAtomic(
    userId: string,
    confirmationId: string,
    order: OrderRecord
  ): Promise<{ ok: true; order: OrderRecord } | { ok: false; code: 'ALREADY_USED' | 'EXPIRED' | 'INVALID_CONFIRMATION' }> {
    if (!this.pool) {
      const tok = this.mem.confirmations.get(confirmationId);
      if (!tok || tok.user_id !== userId) return { ok: false, code: 'INVALID_CONFIRMATION' };
      if (tok.used_at) return { ok: false, code: 'ALREADY_USED' };
      if (new Date(tok.expires_at).getTime() <= Date.now()) return { ok: false, code: 'EXPIRED' };
      tok.used_at = new Date().toISOString();
      this.mem.orders.set(order.id, order);
      this.mem.carts.set(userId, []);
      return { ok: true, order };
    }

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const consumed = await client.query<{ confirmation_id: string }>(
        `UPDATE order_confirmations
         SET used_at = NOW()
         WHERE confirmation_id = $1
           AND user_id = $2
           AND used_at IS NULL
           AND expires_at > NOW()
         RETURNING confirmation_id`,
        [confirmationId, userId]
      );
      if (consumed.rowCount === 0) {
        const inspect = await client.query<{ user_id: string; used_at: Date | null; expires_at: Date }>(
          'SELECT user_id, used_at, expires_at FROM order_confirmations WHERE confirmation_id = $1',
          [confirmationId]
        );
        await client.query('ROLLBACK');
        const row = inspect.rows[0];
        if (!row || row.user_id !== userId) return { ok: false, code: 'INVALID_CONFIRMATION' };
        if (row.used_at) return { ok: false, code: 'ALREADY_USED' };
        return { ok: false, code: 'EXPIRED' };
      }

      const inserted = await client.query<OrderRow>(
        `INSERT INTO orders (
          id, user_id, restaurant_id, restaurant_name, confirmation_id,
          items, subtotal_inr, delivery_fee_inr, tax_inr, total_inr,
          eta_mins, distance_km, status, delivery_address, status_history,
          created_at, updated_at
        ) VALUES (
          $1, $2, $3, $4, $5,
          $6::jsonb, $7, $8, $9, $10,
          $11, $12, $13, $14, $15::jsonb,
          $16, $17
        ) RETURNING *`,
        [
          order.id,
          order.user_id,
          order.restaurant_id,
          order.restaurant_name,
          order.confirmation_id,
          JSON.stringify(order.items),
          order.subtotal_inr,
          order.delivery_fee_inr,
          order.tax_inr,
          order.total_inr,
          order.eta_mins,
          order.distance_km,
          order.status,
          order.delivery_address,
          JSON.stringify(order.status_history),
          order.created_at,
          order.updated_at,
        ]
      );

      await client.query('DELETE FROM cart_items WHERE user_id = $1', [userId]);
      await client.query('COMMIT');
      return { ok: true, order: mapOrderRow(inserted.rows[0]) };
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  // ── Orders ──────────────────────────────────────────────────────────────────
  async saveOrder(order: OrderRecord): Promise<OrderRecord> {
    if (!this.pool) {
      this.mem.orders.set(order.id, order);
      return order;
    }
    const { rows } = await this.pool.query<OrderRow>(
      `UPDATE orders SET
        status = $2,
        status_history = $3::jsonb,
        updated_at = NOW()
      WHERE id = $1
      RETURNING *`,
      [order.id, order.status, JSON.stringify(order.status_history)]
    );
    return rows[0] ? mapOrderRow(rows[0]) : order;
  }

  async getOrder(orderId: string): Promise<OrderRecord | undefined> {
    if (!this.pool) return this.mem.orders.get(orderId);
    const { rows } = await this.pool.query<OrderRow>('SELECT * FROM orders WHERE id = $1 LIMIT 1', [
      orderId,
    ]);
    return rows[0] ? mapOrderRow(rows[0]) : undefined;
  }

  async listOrdersForUser(userId: string): Promise<OrderRecord[]> {
    if (!this.pool) {
      return Array.from(this.mem.orders.values())
        .filter((o) => o.user_id === userId)
        .sort((a, b) => b.created_at.localeCompare(a.created_at));
    }
    const { rows } = await this.pool.query<OrderRow>(
      'SELECT * FROM orders WHERE user_id = $1 ORDER BY created_at DESC',
      [userId]
    );
    return rows.map(mapOrderRow);
  }

  async listAllOrders(limit = 100): Promise<OrderRecord[]> {
    if (!this.pool) {
      return Array.from(this.mem.orders.values())
        .sort((a, b) => b.created_at.localeCompare(a.created_at))
        .slice(0, limit);
    }
    const { rows } = await this.pool.query<OrderRow>(
      'SELECT * FROM orders ORDER BY created_at DESC LIMIT $1',
      [limit]
    );
    return rows.map(mapOrderRow);
  }

  /**
   * Deterministic Order Lifecycle Simulator:
   * PLACED (0s) → ACCEPTED (12s) → PREPARING (28s) → OUT_FOR_DELIVERY (48s) → DELIVERED (72s)
   * Keeps CANCELLED orders terminal and persists every transition to PostgreSQL.
   */
  async syncSimulatedOrderStatus(order: OrderRecord): Promise<OrderRecord> {
    if (order.status === 'CANCELLED' || order.status === 'DELIVERED') {
      return order;
    }
    const elapsedSec = (Date.now() - new Date(order.created_at).getTime()) / 1000;
    const stages: Array<{ status: OrderStatus; afterSec: number; note: string }> = [
      { status: 'ACCEPTED', afterSec: 12, note: 'Kitchen confirmed your order.' },
      { status: 'PREPARING', afterSec: 28, note: 'Chef is freshly preparing your dishes.' },
      { status: 'OUT_FOR_DELIVERY', afterSec: 48, note: 'Courier picked up your order and is en route.' },
      { status: 'DELIVERED', afterSec: 72, note: 'Order delivered. Enjoy your meal!' },
    ];

    let changed = false;
    const prevStatus = order.status;
    const nextHistory = [...order.status_history];
    let nextStatus: OrderStatus = order.status;

    for (const stage of stages) {
      if (elapsedSec >= stage.afterSec) {
        const already = nextHistory.some((h) => h.status === stage.status);
        if (!already) {
          nextStatus = stage.status;
          nextHistory.push({
            status: stage.status,
            timestamp: new Date(
              new Date(order.created_at).getTime() + stage.afterSec * 1000
            ).toISOString(),
            note: stage.note,
          });
          changed = true;
        }
      }
    }

    if (!changed) return order;

    order.status = nextStatus;
    order.status_history = nextHistory;
    order.updated_at = new Date().toISOString();

    if (!this.pool) {
      this.mem.orders.set(order.id, order);
      return order;
    }

    // Conditional update prevents overwriting a concurrent CANCELLED status
    const { rows } = await this.pool.query<OrderRow>(
      `UPDATE orders SET
        status = $3,
        status_history = $4::jsonb,
        updated_at = NOW()
      WHERE id = $1 AND status = $2 AND status NOT IN ('CANCELLED', 'DELIVERED')
      RETURNING *`,
      [order.id, prevStatus, nextStatus, JSON.stringify(nextHistory)]
    );
    return rows[0] ? mapOrderRow(rows[0]) : (await this.getOrder(order.id)) ?? order;
  }

  async advanceOrderStatusManually(
    orderId: string,
    nextStatus: OrderStatus
  ): Promise<{ ok: boolean; order?: OrderRecord; error?: string }> {
    const order = await this.getOrder(orderId);
    if (!order) return { ok: false, error: 'Order not found.' };
    if (order.status === nextStatus) return { ok: true, order };
    if (!isValidOrderTransition(order.status, nextStatus)) {
      return {
        ok: false,
        error: `Invalid transition from ${order.status} to ${nextStatus}.`,
      };
    }

    const updatedHistory: OrderStatusEvent[] = [
      ...order.status_history,
      {
        status: nextStatus,
        timestamp: new Date().toISOString(),
        note: `Status updated to ${nextStatus.replaceAll('_', ' ')}.`,
      },
    ];

    if (!this.pool) {
      order.status = nextStatus;
      order.status_history = updatedHistory;
      order.updated_at = new Date().toISOString();
      this.mem.orders.set(order.id, order);
      return { ok: true, order };
    }

    const { rows } = await this.pool.query<OrderRow>(
      `UPDATE orders SET
        status = $3,
        status_history = $4::jsonb,
        updated_at = NOW()
      WHERE id = $1 AND status = $2
      RETURNING *`,
      [orderId, order.status, nextStatus, JSON.stringify(updatedHistory)]
    );
    if (!rows[0]) {
      return { ok: false, error: 'Order status changed concurrently; please refresh and retry.' };
    }
    return { ok: true, order: mapOrderRow(rows[0]) };
  }

  // ── Audit Logs ──────────────────────────────────────────────────────────────
  async appendAuditLog(entry: Omit<AgentAuditLog, 'id' | 'created_at'>): Promise<AgentAuditLog> {
    const log: AgentAuditLog = {
      id: `log_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
      created_at: new Date().toISOString(),
      ...entry,
    };

    if (!this.pool) {
      this.mem.auditLogs.unshift(log);
      if (this.mem.auditLogs.length > 500) {
        this.mem.auditLogs = this.mem.auditLogs.slice(0, 500);
      }
      return log;
    }

    const fkUserId =
      entry.user_id && entry.user_id !== '__anon__' ? entry.user_id : null;
    try {
      const { rows } = await this.pool.query<AuditLogRow>(
        `INSERT INTO agent_audit_logs (
          id, user_id, tool_name, blocked_by_guardrail, guardrail_reason, latency_ms, created_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7)
        RETURNING *`,
        [
          log.id,
          fkUserId,
          log.tool_name,
          log.blocked_by_guardrail,
          log.guardrail_reason,
          Math.round(log.latency_ms),
          log.created_at,
        ]
      );
      return mapAuditRow(rows[0]);
    } catch (err) {
      // Handle FK violation if a transient non-persisted ID is logged during read-only search
      const pgCode = (err as { code?: string }).code;
      if (pgCode === '23503') {
        const { rows } = await this.pool.query<AuditLogRow>(
          `INSERT INTO agent_audit_logs (
            id, user_id, tool_name, blocked_by_guardrail, guardrail_reason, latency_ms, created_at
          ) VALUES ($1, NULL, $2, $3, $4, $5, $6)
          RETURNING *`,
          [
            log.id,
            log.tool_name,
            log.blocked_by_guardrail,
            log.guardrail_reason,
            Math.round(log.latency_ms),
            log.created_at,
          ]
        );
        return mapAuditRow(rows[0]);
      }
      throw err;
    }
  }

  async getAuditLogs(limit = 100): Promise<AgentAuditLog[]> {
    if (!this.pool) return this.mem.auditLogs.slice(0, limit);
    const { rows } = await this.pool.query<AuditLogRow>(
      'SELECT * FROM agent_audit_logs ORDER BY created_at DESC LIMIT $1',
      [limit]
    );
    return rows.map(mapAuditRow);
  }

  // ── Evaluation Runs ─────────────────────────────────────────────────────────
  async saveEvalRun(summary: Record<string, unknown>): Promise<void> {
    if (!this.pool) {
      this.mem.evalRuns.unshift(summary);
      if (this.mem.evalRuns.length > 20) {
        this.mem.evalRuns = this.mem.evalRuns.slice(0, 20);
      }
      return;
    }
    const id = `eval_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    await this.pool.query(
      'INSERT INTO eval_runs (id, report, created_at) VALUES ($1, $2::jsonb, NOW())',
      [id, JSON.stringify(summary)]
    );
  }

  async getEvalRuns(limit = 20): Promise<Array<Record<string, unknown>>> {
    if (!this.pool) return this.mem.evalRuns.slice(0, limit);
    const { rows } = await this.pool.query<{ report: Record<string, unknown> }>(
      'SELECT report FROM eval_runs ORDER BY created_at DESC LIMIT $1',
      [limit]
    );
    return rows.map((r) => r.report);
  }

  // ── Admin Restaurant Open/Closed Overrides ──────────────────────────────────
  async toggleRestaurantOpen(restaurantId: string, isOpen: boolean): Promise<Restaurant | null> {
    const rest = this.applyRestaurantOverrideInMemory(restaurantId, isOpen);
    if (!rest) return null;
    if (!this.pool) {
      this.mem.restaurantOverrides.set(restaurantId, isOpen);
      return rest;
    }
    await this.pool.query(
      `INSERT INTO restaurant_overrides (restaurant_id, is_open, updated_at)
       VALUES ($1, $2, NOW())
       ON CONFLICT (restaurant_id) DO UPDATE SET
         is_open = EXCLUDED.is_open,
         updated_at = NOW()`,
      [restaurantId, isOpen]
    );
    return rest;
  }
}

export const store = new DataStore();
