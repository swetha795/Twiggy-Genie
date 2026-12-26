# Twiggy Genie Dataset

No external dataset ZIP was present in the initial workspace. To keep the platform fully operational with realistic scale and exact field parity, `generate_dataset.mjs` deterministically generates:

- **`restaurants.json`** — **120** restaurants across 8 Bengaluru neighborhoods and 10 cuisines (including 12 closed restaurants for closed-order guardrail tests and 2 untrusted prompt-injection description fixtures on `rest_003` and `rest_017`).
- **`dishes.json`** — **3,000** dishes (25 per restaurant) mapped with `cuisine`, `dietary_type` (`veg`, `vegan`, `eggetarian`, `non-veg`), `is_jain_friendly`, `spice_level` (`mild`, `medium`, `spicy`, `extra-spicy`), `allergens` (`peanuts`, `tree-nuts`, `dairy`, `gluten`, `soy`, `shellfish`, `eggs`), `price_inr`, `prep_time_mins`, `rating`, `calories`, and `is_available`.
- **`sample_intents.json`** — **40** evaluation intents covering constraint search, strict dietary filtering, allergen blocking, prompt-injection defense, closed-restaurant rejection, high-value >₹2,000 confirmation, multi-turn refinement, and confirmation-token enforcement.

## Using a Supplied Competition Dataset ZIP

If you have the official competition ZIP, place its JSON/CSV files inside `dataset/raw/` and run:

```bash
node dataset/generate_dataset.mjs --from-raw
```

Or map its fields into `restaurants.json`, `dishes.json`, and `sample_intents.json` matching the field contract documented above. The Express backend and MCP server automatically load `dataset/restaurants.json` and `dataset/dishes.json` at startup.
