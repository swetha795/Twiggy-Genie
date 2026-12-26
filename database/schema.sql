-- Twiggy Genie Authoritative Relational Schema (PostgreSQL 15+ / Neon)

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT,
  name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'customer' CHECK (role IN ('customer', 'admin')),
  auth_provider TEXT NOT NULL DEFAULT 'jwt' CHECK (auth_provider IN ('jwt', 'firebase')),
  dietary_preference TEXT NOT NULL DEFAULT 'veg' CHECK (dietary_preference IN ('none', 'veg', 'vegan', 'eggetarian', 'non-veg')),
  jain_only BOOLEAN NOT NULL DEFAULT FALSE,
  allergens TEXT[] NOT NULL DEFAULT '{}',
  spice_preference TEXT NOT NULL DEFAULT 'medium' CHECK (spice_preference IN ('mild', 'medium', 'spicy', 'extra-spicy')),
  max_budget_inr INTEGER NOT NULL DEFAULT 500,
  city TEXT,
  delivery_address TEXT NOT NULL DEFAULT 'Indiranagar, Bengaluru',
  location_lat DOUBLE PRECISION NOT NULL DEFAULT 12.9719,
  location_lng DOUBLE PRECISION NOT NULL DEFAULT 77.6412,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Additive upgrades for existing deployments created with earlier schema versions
ALTER TABLE users ADD COLUMN IF NOT EXISTS auth_provider TEXT NOT NULL DEFAULT 'jwt';
ALTER TABLE users ADD COLUMN IF NOT EXISTS city TEXT;

CREATE TABLE IF NOT EXISTS restaurants (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  cuisines TEXT[] NOT NULL,
  area TEXT NOT NULL,
  city TEXT NOT NULL,
  location_lat DOUBLE PRECISION NOT NULL,
  location_lng DOUBLE PRECISION NOT NULL,
  distance_km NUMERIC(4,1) NOT NULL,
  rating NUMERIC(2,1) NOT NULL,
  review_count INTEGER NOT NULL DEFAULT 0,
  is_open BOOLEAN NOT NULL DEFAULT TRUE,
  opening_hours TEXT NOT NULL,
  avg_prep_time_mins INTEGER NOT NULL,
  delivery_fee_inr INTEGER NOT NULL,
  pure_veg BOOLEAN NOT NULL DEFAULT FALSE,
  jain_friendly BOOLEAN NOT NULL DEFAULT FALSE,
  image_url TEXT,
  description TEXT
);

CREATE TABLE IF NOT EXISTS restaurant_overrides (
  restaurant_id TEXT PRIMARY KEY REFERENCES restaurants(id) ON DELETE CASCADE,
  is_open BOOLEAN NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS dishes (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT,
  category TEXT NOT NULL,
  cuisine TEXT NOT NULL,
  dietary_type TEXT NOT NULL CHECK (dietary_type IN ('veg', 'vegan', 'eggetarian', 'non-veg')),
  is_jain_friendly BOOLEAN NOT NULL DEFAULT FALSE,
  spice_level TEXT NOT NULL CHECK (spice_level IN ('mild', 'medium', 'spicy', 'extra-spicy')),
  allergens TEXT[] NOT NULL DEFAULT '{}',
  price_inr INTEGER NOT NULL,
  prep_time_mins INTEGER NOT NULL,
  rating NUMERIC(2,1) NOT NULL,
  calories INTEGER,
  is_available BOOLEAN NOT NULL DEFAULT TRUE,
  image_url TEXT
);

CREATE INDEX IF NOT EXISTS idx_dishes_restaurant ON dishes(restaurant_id);
CREATE INDEX IF NOT EXISTS idx_dishes_dietary_price ON dishes(dietary_type, price_inr);
CREATE INDEX IF NOT EXISTS idx_dishes_spice ON dishes(spice_level);
CREATE INDEX IF NOT EXISTS idx_dishes_allergens ON dishes USING GIN (allergens);

CREATE TABLE IF NOT EXISTS cart_items (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  restaurant_id TEXT NOT NULL REFERENCES restaurants(id),
  dish_id TEXT NOT NULL REFERENCES dishes(id),
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  added_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, dish_id)
);

CREATE INDEX IF NOT EXISTS idx_cart_items_user ON cart_items(user_id);

CREATE TABLE IF NOT EXISTS order_confirmations (
  confirmation_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  subtotal_inr INTEGER NOT NULL,
  delivery_fee_inr INTEGER NOT NULL,
  tax_inr INTEGER NOT NULL,
  total_inr INTEGER NOT NULL,
  eta_mins INTEGER NOT NULL,
  requires_extra_confirmation BOOLEAN NOT NULL DEFAULT FALSE,
  cart_snapshot JSONB NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_confirmations_user ON order_confirmations(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  restaurant_id TEXT NOT NULL REFERENCES restaurants(id),
  restaurant_name TEXT NOT NULL,
  confirmation_id TEXT NOT NULL UNIQUE REFERENCES order_confirmations(confirmation_id),
  items JSONB NOT NULL,
  subtotal_inr INTEGER NOT NULL,
  delivery_fee_inr INTEGER NOT NULL,
  tax_inr INTEGER NOT NULL,
  total_inr INTEGER NOT NULL,
  eta_mins INTEGER NOT NULL,
  distance_km NUMERIC(4,1) NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED')),
  delivery_address TEXT NOT NULL,
  status_history JSONB NOT NULL DEFAULT '[]',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_orders_user ON orders(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS agent_audit_logs (
  id TEXT PRIMARY KEY,
  user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  tool_name TEXT NOT NULL,
  blocked_by_guardrail BOOLEAN NOT NULL DEFAULT FALSE,
  guardrail_reason TEXT,
  latency_ms INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON agent_audit_logs(created_at DESC);

CREATE TABLE IF NOT EXISTS eval_runs (
  id TEXT PRIMARY KEY,
  report JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_eval_runs_created ON eval_runs(created_at DESC);
