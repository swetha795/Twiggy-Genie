# Twiggy Genie Architecture

## System Overview

Twiggy Genie separates concerns into clear modules inside one repository while running on a unified Express + Vite runtime on port `3000`:

- **`src/`** — React 19 + TypeScript + Tailwind CSS v4 frontend (Landing, Explore Kitchens, Menu Detail, AI Genie Streaming Chat, Cart Drawer, Order Confirmation & Real-Time Tracking, User Preferences, Admin Dashboard).
- **`backend/`** — Shared domain engine (`commerce.ts`), hard safety guardrails (`guardrails.ts`), authentication & prompt-injection sanitizer (`security.ts`), and streaming Gemini AI Genie agent (`agent.ts`).
- **`mcp-server/`** — Official `@modelcontextprotocol/sdk` TypeScript server mounted at `/mcp` via **Streamable HTTP** (`StreamableHTTPServerTransport`), exposing all 8 typed tools with per-user Bearer authentication.
- **`database/`** — Production PostgreSQL migration DDL (`schema.sql`) and runtime transactional store (`store.ts`) loading all 120 restaurants and 3,000 dishes with atomic persistence (`database/data/state.json`), paired with Firebase Auth & Firestore security rules (`firestore.rules`) for client-side profile and order sync.
- **`dataset/`** — Deterministic generator (`generate_dataset.mjs`) producing 120 restaurants, 3,000 dishes, and 40 sample evaluation intents (including 12 closed kitchens and 2 prompt-injection description fixtures).
- **`evaluations/`** — End-to-end evaluation script (`run_eval.ts`) executing 30 sample intents and writing `latest_report.json`.
- **`tests/`** — Automated safety guardrail verification suite (`guardrails.test.ts`).

## Request & Safety Flow

```text
Browser (React SPA) ──► Express REST / SSE (/api/*) ──┐
                                                      ├──► backend/commerce.ts ──► backend/guardrails.ts ──► database/store.ts
External MCP Client ──► Streamable HTTP (/mcp) ───────┘         │
                                                                ▼
                                                     backend/security.ts
                                          (JWT / Firebase verifyIdToken + sanitization)
```

1. **Authentication**: Users authenticate via either email/password JWT (`scrypt` salted hashes, HS256 JWT kept in JS memory) or Firebase Google Sign-In (`verifyIdToken` server-side). Both `/api/*` protected routes and `/mcp` require per-user Bearer tokens.
2. **Backend Safety Enforcement**: Dietary restrictions, Jain-only constraints, allergen blocklists, closed-restaurant blocking, cross-user isolation, single-use expiring `confirmation_id` tokens (10-minute TTL), and extra confirmation for totals above ₹2,000 are enforced in `backend/guardrails.ts` and `backend/commerce.ts`—never delegated solely to the AI prompt.
3. **Untrusted Data Defense**: Restaurant and dish descriptions pass through `sanitizeUntrustedText()` before returning to either the LLM or UI, stripping embedded instruction-override strings.
4. **Order Lifecycle Simulator**: Placed orders progress deterministically (`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`) with ETA calculated from dish preparation time plus Haversine distance travel time.
