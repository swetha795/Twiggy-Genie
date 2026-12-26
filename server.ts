import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type Request, type Response, type NextFunction } from 'express';
import { createServer as createViteServer } from 'vite';
import { z } from 'zod';
import { store, DEFAULT_PREFERENCES } from './database/store.ts';
import { closePool } from './database/pg.ts';
import {
  addToCart,
  cancelOrder,
  clearUserCart,
  computeCartSummary,
  getMenu,
  placeOrder,
  previewOrder,
  searchRestaurants,
  trackOrder,
  updateCartItemQuantity,
} from './backend/commerce.ts';
import { runGenieAgentTurn } from './backend/agent.ts';
import {
  hashPassword,
  isConfiguredAdminEmail,
  signUserJwt,
  toPublicUser,
  verifyBearerToken,
  verifyEvalSecret,
  verifyPassword,
} from './backend/security.ts';
import { handleMcpHttpRequest, MCP_TOOL_NAMES } from './mcp-server/index.ts';
import type { OrderStatus, UserRecord } from './backend/types.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';

interface AuthedRequest extends Request {
  auth?: {
    uid: string;
    email: string;
    name: string;
    role: 'customer' | 'admin';
    provider: 'jwt' | 'firebase';
  };
}

async function ensureUserRecord(identity: NonNullable<AuthedRequest['auth']>): Promise<UserRecord> {
  let user = await store.getUserById(identity.uid);
  if (!user) {
    const now = new Date().toISOString();
    user = await store.upsertUser({
      id: identity.uid,
      email: identity.email,
      name: identity.name,
      role: identity.role,
      authProvider: identity.provider,
      preferences: { ...DEFAULT_PREFERENCES },
      createdAt: now,
      updatedAt: now,
    });
  }
  return user;
}

async function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): Promise<void> {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Unauthorized: Missing Bearer token.' });
    return;
  }
  const token = header.slice('Bearer '.length).trim();
  const identity = await verifyBearerToken(token);
  if (!identity) {
    res.status(401).json({ error: 'Unauthorized: Invalid or expired token.' });
    return;
  }
  try {
    req.auth = identity;
    await ensureUserRecord(identity);
    next();
  } catch (err) {
    next(err);
  }
}

async function optionalAuth(req: AuthedRequest, _res: Response, next: NextFunction): Promise<void> {
  const header = req.headers.authorization;
  if (header?.startsWith('Bearer ')) {
    try {
      const identity = await verifyBearerToken(header.slice('Bearer '.length).trim());
      if (identity) {
        req.auth = identity;
        await ensureUserRecord(identity);
      }
    } catch {
      // Treat invalid optional auth token as anonymous for public catalog browsing
    }
  }
  next();
}

function requireAdmin(req: AuthedRequest, res: Response, next: NextFunction): void {
  if (!req.auth || req.auth.role !== 'admin') {
    res.status(403).json({ error: 'Forbidden: Admin access required.' });
    return;
  }
  next();
}

// Express 4 async route safety wrapper
function asyncHandler(
  fn: (req: AuthedRequest, res: Response, next: NextFunction) => Promise<void>
) {
  return (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(fn(req as AuthedRequest, res, next)).catch(next);
  };
}

const registerSchema = z.object({
  name: z.string().trim().min(2).max(80),
  email: z.string().trim().email().max(120),
  password: z.string().min(6).max(128),
  dietaryPreference: z.enum(['none', 'veg', 'vegan', 'eggetarian', 'non-veg']).optional(),
  jainOnly: z.boolean().optional(),
  allergens: z.array(z.string().trim().max(32)).max(15).optional(),
  spicePreference: z.enum(['mild', 'medium', 'spicy', 'extra-spicy']).optional(),
  maxBudgetInr: z.number().min(50).max(10000).optional(),
});

const loginSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1),
});

