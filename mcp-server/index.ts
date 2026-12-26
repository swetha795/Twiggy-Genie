import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import type { Request, Response } from 'express';
import {
  addToCart,
  cancelOrder,
  getMenu,
  placeOrder,
  previewOrder,
  searchRestaurants,
  trackOrder,
  viewCart,
} from '../backend/commerce.ts';
import { verifyBearerToken } from '../backend/security.ts';

export const MCP_TOOL_NAMES = [
  'search_restaurants',
  'get_menu',
  'add_to_cart',
  'view_cart',
  'preview_order',
  'place_order',
  'track_order',
  'cancel_order',
] as const;

export function createTwiggyMcpServer(authenticatedUserId: string): McpServer {
  const server = new McpServer({
    name: 'twiggy-genie-mcp',
    version: '1.0.0',
  });

  server.tool(
    'search_restaurants',
    'Search restaurants and dishes honoring dietary, Jain, allergen, budget, spice level, and delivery ETA constraints.',
    {
      query: z.string().optional(),
      cuisine: z.string().optional(),
      area: z.string().optional(),
      dietary: z.enum(['none', 'veg', 'vegan', 'eggetarian', 'non-veg']).optional(),
      jain_only: z.boolean().optional(),
      spice_level: z.enum(['mild', 'medium', 'spicy', 'extra-spicy']).optional(),
      max_price_inr: z.number().positive().optional(),
      max_eta_mins: z.number().positive().optional(),
      excluded_allergens: z.array(z.string()).optional(),
      open_only: z.boolean().optional(),
      min_rating: z.number().min(0).max(5).optional(),
      limit: z.number().int().min(1).max(30).optional(),
    },
    async (args) => {
      const result = await searchRestaurants(authenticatedUserId, args);
      return { content: [{ type: 'text', text: JSON.stringify(result) }] };
    }
  );

  server.tool(
    'get_menu',
    'Retrieve a restaurant menu with untrusted descriptions sanitized and per-user dietary/allergen safety flags.',
    {
      restaurant_id: z.string().min(1),
      max_price_inr: z.number().positive().optional(),
      spice_level: z.enum(['mild', 'medium', 'spicy', 'extra-spicy']).optional(),
      safe_only: z.boolean().optional(),
    },
    async ({ restaurant_id, max_price_inr, spice_level, safe_only }) => {
      const result = await getMenu(authenticatedUserId, restaurant_id, {
        max_price_inr,
        spice_level,
        safe_only,
      });
      return { content: [{ type: 'text', text: JSON.stringify(result) }] };
    }
  );

  server.tool(
    'add_to_cart',
    'Add a dish to the authenticated user cart after enforcing allergen, dietary, Jain, and open-restaurant guardrails.',
    {
      dish_id: z.string().min(1),
      quantity: z.number().int().min(1).max(20).default(1),
      replace_cart_on_new_restaurant: z.boolean().optional(),
    },
    async ({ dish_id, quantity, replace_cart_on_new_restaurant }) => {
      const result = await addToCart(authenticatedUserId, dish_id, quantity, {
        replace_cart_on_new_restaurant,
      });
      return { content: [{ type: 'text', text: JSON.stringify(result) }] };
    }
  );

  server.tool(
    'view_cart',
    'View the authenticated user shopping cart including itemized prices, tax, delivery fee, and ETA.',
    {},
    async () => {
      const result = await viewCart(authenticatedUserId);
      return { content: [{ type: 'text', text: JSON.stringify(result) }] };
    }
  );

  server.tool(
    'preview_order',
    'Preview the current cart order and issue a user-specific expiring confirmation_id required by place_order.',
    {},
    async () => {
      const result = await previewOrder(authenticatedUserId);
      return { content: [{ type: 'text', text: JSON.stringify(result) }] };
    }
  );

  server.tool(
    'place_order',
    'Place an order using a valid, unexpired confirmation_id from preview_order. Orders over ₹2,000 require extra_confirmed: true.',
    {
      confirmation_id: z.string().min(1),
      extra_confirmed: z.boolean().optional().default(false),
      delivery_address: z.string().optional(),
    },
    async ({ confirmation_id, extra_confirmed, delivery_address }) => {
      const result = await placeOrder(authenticatedUserId, confirmation_id, extra_confirmed, delivery_address);
      return { content: [{ type: 'text', text: JSON.stringify(result) }] };
    }
  );

  server.tool(
    'track_order',
    'Track live order status (PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED) for the authenticated user.',
    {
      order_id: z.string().min(1),
    },
    async ({ order_id }) => {
      const result = await trackOrder(authenticatedUserId, order_id);
      return { content: [{ type: 'text', text: JSON.stringify(result) }] };
    }
  );

  server.tool(
    'cancel_order',
    'Cancel an active (undelivered) order belonging to the authenticated user.',
    {
      order_id: z.string().min(1),
      reason: z.string().optional(),
    },
    async ({ order_id, reason }) => {
      const result = await cancelOrder(authenticatedUserId, order_id, reason);
      return { content: [{ type: 'text', text: JSON.stringify(result) }] };
    }
  );

  return server;
}

/**
 * Express handler for Streamable HTTP MCP transport mounted at `/mcp`.
 * Requires per-user Bearer token authentication on every request.
 */
export async function handleMcpHttpRequest(req: Request, res: Response): Promise<void> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({
      jsonrpc: '2.0',
      error: { code: -32001, message: 'Unauthorized: Per-user Bearer token required for /mcp.' },
      id: null,
    });
    return;
  }

  const token = authHeader.slice('Bearer '.length).trim();
  const identity = await verifyBearerToken(token);
  if (!identity) {
    res.status(401).json({
      jsonrpc: '2.0',
      error: { code: -32001, message: 'Unauthorized: Invalid or expired Bearer token.' },
      id: null,
    });
    return;
  }

  const server = createTwiggyMcpServer(identity.uid);
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined, // Stateless per-request safe isolation
  });

  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (err) {
    console.error('MCP transport error:', err);
    if (!res.headersSent) {
      res.status(500).json({
        jsonrpc: '2.0',
        error: { code: -32603, message: 'Internal MCP server error' },
        id: null,
      });
    }
  } finally {
    res.on('close', () => {
      transport.close().catch(() => {});
      server.close().catch(() => {});
    });
  }
}
