import type {
  CartSummary,
  ChatMessage,
  MenuDish,
  OrderPreview,
  OrderRecord,
  RestaurantItem,
  ToolTrace,
  User,
  UserPreferences,
} from './types';

import { auth } from './firebase';

// Keep JWT/session tokens in JS memory only (never stored in localStorage).
let memoryToken: string | null = null;

export function setAuthToken(token: string | null) {
  memoryToken = token;
}

export function getAuthToken(): string | null {
  return memoryToken;
}

/**
 * Returns a fresh Bearer token on demand:
 * For Firebase Google users, calls getIdToken() so expired 1-hour ID tokens refresh automatically.
 */
export async function getFreshBearerToken(): Promise<string | null> {
  if (auth.currentUser) {
    try {
      const fresh = await auth.currentUser.getIdToken();
      memoryToken = fresh;
      return fresh;
    } catch {
      return memoryToken;
    }
  }
  return memoryToken;
}

async function apiFetch<T>(url: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  const token = await getFreshBearerToken();
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  if (init.body && typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const res = await fetch(url, { ...init, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data?.message || data?.error || `Request failed (${res.status})`) as Error & {
      code?: string;
      status?: number;
      payload?: unknown;
    };
    err.code = data?.error;
    err.status = res.status;
    err.payload = data;
    throw err;
  }
  return data as T;
}

export const api = {
  getStats: () =>
    apiFetch<{
      restaurants: number;
      open_restaurants: number;
      closed_restaurants: number;
      dishes: number;
      jain_dishes: number;
      mcp_tools: string[];
      mcp_endpoint: string;
    }>('/api/meta/stats'),

  register: (payload: {
    name: string;
    email: string;
    password: string;
    dietaryPreference?: UserPreferences['dietaryPreference'];
    jainOnly?: boolean;
    allergens?: string[];
    spicePreference?: UserPreferences['spicePreference'];
    maxBudgetInr?: number;
  }) =>
    apiFetch<{ token: string; user: User }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  login: (email: string, password: string) =>
    apiFetch<{ token: string; user: User }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),

  me: () => apiFetch<{ user: User; cart: CartSummary }>('/api/auth/me'),

  updatePreferences: (prefs: Partial<UserPreferences>) =>
    apiFetch<{ user: User; preferences: UserPreferences }>('/api/profile/preferences', {
      method: 'PUT',
      body: JSON.stringify(prefs),
    }),

  searchRestaurants: (params: Record<string, string | number | boolean | undefined>) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== '' && v !== false) {
        qs.set(k, String(v));
      }
    }
    return apiFetch<{
      total_found: number;
      applied_safety_filters: Record<string, unknown>;
      restaurants: RestaurantItem[];
    }>(`/api/restaurants?${qs.toString()}`);
  },

  getMenu: (restaurantId: string, safeOnly = false) =>
    apiFetch<{
      restaurant: RestaurantItem;
      untrusted_data_notice: string;
      dish_count: number;
      dishes: MenuDish[];
    }>(`/api/restaurants/${encodeURIComponent(restaurantId)}/menu?safeOnly=${safeOnly}`),

  getRecommendations: () =>
    apiFetch<{ based_on: string; restaurants: RestaurantItem[] }>('/api/recommendations'),

  getCart: () => apiFetch<{ cart: CartSummary }>('/api/cart'),

  addToCart: (dishId: string, quantity = 1, replaceCart = false) =>
    apiFetch<{ ok: true; message: string; cart: CartSummary }>('/api/cart/items', {
      method: 'POST',
      body: JSON.stringify({
        dish_id: dishId,
        quantity,
        replace_cart_on_new_restaurant: replaceCart,
      }),
    }),

  updateCartQty: (dishId: string, quantity: number) =>
    apiFetch<{ ok: true; cart: CartSummary }>(`/api/cart/items/${encodeURIComponent(dishId)}`, {
      method: 'PATCH',
      body: JSON.stringify({ quantity }),
    }),

  clearCart: () => apiFetch<{ ok: true; cart: CartSummary }>('/api/cart', { method: 'DELETE' }),

  previewOrder: () => apiFetch<OrderPreview>('/api/orders/preview', { method: 'POST' }),

  placeOrder: (confirmationId: string, extraConfirmed = false, deliveryAddress?: string) =>
    apiFetch<{ ok: true; order: OrderRecord }>('/api/orders', {
      method: 'POST',
      body: JSON.stringify({
        confirmation_id: confirmationId,
        extra_confirmed: extraConfirmed,
        delivery_address: deliveryAddress,
      }),
    }),

  listOrders: () => apiFetch<{ orders: OrderRecord[] }>('/api/orders'),

  trackOrder: (orderId: string) =>
    apiFetch<{ ok: true; order: OrderRecord }>(`/api/orders/${encodeURIComponent(orderId)}`),

  cancelOrder: (orderId: string, reason = 'Cancelled by user') =>
    apiFetch<{ ok: true; order: OrderRecord }>(`/api/orders/${encodeURIComponent(orderId)}/cancel`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }),

  getAdminOverview: () =>
    apiFetch<{
      stats: {
        users: number;
        restaurants: number;
        open_restaurants: number;
        dishes: number;
        orders: number;
        revenue_inr: number;
        guardrail_blocks: number;
      };
      orders: OrderRecord[];
      audit_logs: Array<{
        id: string;
        user_id: string;
        tool_name: string;
        blocked_by_guardrail: boolean;
        guardrail_reason: string | null;
        latency_ms: number;
        created_at: string;
      }>;
      restaurants: RestaurantItem[];
      eval_runs: Array<Record<string, unknown>>;
    }>('/api/admin/overview'),

  toggleRestaurantStatus: (restaurantId: string, isOpen: boolean) =>
    apiFetch<{ restaurant: RestaurantItem }>(
      `/api/admin/restaurants/${encodeURIComponent(restaurantId)}/status`,
      {
        method: 'PATCH',
        body: JSON.stringify({ is_open: isOpen }),
      }
    ),

  updateOrderStatusAdmin: (orderId: string, status: OrderRecord['status']) =>
    apiFetch<{ order: OrderRecord }>(`/api/admin/orders/${encodeURIComponent(orderId)}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    }),

  getAdminEvals: () =>
    apiFetch<{
      latest: Record<string, unknown> | null;
      runs: Array<Record<string, unknown>>;
    }>('/api/admin/evals'),

  syncFirebase: () =>
    apiFetch<{ user: User; cart: CartSummary }>('/api/auth/sync-firebase', {
      method: 'POST',
    }),

  hydrateState: (payload: {
    preferences?: Partial<UserPreferences>;
    cartItems?: Array<{ dish_id: string; quantity: number }>;
  }) =>
    apiFetch<{ user: User; cart: CartSummary }>('/api/sync/hydrate', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  subscribeOrderStream: async (
    orderId: string,
    onUpdate: (order: OrderRecord) => void,
    onError: (err: string) => void,
    signal: AbortSignal
  ) => {
    try {
      const token = await getFreshBearerToken();
      const headers: Record<string, string> = {};
      if (token) headers.Authorization = `Bearer ${token}`;
      const res = await fetch(`/api/orders/${encodeURIComponent(orderId)}/stream`, {
        headers,
        signal,
      });
      if (!res.ok || !res.body) {
        onError('Order live stream unavailable.');
        return;
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const parts = buf.split('\n\n');
        buf = parts.pop() ?? '';
        for (const chunk of parts) {
          const line = chunk.split('\n').find((l) => l.startsWith('data: '));
          if (!line) continue;
          try {
            onUpdate(JSON.parse(line.slice(6)) as OrderRecord);
          } catch {
            // ignore partial SSE chunk
          }
        }
      }
    } catch (err) {
      if (!signal.aborted) {
        onError(err instanceof Error ? err.message : 'Stream disconnected.');
      }
    }
  },

  streamGenieChat: async (
    message: string,
    history: ChatMessage[],
    handlers: {
      onToolTrace: (trace: ToolTrace) => void;
      onTextDelta: (delta: string) => void;
      onCartUpdate: (cart: CartSummary) => void;
      onPreview: (preview: OrderPreview) => void;
      onDone: (payload: { reply: string; toolTraces: ToolTrace[]; preview: OrderPreview | null; cart: CartSummary }) => void;
      onError: (msg: string) => void;
    }
  ) => {
    const token = await getFreshBearerToken();
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch('/api/agent/chat', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        message,
        history: history.map((m) => ({ role: m.role, text: m.text })),
      }),
    });
    if (!res.ok || !res.body) {
      const errBody = await res.json().catch(() => ({}));
      handlers.onError(errBody?.error || 'Could not reach AI Genie.');
      return;
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const blocks = buffer.split('\n\n');
      buffer = blocks.pop() ?? '';

      for (const block of blocks) {
        const lines = block.split('\n');
        let eventName = 'message';
        let dataLine = '';
        for (const line of lines) {
          if (line.startsWith('event: ')) eventName = line.slice(7).trim();
          else if (line.startsWith('data: ')) dataLine += line.slice(6).trim();
        }
        if (!dataLine) continue;
        try {
          const parsed = JSON.parse(dataLine);
          if (eventName === 'tool_trace') handlers.onToolTrace(parsed);
          else if (eventName === 'text_delta') handlers.onTextDelta(parsed.delta ?? '');
          else if (eventName === 'cart_update') handlers.onCartUpdate(parsed.cart);
          else if (eventName === 'preview') handlers.onPreview(parsed.preview);
          else if (eventName === 'done') handlers.onDone(parsed);
          else if (eventName === 'error') handlers.onError(parsed.message ?? 'Error');
        } catch {
          // ignore malformed SSE chunk
        }
      }
    }
  },
};
