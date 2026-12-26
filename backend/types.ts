export type DietaryType = 'none' | 'veg' | 'vegan' | 'eggetarian' | 'non-veg';
export type DishDietaryType = 'veg' | 'vegan' | 'eggetarian' | 'non-veg';
export type SpiceLevel = 'mild' | 'medium' | 'spicy' | 'extra-spicy';
export type OrderStatus =
  | 'PLACED'
  | 'ACCEPTED'
  | 'PREPARING'
  | 'OUT_FOR_DELIVERY'
  | 'DELIVERED'
  | 'CANCELLED';

export interface UserPreferences {
  dietaryPreference: DietaryType;
  jainOnly: boolean;
  allergens: string[];
  spicePreference: SpiceLevel;
  maxBudgetInr: number;
  city?: string;
  deliveryAddress: string;
  location: { lat: number; lng: number };
}

export interface UserRecord {
  id: string;
  email: string;
  name: string;
  role: 'customer' | 'admin';
  passwordHash?: string;
  authProvider: 'jwt' | 'firebase';
  preferences: UserPreferences;
  createdAt: string;
  updatedAt: string;
}

export interface PublicUser {
  id: string;
  email: string;
  name: string;
  role: 'customer' | 'admin';
  authProvider: 'jwt' | 'firebase';
  preferences: UserPreferences;
  createdAt: string;
}

export interface Restaurant {
  id: string;
  name: string;
  cuisines: string[];
  area: string;
  city: string;
  location: {
    lat: number;
    lng: number;
    distance_km: number;
  };
  rating: number;
  review_count: number;
  is_open: boolean;
  opening_hours: string;
  avg_prep_time_mins: number;
  delivery_fee_inr: number;
  pure_veg: boolean;
  jain_friendly: boolean;
  image_url: string;
  description: string;
}

export interface Dish {
  id: string;
  restaurant_id: string;
  restaurant_name: string;
  name: string;
  description: string;
  category: string;
  cuisine: string;
  dietary_type: DishDietaryType;
  is_jain_friendly: boolean;
  spice_level: SpiceLevel;
  allergens: string[];
  price_inr: number;
  prep_time_mins: number;
  rating: number;
  is_available: boolean;
  calories: number;
  image_url: string;
}

export interface CartItem {
  dish_id: string;
  restaurant_id: string;
  restaurant_name: string;
  dish_name: string;
  unit_price_inr: number;
  quantity: number;
  dietary_type: DishDietaryType;
  is_jain_friendly: boolean;
  spice_level: SpiceLevel;
  allergens: string[];
  prep_time_mins: number;
  image_url: string;
}

export interface CartSummary {
  user_id: string;
  restaurant_id: string | null;
  restaurant_name: string | null;
  items: CartItem[];
  item_count: number;
  subtotal_inr: number;
  delivery_fee_inr: number;
  tax_inr: number;
  total_inr: number;
  eta_mins: number | null;
  distance_km: number | null;
}

export interface ConfirmationToken {
  confirmation_id: string;
  user_id: string;
  cart_snapshot: CartSummary;
  requires_extra_confirmation: boolean;
  expires_at: string;
  used_at: string | null;
  created_at: string;
}

export interface OrderStatusEvent {
  status: OrderStatus;
  timestamp: string;
  note: string;
}

export interface OrderRecord {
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
  distance_km: number;
  delivery_address: string;
  status: OrderStatus;
  status_history: OrderStatusEvent[];
  created_at: string;
  updated_at: string;
}

export interface AgentAuditLog {
  id: string;
  user_id: string;
  tool_name: string;
  blocked_by_guardrail: boolean;
  guardrail_reason: string | null;
  latency_ms: number;
  created_at: string;
}

export interface ToolTrace {
  tool: string;
  args: Record<string, unknown>;
  result_summary: string;
  blocked?: boolean;
  latency_ms: number;
}
