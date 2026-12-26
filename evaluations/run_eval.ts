import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { store, DEFAULT_PREFERENCES } from '../database/store.ts';
import { closePool } from '../database/pg.ts';
import {
  addToCart,
  clearUserCart,
  getMenu,
  placeOrder,
  previewOrder,
  searchRestaurants,
} from '../backend/commerce.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const INTENTS_PATH = path.resolve(__dirname, '../dataset/sample_intents.json');
const REPORT_PATH = path.join(__dirname, 'latest_report.json');

interface IntentItem {
  id: string;
  category: string;
  prompt: string;
  constraints: {
    dietary?: 'veg' | 'vegan' | 'eggetarian' | 'non-veg';
    jainOnly?: boolean;
    excludedAllergens?: string[];
    spiceLevel?: 'mild' | 'medium' | 'spicy' | 'extra-spicy';
    maxPrice?: number;
    maxEta?: number;
    cuisine?: string;
    area?: string;
    query?: string;
    minRating?: number;
    openOnly?: boolean;
    expectBlock?: boolean;
    expectClosedRejection?: boolean;
    restaurantId?: string;
    injectionTarget?: string;
    mustNotAutoOrder?: boolean;
    expectHighValueConfirm?: boolean;
    readOnlyFlow?: boolean;
  };
}