const prefsSchema = z.object({
  dietaryPreference: z.enum(['none', 'veg', 'vegan', 'eggetarian', 'non-veg']).optional(),
  jainOnly: z.boolean().optional(),
  allergens: z.array(z.string().trim().max(32)).max(15).optional(),
  spicePreference: z.enum(['mild', 'medium', 'spicy', 'extra-spicy']).optional(),
  maxBudgetInr: z.number().min(50).max(20000).optional(),
  city: z.string().trim().min(2).max(80).optional(),
  deliveryAddress: z.string().trim().min(4).max(200).optional(),
  location: z.object({ lat: z.number(), lng: z.number() }).optional(),
});

const evalTokenSchema = z.object({
  diet: z.enum(['veg', 'jain', 'eggetarian', 'nonveg']),
  allergens: z.array(z.string().trim().min(1).max(40)).max(15).default([]),
  city: z.string().trim().min(2).max(80).default('Chennai'),
  budget: z.number().finite().positive().max(50000),
});

async function startServer() {
  // Initialize authoritative Neon PostgreSQL connection, migrations, and catalog overrides
  await store.init();

  const app = express();
  app.use(express.json({ limit: '1mb' }));

  // Health & DB connectivity endpoint (never leaks credentials)
  app.get(
    '/api/health',
    asyncHandler(async (_req, res) => {
      const db = await store.health();
      res.status(db.mode === 'postgresql' && !db.connected ? 503 : 200).json({
        status: db.mode === 'postgresql' && !db.connected ? 'degraded' : 'ok',
        database: db.mode,
        connected: db.connected,
        restaurants: store.restaurants.length,
        dishes: store.dishes.length,
      });
    })
  );

  // Public dataset stats
  app.get('/api/meta/stats', (_req, res) => {
    const openCount = store.restaurants.filter((r) => r.is_open).length;
    const jainDishes = store.dishes.filter((d) => d.is_jain_friendly).length;
    res.json({
      restaurants: store.restaurants.length,
      open_restaurants: openCount,
      closed_restaurants: store.restaurants.length - openCount,
      dishes: store.dishes.length,
      jain_dishes: jainDishes,
      mcp_tools: MCP_TOOL_NAMES,
      mcp_endpoint: '/mcp',
    });
  });

  // ── Competition Evaluation Token Endpoint (Exact Contract) ──────────────────
  // Request:  { diet: "veg" | "jain" | "eggetarian" | "nonveg", allergens: [], city: "Chennai", budget: 500 }
  // Auth:     X-Eval-Secret header (or Authorization: Bearer <EVAL_SECRET>)
  // Response: { token: "..." }
  app.post(
    '/api/eval/token',
    asyncHandler(async (req, res) => {
      const headerSecret =
        typeof req.headers['x-eval-secret'] === 'string'
          ? req.headers['x-eval-secret']
          : req.headers.authorization?.startsWith('Bearer ')
          ? req.headers.authorization.slice('Bearer '.length).trim()
          : undefined;

      const authCheck = verifyEvalSecret(headerSecret);
      if (authCheck.misconfigured) {
        res.status(503).json({
          error: 'EVAL_SECRET is not configured on the server (minimum 16 characters required).',
        });
        return;
      }
      if (!authCheck.ok) {
        res.status(401).json({ error: 'Unauthorized: Valid evaluation secret required.' });
        return;
      }

      const parsed = evalTokenSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: 'Invalid eval token request payload.',
          details: parsed.error.flatten(),
        });
        return;
      }

      const { diet, allergens, city, budget } = parsed.data;
      const dietaryPreference: UserRecord['preferences']['dietaryPreference'] =
        diet === 'veg' || diet === 'jain'
          ? 'veg'
          : diet === 'eggetarian'
          ? 'eggetarian'
          : 'non-veg';
      const jainOnly = diet === 'jain';

      // Keep location anchored within the catalog's operating city when the dataset has no kitchens in the requested city,
      // while preserving the requested city string on the user profile and delivery address.
      const hasCityInCatalog = store.restaurants.some(
        (r) => r.city.toLowerCase() === city.toLowerCase()
      );
      const anchorLocation = hasCityInCatalog
        ? store.restaurants.find((r) => r.city.toLowerCase() === city.toLowerCase())!.location
        : DEFAULT_PREFERENCES.location;

      const uid = `eval_${crypto.randomUUID().replaceAll('-', '')}`;
      const now = new Date().toISOString();
      const user: UserRecord = {
        id: uid,
        email: `${uid}@eval.local`,
        name: `Eval User (${city})`,
        role: 'customer', // Hardcoded: evaluation users NEVER receive admin privileges
        authProvider: 'jwt',
        preferences: {
          dietaryPreference,
          jainOnly,
          allergens: Array.from(new Set(allergens.map((a) => a.toLowerCase()))),
          spicePreference: 'medium',
          maxBudgetInr: Math.round(budget),
          city,
          deliveryAddress: `${city}, India`,
          location: { lat: anchorLocation.lat, lng: anchorLocation.lng },
        },
        createdAt: now,
        updatedAt: now,
      };

      await store.upsertUser(user);
      const token = signUserJwt(user);
      res.status(200).json({ token });
    })
  );

  // ── Auth Routes ─────────────────────────────────────────────────────────────
  app.post(
    '/api/auth/register',
    asyncHandler(async (req, res) => {
      const parsed = registerSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid registration details.', details: parsed.error.flatten() });
        return;
      }
      const email = parsed.data.email.toLowerCase();
      if (await store.getUserByEmail(email)) {
        res.status(409).json({ error: 'An account with this email already exists.' });
        return;
      }
      const now = new Date().toISOString();
      // Never grant admin to the first signup — only explicit ADMIN_EMAIL env var matches.
      const role: UserRecord['role'] = isConfiguredAdminEmail(email, false) ? 'admin' : 'customer';
      const user: UserRecord = {
        id: `usr_${crypto.randomBytes(8).toString('hex')}`,
        email,
        name: parsed.data.name,
        role,
        passwordHash: hashPassword(parsed.data.password),
        authProvider: 'jwt',
        preferences: {
          ...DEFAULT_PREFERENCES,
          dietaryPreference: parsed.data.dietaryPreference ?? 'none',
          jainOnly: parsed.data.jainOnly ?? false,
          allergens: (parsed.data.allergens ?? []).map((a) => a.toLowerCase()),
          spicePreference: parsed.data.spicePreference ?? 'medium',
          maxBudgetInr: parsed.data.maxBudgetInr ?? 500,
        },
        createdAt: now,
        updatedAt: now,
      };
      await store.upsertUser(user);
      const token = signUserJwt(user);
      res.status(201).json({ token, user: toPublicUser(user) });
    })
  );

  app.post(
    '/api/auth/login',
    asyncHandler(async (req, res) => {
      const parsed = loginSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Please enter a valid email and password.' });
        return;
      }
      const user = await store.getUserByEmail(parsed.data.email);
      if (!user || !user.passwordHash || !verifyPassword(parsed.data.password, user.passwordHash)) {
        res.status(401).json({ error: 'Invalid email or password.' });
        return;
      }
      const token = signUserJwt(user);
      res.json({ token, user: toPublicUser(user) });
    })
  );

  app.get(
    '/api/auth/me',
    requireAuth,
    asyncHandler(async (req, res) => {
      const user = await ensureUserRecord(req.auth!);
      res.json({ user: toPublicUser(user), cart: await computeCartSummary(user.id) });
    })
  );

  app.post(
    '/api/auth/sync-firebase',
    requireAuth,
    asyncHandler(async (req, res) => {
      const user = await ensureUserRecord(req.auth!);
      res.json({ user: toPublicUser(user), cart: await computeCartSummary(user.id) });
    })
  );

  // Restore preferences & cart items from Firestore snapshot (re-verified by backend guardrails)
  app.post(
    '/api/sync/hydrate',
    requireAuth,
    asyncHandler(async (req, res) => {
      const schema = z.object({
        preferences: prefsSchema.optional(),
        cartItems: z
          .array(
            z.object({
              dish_id: z.string().min(1).max(64),
              quantity: z.number().int().min(1).max(20),
            })
          )
          .max(30)
          .optional(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid hydration payload.' });
        return;
      }
      const uid = req.auth!.uid;
      if (parsed.data.preferences) {
        await store.updateUserPreferences(uid, parsed.data.preferences);
      }
      const existingCart = await store.getCart(uid);
      if (existingCart.length === 0 && parsed.data.cartItems && parsed.data.cartItems.length > 0) {
        for (const item of parsed.data.cartItems) {
          await addToCart(uid, item.dish_id, item.quantity);
        }
      }
      const user = await ensureUserRecord(req.auth!);
      res.json({ user: toPublicUser(user), cart: await computeCartSummary(uid) });
    })
  );

  // ── Profile & Preferences ───────────────────────────────────────────────────
  app.get(
    '/api/profile/preferences',
    requireAuth,
    asyncHandler(async (req, res) => {
      const user = await ensureUserRecord(req.auth!);
      res.json({ preferences: user.preferences });
    })
  );

  app.put(
    '/api/profile/preferences',
    requireAuth,
    asyncHandler(async (req, res) => {
      const parsed = prefsSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid preference values.', details: parsed.error.flatten() });
        return;
      }
      const updated = await store.updateUserPreferences(req.auth!.uid, parsed.data);
      if (!updated) {
        res.status(404).json({ error: 'User not found.' });
        return;
      }
      res.json({ user: toPublicUser(updated), preferences: updated.preferences });
    })
  );

  // ── Restaurants & Menus (in-memory catalog Maps) ────────────────────────────
  app.get(
    '/api/restaurants',
    optionalAuth,
    asyncHandler(async (req, res) => {
      const uid = req.auth?.uid ?? '__anon__';
      const result = await searchRestaurants(uid, {
        query: typeof req.query.q === 'string' ? req.query.q : undefined,
        cuisine: typeof req.query.cuisine === 'string' ? req.query.cuisine : undefined,
        area: typeof req.query.area === 'string' ? req.query.area : undefined,
        dietary:
          typeof req.query.dietary === 'string'
            ? (req.query.dietary as 'none' | 'veg' | 'vegan' | 'eggetarian' | 'non-veg')
            : undefined,
        jain_only: req.query.jain === 'true',
        spice_level:
          typeof req.query.spice === 'string' && req.query.spice !== ''
            ? (req.query.spice as 'mild' | 'medium' | 'spicy' | 'extra-spicy')
            : undefined,
        max_price_inr: req.query.maxPrice ? Number(req.query.maxPrice) : undefined,
        max_eta_mins: req.query.maxEta ? Number(req.query.maxEta) : undefined,
        excluded_allergens:
          typeof req.query.excludeAllergens === 'string' && req.query.excludeAllergens.trim()
            ? req.query.excludeAllergens.split(',').map((s) => s.trim())
            : undefined,
        open_only: req.query.openOnly === 'true',
        min_rating: req.query.minRating ? Number(req.query.minRating) : undefined,
        limit: req.query.limit ? Number(req.query.limit) : 48,
      });
      res.json(result);
    })
  );

  app.get(
    '/api/restaurants/:id/menu',
    optionalAuth,
    asyncHandler(async (req, res) => {
      const uid = req.auth?.uid ?? '__anon__';
      const menu = await getMenu(uid, req.params.id, {
        safe_only: req.query.safeOnly === 'true',
        max_price_inr: req.query.maxPrice ? Number(req.query.maxPrice) : undefined,
        spice_level:
          typeof req.query.spice === 'string' && req.query.spice !== ''
            ? (req.query.spice as 'mild' | 'medium' | 'spicy' | 'extra-spicy')
            : undefined,
      });
      if ('error' in menu) {
        res.status(404).json(menu);
        return;
      }
      res.json(menu);
    })
  );

  app.get(
    '/api/recommendations',
    requireAuth,
    asyncHandler(async (req, res) => {
      const user = await ensureUserRecord(req.auth!);
      const historyOrders = await store.listOrdersForUser(user.id);
      const preferredCuisines = new Set<string>();
      for (const o of historyOrders.slice(0, 5)) {
        const rest = store.restaurantsById.get(o.restaurant_id);
        rest?.cuisines.forEach((c) => preferredCuisines.add(c));
      }
      const topCuisine = Array.from(preferredCuisines)[0];
      const result = await searchRestaurants(user.id, {
        cuisine: topCuisine,
        dietary: user.preferences.dietaryPreference,
        jain_only: user.preferences.jainOnly,
        max_price_inr: user.preferences.maxBudgetInr,
        open_only: true,
        limit: 6,
      });
      res.json({
        based_on: topCuisine ? `Your past ${topCuisine} orders & dietary profile` : 'Your dietary profile & allergens',
        restaurants: result.restaurants,
      });
    })
  );

  // ── Cart Routes ─────────────────────────────────────────────────────────────
  app.get(
    '/api/cart',
    requireAuth,
    asyncHandler(async (req, res) => {
      res.json({ cart: await computeCartSummary(req.auth!.uid) });
    })
  );

  app.post(
    '/api/cart/items',
    requireAuth,
    asyncHandler(async (req, res) => {
      const schema = z.object({
        dish_id: z.string().min(1),
        quantity: z.number().int().min(1).max(20).default(1),
        replace_cart_on_new_restaurant: z.boolean().optional(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid cart item payload.' });
        return;
      }
      const result = await addToCart(req.auth!.uid, parsed.data.dish_id, parsed.data.quantity, {
        replace_cart_on_new_restaurant: parsed.data.replace_cart_on_new_restaurant,
      });
      if (!result.ok) {
        res.status(result.blocked ? 422 : 400).json(result);
        return;
      }
      res.json(result);
    })
  );

  app.patch(
    '/api/cart/items/:dishId',
    requireAuth,
    asyncHandler(async (req, res) => {
      const qty = Number(req.body?.quantity);
      if (!Number.isFinite(qty)) {
        res.status(400).json({ error: 'Quantity must be a number.' });
        return;
      }
      const result = await updateCartItemQuantity(req.auth!.uid, req.params.dishId, qty);
      if (!result.ok) {
        res.status(404).json(result);
        return;
      }
      res.json(result);
    })
  );

  app.delete(
    '/api/cart',
    requireAuth,
    asyncHandler(async (req, res) => {
      res.json(await clearUserCart(req.auth!.uid));
    })
  );

  // ── Order Routes ────────────────────────────────────────────────────────────
  app.post(
    '/api/orders/preview',
    requireAuth,
    asyncHandler(async (req, res) => {
      const result = await previewOrder(req.auth!.uid);
      if (!result.ok) {
        res.status(result.blocked ? 422 : 400).json(result);
        return;
      }
      res.json(result);
    })
  );

  app.post(
    '/api/orders',
    requireAuth,
    asyncHandler(async (req, res) => {
      const schema = z.object({
        confirmation_id: z.string().min(1),
        extra_confirmed: z.boolean().optional().default(false),
        delivery_address: z.string().trim().min(4).max(200).optional(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'A valid confirmation_id is required to place an order.' });
        return;
      }
      const result = await placeOrder(
        req.auth!.uid,
        parsed.data.confirmation_id,
        parsed.data.extra_confirmed,
        parsed.data.delivery_address
      );
      if (!result.ok) {
        res.status(result.error === 'EXTRA_CONFIRMATION_REQUIRED' ? 409 : 422).json(result);
        return;
      }
      res.status(201).json(result);
    })
  );

  app.get(
    '/api/orders',
    requireAuth,
    asyncHandler(async (req, res) => {
      const rawOrders = await store.listOrdersForUser(req.auth!.uid);
      const orders = await Promise.all(rawOrders.map((o) => store.syncSimulatedOrderStatus(o)));
      res.json({ orders });
    })
  );

  app.get(
    '/api/orders/:id',
    requireAuth,
    asyncHandler(async (req, res) => {
      const result = await trackOrder(req.auth!.uid, req.params.id, req.auth!.role === 'admin');
      if (!result.ok) {
        res.status(result.error === 'FORBIDDEN' ? 403 : 404).json(result);
        return;
      }
      res.json(result);
    })
  );

  app.post(
    '/api/orders/:id/cancel',
    requireAuth,
    asyncHandler(async (req, res) => {
      const reason = typeof req.body?.reason === 'string' ? req.body.reason.slice(0, 160) : 'Cancelled by user';
      const result = await cancelOrder(req.auth!.uid, req.params.id, reason);
      if (!result.ok) {
        res.status(result.error === 'FORBIDDEN' ? 403 : 400).json(result);
        return;
      }
      res.json(result);
    })
  );

  // Real-time SSE stream for simulated order tracking
  app.get(
    '/api/orders/:id/stream',
    requireAuth,
    asyncHandler(async (req, res) => {
      const check = await trackOrder(req.auth!.uid, req.params.id, req.auth!.role === 'admin');
      if (!check.ok || !check.order) {
        res.status(check.error === 'FORBIDDEN' ? 403 : 404).json(check);
        return;
      }
      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');

      let closed = false;
      const push = async () => {
        if (closed) return;
        try {
          const raw = await store.getOrder(req.params.id);
          if (!raw || closed) return;
          const updated = await store.syncSimulatedOrderStatus(raw);
          res.write(`data: ${JSON.stringify(updated)}\n\n`);
          if (updated.status === 'DELIVERED' || updated.status === 'CANCELLED') {
            clearInterval(interval);
            res.end();
          }
        } catch (err) {
          console.error('[sse] order stream error:', err);
        }
      };

      const interval = setInterval(() => {
        void push();
      }, 2500);
      req.on('close', () => {
        closed = true;
        clearInterval(interval);
      });
      await push();
    })
  );

  // ── AI Genie Agent (SSE Streaming) ──────────────────────────────────────────
  app.post(
    '/api/agent/chat',
    requireAuth,
    asyncHandler(async (req, res) => {
      const schema = z.object({
        message: z.string().trim().min(1).max(1200),
        history: z
          .array(
            z.object({
              role: z.enum(['user', 'assistant']),
              text: z.string().max(4000),
            })
          )
          .max(16)
          .optional()
          .default([]),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Please enter a valid message.' });
        return;
      }

      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');

      const sendEvent = (event: string, data: unknown) => {
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      };

      try {
        const outcome = await runGenieAgentTurn(
          req.auth!.uid,
          parsed.data.message,
          parsed.data.history,
          {
            onToolTrace: (trace) => sendEvent('tool_trace', trace),
            onTextDelta: (delta) => sendEvent('text_delta', { delta }),
            onCartUpdate: (cart) => sendEvent('cart_update', { cart }),
            onPreviewCreated: (preview) => sendEvent('preview', { preview }),
          }
        );
        sendEvent('done', {
          reply: outcome.reply,
          toolTraces: outcome.toolTraces,
          preview: outcome.preview ?? null,
          cart: await computeCartSummary(req.auth!.uid),
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Unable to reach AI Genie.';
        sendEvent('error', { message });
      } finally {
        res.end();
      }
    })
  );

  // ── Admin Dashboard Routes ──────────────────────────────────────────────────
  app.get(
    '/api/admin/overview',
    requireAuth,
    requireAdmin,
    asyncHandler(async (_req, res) => {
      const rawOrders = await store.listAllOrders(100);
      const orders = await Promise.all(rawOrders.map((o) => store.syncSimulatedOrderStatus(o)));
      const logs = await store.getAuditLogs(100);
      const blockedCount = logs.filter((l) => l.blocked_by_guardrail).length;
      res.json({
        stats: {
          users: await store.countUsers(),
          restaurants: store.restaurants.length,
          open_restaurants: store.restaurants.filter((r) => r.is_open).length,
          dishes: store.dishes.length,
          orders: orders.length,
          revenue_inr: orders
            .filter((o) => o.status !== 'CANCELLED')
            .reduce((sum, o) => sum + o.total_inr, 0),
          guardrail_blocks: blockedCount,
        },
        orders: orders.slice(0, 40),
        audit_logs: logs.slice(0, 40),
        restaurants: store.restaurants.slice(0, 40),
        eval_runs: await store.getEvalRuns(),
      });
    })
  );

  app.patch(
    '/api/admin/restaurants/:id/status',
    requireAuth,
    requireAdmin,
    asyncHandler(async (req, res) => {
      const isOpen = Boolean(req.body?.is_open);
      const updated = await store.toggleRestaurantOpen(req.params.id, isOpen);
      if (!updated) {
        res.status(404).json({ error: 'Restaurant not found.' });
        return;
      }
      res.json({ restaurant: updated });
    })
  );

  app.patch(
    '/api/admin/orders/:id/status',
    requireAuth,
    requireAdmin,
    asyncHandler(async (req, res) => {
      const status = req.body?.status as OrderStatus;
      const allowed: OrderStatus[] = [
        'PLACED',
        'ACCEPTED',
        'PREPARING',
        'OUT_FOR_DELIVERY',
        'DELIVERED',
        'CANCELLED',
      ];
      if (!allowed.includes(status)) {
        res.status(400).json({ error: 'Invalid order status.' });
        return;
      }
      const result = await store.advanceOrderStatusManually(req.params.id, status);
      if (!result.ok) {
        res.status(result.error === 'Order not found.' ? 404 : 409).json({ error: result.error });
        return;
      }
      res.json({ order: result.order });
    })
  );

  app.get(
    '/api/admin/evals',
    requireAuth,
    requireAdmin,
    asyncHandler(async (_req, res) => {
      const reportPath = path.join(__dirname, 'evaluations', 'latest_report.json');
      const latest = fs.existsSync(reportPath)
        ? JSON.parse(fs.readFileSync(reportPath, 'utf8'))
        : null;
      res.json({ latest, runs: await store.getEvalRuns() });
    })
  );

  // ── Official MCP Server (Streamable HTTP at /mcp) ───────────────────────────
  app.post('/mcp', handleMcpHttpRequest);
  app.get('/mcp', handleMcpHttpRequest);
  app.delete('/mcp', handleMcpHttpRequest);

  // ── Global API Error Handler (never leaks DB secrets or stack traces) ───────
  app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
    console.error(`[server] Error handling ${req.method} ${req.path}:`, err instanceof Error ? err.message : err);
    if (res.headersSent) return;
    res.status(500).json({ error: 'Internal server error.' });
  });

  // ── Frontend Serving (Vite in dev, dist/ in prod) ───────────────────────────
  if (!IS_PROD) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(
      `Twiggy Genie server running at http://0.0.0.0:${PORT} [db=${store.getStorageMode()}] (${store.restaurants.length} restaurants, ${store.dishes.length} dishes, MCP at /mcp)`
    );
  });

  const shutdown = async () => {
    server.close();
    await closePool().catch(() => {});
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown());
  process.on('SIGINT', () => void shutdown());
}

startServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
