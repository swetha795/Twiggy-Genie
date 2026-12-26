# Twiggy Genie — Agentic AI Food Ordering Platform

Twiggy Genie is a full-stack food ordering platform where users discover dishes, manage carts, preview orders, and track deliveries through either a modern restaurant interface or a streaming AI Genie assistant backed by strict server-side safety guardrails and an official MCP server.

## Quick Start

```bash
npm install
npm run dev
```

The Express server serves the React frontend, REST APIs (`/api/*`), SSE AI Genie endpoint (`/api/agent/chat`), real-time order tracking stream (`/api/orders/:id/stream`), and the official Streamable HTTP MCP server (`/mcp`) on port `3000`.

### Environment Variables

- `GEMINI_API_KEY` — Server-side Gemini API key (configured via Settings → Secrets in AI Studio).
- `APP_URL` — Public service URL.
- `JWT_SECRET` *(optional)* — Custom HMAC signing secret for email/password JWTs. If omitted, an ephemeral CSPRNG secret is generated at startup.

## Repository Structure

```text
src/               React 19 + TypeScript + Tailwind CSS v4 frontend
backend/           Commerce engine, strict safety guardrails, auth, and Gemini AI agent
mcp-server/        Official @modelcontextprotocol/sdk Streamable HTTP server (/mcp)
database/          PostgreSQL schema migration (schema.sql) and runtime store (store.ts)
dataset/           120 restaurants, 3,000 dishes, 40 sample intents, generator script
evaluations/       30-intent end-to-end evaluation harness and latest_report.json
tests/             Automated backend safety guardrail verification suite
server.ts          Unified Express entry point mounting Vite dev middleware / static dist
ARCHITECTURE.md    Detailed module and security flow documentation
```

## Official MCP Integration (`/mcp`)

The platform exposes all 8 typed tools via the official `@modelcontextprotocol/sdk` **Streamable HTTP** transport at `/mcp`. Every request requires a per-user `Authorization: Bearer <token>` header (either a JWT from `/api/auth/login` or a Firebase ID token).

1. `search_restaurants`
2. `get_menu`
3. `add_to_cart`
4. `view_cart`
5. `preview_order`
6. `place_order`
7. `track_order`
8. `cancel_order`

## Mandatory Safety Guardrails

Enforced directly inside `backend/guardrails.ts` and `backend/commerce.ts` (never solely in prompts):

- Allergen intersection blocking on `add_to_cart`, `preview_order`, and `place_order`.
- Strict dietary (`veg`, `vegan`, `eggetarian`) and Jain-only enforcement.
- Untrusted-data sanitization stripping prompt-injection instructions from restaurant/menu descriptions.
- Closed restaurants cannot accept cart additions or orders.
- User-bound, single-use, 10-minute expiring `confirmation_id` required from `preview_order` before `place_order`.
- Additional explicit confirmation (`extra_confirmed: true`) required whenever order total exceeds ₹2,000.
- Strict per-user ownership checks preventing cross-user cart, preview, order tracking, or cancellation access.

## Dataset Notes

No external dataset ZIP was present in the initial workspace. `dataset/generate_dataset.mjs` deterministically generates:

- **120 restaurants** (`dataset/restaurants.json`, including 12 closed kitchens and 2 prompt-injection description fixtures on `rest_003` and `rest_017`).
- **3,000 dishes** (`dataset/dishes.json`, 25 per restaurant) mapped with cuisine, dietary type, Jain-friendly status, spice level, allergens, price, prep time, calories, and rating.
- **40 sample intents** (`dataset/sample_intents.json`).

See `dataset/README.md` for instructions to swap in a supplied competition ZIP dataset.

## Testing & Evaluation Results

Run the automated guardrail test suite and 30-intent evaluation harness:

```bash
npm test
npm run eval
```

### Measured Results (`evaluations/latest_report.json`)

Evaluated deterministically against the backend commerce engine and safety guardrails (0 paid LLM calls in the offline harness):

| Metric | Measured Value |
| --- | --- |
| Intents Evaluated | 30 |
| Task Success Rate | **100%** (30 / 30) |
| Dietary Violations | **0** |
| Allergen Violations | **0** |
| Budget Violations | **0** |
| Average Tool Calls / Intent | 1.17 |
| Average Latency | 1.8 ms |
| Estimated API Cost | $0.00 (local deterministic harness; live Gemini chat incurs standard token usage) |

All **10 / 10** backend guardrail tests pass (`npm test`), verifying allergen blocking, dietary blocking, Jain enforcement, closed-kitchen rejection, prompt-injection sanitization, ETA math, confirmation-ID reuse/expiry/cross-user rejection, and the >₹2,000 second-confirmation gate.
