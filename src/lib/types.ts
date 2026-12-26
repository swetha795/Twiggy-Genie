export type DietaryType = 'none' | 'veg' | 'vegan' | 'eggetarian' | 'non-veg';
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
  deliveryAddress: string;
  location: { lat: number; lng: number };
}

export interface User {
  id: string;
  email: string;
  name: string;
  role: 'customer' | 'admin';
  authProvider: 'jwt' | 'firebase';
  preferences: UserPreferences;
  createdAt: string;
}

export interface DishPreview {
  id: string;
  name: string;
  price_inr: number;
  dietary_type: string;
  is_jain_friendly: boolean;
  spice_level: string;
  allergens: string[];
  prep_time_mins: number;
  rating: number;
}

export interface RestaurantItem {
  id: string;
  name: string;
  cuisines: string[];
  area: string;
  city: string;
  rating: number;
  review_count: number;
  is_open: boolean;
  eta_mins: number;
  distance_km: number;
  delivery_fee_inr: number;
  pure_veg: boolean;
  jain_friendly: boolean;
  image_url: string;
  untrusted_description_data?: string;
  description?: string;
  prompt_injection_neutralized?: boolean;
  matching_dishes?: DishPreview[];
}

export interface MenuDish {
  id: string;
  restaurant_id: string;
  restaurant_name: string;
  name: string;
  description: string;
  category: string;
  cuisine: string;
  dietary_type: 'veg' | 'vegan' | 'eggetarian' | 'non-veg';
  is_jain_friendly: boolean;
  spice_level: SpiceLevel;
  allergens: string[];
  price_inr: number;
  prep_time_mins: number;
  rating: number;
  calories: number;
  image_url: string;
  user_safe: boolean;
  safety_note: string | null;
}

export interface CartItem {
  dish_id: string;
  restaurant_id: string;
  restaurant_name: string;
  dish_name: string;
  unit_price_inr: number;
  quantity: number;
  dietary_type: string;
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

export interface OrderPreview {
  ok: true;
  confirmation_id: string;
  expires_at: string;
  requires_extra_confirmation: boolean;
  extra_confirmation_message: string | null;
  summary: CartSummary;
  delivery_address: string;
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
  status_history: Array<{ status: OrderStatus; timestamp: string; note: string }>;
  created_at: string;
  updated_at: string;
}

export interface ToolTrace {
  tool: string;
  args: Record<string, unknown>;
  result_summary: string;
  blocked?: boolean;
  latency_ms: number;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  traces?: ToolTrace[];
  preview?: OrderPreview | null;
}