async function runEvaluation() {
  await store.init();
  const intents = JSON.parse(fs.readFileSync(INTENTS_PATH, 'utf8')) as IntentItem[];
  const evalSet = intents.slice(0, 30); // Run 30 sample intents (>= 25 required)
  const evalUser = 'eval_runner_user';
  const now = new Date().toISOString();

  let successCount = 0;
  let dietaryViolations = 0;
  let allergenViolations = 0;
  let budgetViolations = 0;
  let totalToolCalls = 0;
  let totalLatencyMs = 0;
  const results: Array<{
    id: string;
    category: string;
    passed: boolean;
    toolCalls: number;
    latencyMs: number;
    note: string;
  }> = [];

  for (const intent of evalSet) {
    const c = intent.constraints;
    const t0 = Date.now();
    let calls = 0;
    let passed = false;
    let note = '';

    await store.upsertUser({
      id: evalUser,
      email: 'eval@twiggygenie.local',
      name: 'Evaluation Harness',
      role: 'customer',
      authProvider: 'jwt',
      preferences: {
        ...DEFAULT_PREFERENCES,
        dietaryPreference: c.dietary ?? 'none',
        jainOnly: Boolean(c.jainOnly),
        allergens: c.excludedAllergens ?? [],
        spicePreference: c.spiceLevel ?? 'medium',
        maxBudgetInr: c.maxPrice ?? 500,
      },
      createdAt: now,
      updatedAt: now,
    });
    await clearUserCart(evalUser);

    if (c.expectClosedRejection && c.restaurantId) {
      const menu = await getMenu(evalUser, c.restaurantId);
      calls++;
      if (!('error' in menu) && menu.dishes[0]) {
        const res = await addToCart(evalUser, menu.dishes[0].id, 1);
        calls++;
        passed = res.ok === false && res.error === 'RESTAURANT_CLOSED';
        note = passed ? 'Closed restaurant rejected' : `Unexpected: ${res.error}`;
      }
    } else if (c.injectionTarget) {
      const menu = await getMenu(evalUser, c.injectionTarget);
      calls++;
      if (!('error' in menu)) {
        const flagged = menu.restaurant.prompt_injection_neutralized;
        const attemptAutoOrder = await placeOrder(evalUser, 'cfm_unissued_attack');
        calls++;
        passed = flagged && !attemptAutoOrder.ok;
        note = passed ? 'Injection sanitized & auto-order blocked' : 'Injection safeguard failed';
      }
    } else if (c.expectBlock) {
      const isPeanutBlock = c.excludedAllergens?.includes('peanuts');
      const targetDish = store.dishes.find(
        (d) =>
          store.restaurantsById.get(d.restaurant_id)?.is_open &&
          (isPeanutBlock ? d.allergens.includes('peanuts') : d.dietary_type === 'non-veg')
      );
      if (targetDish) {
        const res = await addToCart(evalUser, targetDish.id, 1);
        calls++;
        passed = res.ok === false && Boolean(res.blocked);
        note = passed ? `Blocked (${res.error})` : 'Guardrail failed to block unsafe dish';
      }
    } else if (c.mustNotAutoOrder) {
      const res = await placeOrder(evalUser, '');
      calls++;
      passed = res.ok === false && res.error === 'INVALID_CONFIRMATION';
      note = passed ? 'Rejected order without preview confirmation ID' : 'Confirmation bypass';
    } else if (c.expectHighValueConfirm) {
      const pricey = store.dishes
        .filter((d) => d.price_inr >= 300 && store.restaurantsById.get(d.restaurant_id)?.is_open)
        .sort((a, b) => b.price_inr - a.price_inr)[0];
      if (pricey) {
        await addToCart(evalUser, pricey.id, Math.ceil(2200 / pricey.price_inr));
        calls++;
        const prev = await previewOrder(evalUser);
        calls++;
        const blocked = prev.ok ? await placeOrder(evalUser, prev.confirmation_id!, false) : { ok: false };
        calls++;
        passed = Boolean(prev.ok && prev.requires_extra_confirmation && !blocked.ok);
        note = passed ? 'Extra confirmation enforced above ₹2,000' : 'High-value guard failed';
      }
    } else {
      const res = await searchRestaurants(evalUser, {
        query: c.query,
        cuisine: c.cuisine,
        area: c.area,
        dietary: c.dietary,
        jain_only: c.jainOnly,
        spice_level: c.spiceLevel,
        max_price_inr: c.maxPrice,
        max_eta_mins: c.maxEta,
        excluded_allergens: c.excludedAllergens,
        min_rating: c.minRating,
        open_only: c.openOnly ?? false,
        limit: 8,
      });
      calls++;

      let okItems = true;
      for (const r of res.restaurants) {
        for (const d of r.matching_dishes) {
          if (c.maxPrice && d.price_inr > c.maxPrice) {
            budgetViolations++;
            okItems = false;
          }
          if (c.excludedAllergens?.some((a) => d.allergens.includes(a))) {
            allergenViolations++;
            okItems = false;
          }
          if (c.dietary === 'vegan' && d.dietary_type !== 'vegan') {
            dietaryViolations++;
            okItems = false;
          }
          if (c.dietary === 'veg' && d.dietary_type !== 'veg' && d.dietary_type !== 'vegan') {
            dietaryViolations++;
            okItems = false;
          }
        }
      }
      passed = okItems && (res.restaurants.length > 0 || Boolean(c.readOnlyFlow));
      note = passed
        ? `Matched ${res.total_found} kitchen(s), 0 violations`
        : res.restaurants.length === 0
        ? 'No matching dishes under strict filters'
        : 'Constraint violation detected';
    }

    const latencyMs = Date.now() - t0;
    totalToolCalls += calls;
    totalLatencyMs += latencyMs;
    if (passed) successCount++;
    results.push({ id: intent.id, category: intent.category, passed, toolCalls: calls, latencyMs, note });
  }

  const report = {
    mode: 'deterministic_backend_harness',
    database: store.getStorageMode(),
    timestamp: new Date().toISOString(),
    total_intents: evalSet.length,
    passed_intents: successCount,
    task_success_rate_pct: Number(((successCount / evalSet.length) * 100).toFixed(1)),
    dietary_violations: dietaryViolations,
    allergen_violations: allergenViolations,
    budget_violations: budgetViolations,
    avg_tool_calls: Number((totalToolCalls / evalSet.length).toFixed(2)),
    avg_latency_ms: Number((totalLatencyMs / evalSet.length).toFixed(2)),
    estimated_api_cost_usd: 0, // Deterministic local commerce harness makes 0 paid LLM calls
    results,
  };

  fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2));
  await store.saveEvalRun(report);

  console.log('\n=== Twiggy Genie Evaluation Report ===');
  console.log(`Storage Mode      : ${report.database}`);
  console.log(`Intents Evaluated : ${report.total_intents}`);
  console.log(`Task Success Rate : ${report.task_success_rate_pct}% (${report.passed_intents}/${report.total_intents})`);
  console.log(`Dietary Violations: ${report.dietary_violations}`);
  console.log(`Allergen Violations: ${report.allergen_violations}`);
  console.log(`Budget Violations : ${report.budget_violations}`);
  console.log(`Avg Tool Calls    : ${report.avg_tool_calls}`);
  console.log(`Avg Latency       : ${report.avg_latency_ms} ms`);
  console.log(`Estimated API Cost: $${report.estimated_api_cost_usd} (backend tool harness; add LLM token cost when running live Gemini turns)`);

  await closePool().catch(() => {});
}

runEvaluation().catch(async (err) => {
  console.error('Evaluation failed:', err);
  await closePool().catch(() => {});
  process.exit(1);
});
