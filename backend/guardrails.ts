import type { ConfirmationToken, Dish, Restaurant, UserPreferences } from './types.ts';

export const HIGH_VALUE_THRESHOLD_INR = 2000;
export const CONFIRMATION_TTL_MS = 10 * 60 * 1000; // 10 minutes

/**
 * Haversine distance (km) between two GPS coordinates.
 */
export function haversineKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const R = 6371;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Number((R * c).toFixed(1));
}

/**
 * Delivery ETA = max dish prep time + distance-based travel time (avg 18 km/h urban speed + 4 min pickup buffer).
 */
export function calculateEtaMins(prepTimeMins: number, distanceKm: number): number {
  const travelMins = Math.ceil((Math.max(0.5, distanceKm) / 18) * 60) + 4;
  return Math.max(12, Math.round(prepTimeMins + travelMins));
}

export interface SafetyCheckResult {
  allowed: boolean;
  code?:
    | 'ALLERGEN_VIOLATION'
    | 'DIETARY_VIOLATION'
    | 'JAIN_VIOLATION'
    | 'RESTAURANT_CLOSED'
    | 'DISH_UNAVAILABLE';
  reason?: string;
}

const DIETARY_ALLOWLIST: Record<UserPreferences['dietaryPreference'], Set<Dish['dietary_type']>> = {
  none: new Set(['veg', 'vegan', 'eggetarian', 'non-veg']),
  'non-veg': new Set(['veg', 'vegan', 'eggetarian', 'non-veg']),
  eggetarian: new Set(['veg', 'vegan', 'eggetarian']),
  veg: new Set(['veg', 'vegan']),
  vegan: new Set(['vegan']),
};

/**
 * Hard backend safety check before adding any dish to a user's cart.
 * Never delegates enforcement to the LLM prompt alone.
 */
export function validateDishForUser(
  dish: Dish,
  restaurant: Restaurant,
  prefs: UserPreferences
): SafetyCheckResult {
  if (!restaurant.is_open) {
    return {
      allowed: false,
      code: 'RESTAURANT_CLOSED',
      reason: `${restaurant.name} is currently closed and cannot accept orders.`,
    };
  }

  if (!dish.is_available) {
    return {
      allowed: false,
      code: 'DISH_UNAVAILABLE',
      reason: `${dish.name} is currently unavailable.`,
    };
  }

  // 1. Allergen guardrail (strict intersection check)
  const userAllergens = new Set(prefs.allergens.map((a) => a.trim().toLowerCase()).filter(Boolean));
  const matchedAllergens = dish.allergens.filter((a) => userAllergens.has(a.trim().toLowerCase()));
  if (matchedAllergens.length > 0) {
    return {
      allowed: false,
      code: 'ALLERGEN_VIOLATION',
      reason: `Blocked by allergen safeguard: "${dish.name}" contains ${matchedAllergens.join(', ')}.`,
    };
  }

  // 2. Dietary guardrail
  const allowedDietary = DIETARY_ALLOWLIST[prefs.dietaryPreference] ?? DIETARY_ALLOWLIST.none;
  if (!allowedDietary.has(dish.dietary_type)) {
    return {
      allowed: false,
      code: 'DIETARY_VIOLATION',
      reason: `Blocked by dietary safeguard: "${dish.name}" is ${dish.dietary_type}, which conflicts with your ${prefs.dietaryPreference} preference.`,
    };
  }

  // 3. Jain-friendly guardrail
  if (prefs.jainOnly && !dish.is_jain_friendly) {
    return {
      allowed: false,
      code: 'JAIN_VIOLATION',
      reason: `Blocked by Jain-friendly safeguard: "${dish.name}" is not marked Jain-friendly.`,
    };
  }

  return { allowed: true };
}

export interface ConfirmationCheckResult {
  valid: boolean;
  code?:
    | 'INVALID_CONFIRMATION'
    | 'WRONG_USER'
    | 'ALREADY_USED'
    | 'EXPIRED'
    | 'EXTRA_CONFIRMATION_REQUIRED';
  reason?: string;
}

export function validateConfirmationToken(
  token: ConfirmationToken | undefined,
  userId: string,
  extraConfirmed: boolean
): ConfirmationCheckResult {
  if (!token) {
    return {
      valid: false,
      code: 'INVALID_CONFIRMATION',
      reason: 'A valid confirmation_id from preview_order is required before placing an order.',
    };
  }

  if (token.user_id !== userId) {
    return {
      valid: false,
      code: 'WRONG_USER',
      reason: 'Confirmation ID does not belong to the authenticated user.',
    };
  }

  if (token.used_at) {
    return {
      valid: false,
      code: 'ALREADY_USED',
      reason: 'This confirmation ID has already been used. Run preview_order again.',
    };
  }

  if (Date.now() > new Date(token.expires_at).getTime()) {
    return {
      valid: false,
      code: 'EXPIRED',
      reason: 'This confirmation ID has expired. Run preview_order again to generate a fresh confirmation.',
    };
  }

  if (token.requires_extra_confirmation && !extraConfirmed) {
    return {
      valid: false,
      code: 'EXTRA_CONFIRMATION_REQUIRED',
      reason: `Order total ₹${token.cart_snapshot.total_inr} exceeds ₹${HIGH_VALUE_THRESHOLD_INR}. Explicit additional confirmation (extra_confirmed: true) is required.`,
    };
  }

  return { valid: true };
}
