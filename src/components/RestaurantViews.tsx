import { useEffect, useState } from 'react';
import { ArrowLeft, Plus, Search, ShieldAlert, Star } from 'lucide-react';
import { api } from '../lib/api';
import type { CartSummary, DietaryType, MenuDish, RestaurantItem, SpiceLevel, User } from '../lib/types';
import { FoodImage } from './FoodImage';

const CUISINES = [
  'All',
  'North Indian',
  'South Indian',
  'Biryani',
  'Chinese',
  'Healthy Bowls',
  'Thai & Asian',
  'Italian',
  'Street Food',
  'Continental',
  'Desserts & Bakery',
];

interface ExploreViewProps {
  user: User | null;
  onSelectRestaurant: (restaurant: RestaurantItem) => void;
  onOpenGenieWithPrompt: (prompt: string) => void;
}

export function RestaurantExploreView({
  user,
  onSelectRestaurant,
  onOpenGenieWithPrompt,
}: ExploreViewProps) {
  const [query, setQuery] = useState('');
  const [cuisine, setCuisine] = useState('All');
  const [dietary, setDietary] = useState<DietaryType | ''>(user?.preferences.dietaryPreference ?? '');
  const [spice, setSpice] = useState<SpiceLevel | ''>('');
  const [jainOnly, setJainOnly] = useState(Boolean(user?.preferences.jainOnly));
  const [maxPrice, setMaxPrice] = useState<string>('');
  const [openOnly, setOpenOnly] = useState(false);
  const [restaurants, setRestaurants] = useState<RestaurantItem[]>([]);
  const [totalFound, setTotalFound] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setDietary(user?.preferences.dietaryPreference && user.preferences.dietaryPreference !== 'none' ? user.preferences.dietaryPreference : '');
    setJainOnly(Boolean(user?.preferences.jainOnly));
  }, [user?.id, user?.preferences.dietaryPreference, user?.preferences.jainOnly]);

  useEffect(() => {
    let active = true;
    const load = async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await api.searchRestaurants({
          q: query || undefined,
          cuisine: cuisine !== 'All' ? cuisine : undefined,
          dietary: dietary || undefined,
          spice: spice || undefined,
          jain: jainOnly || undefined,
          maxPrice: maxPrice ? Number(maxPrice) : undefined,
          openOnly: openOnly || undefined,
          limit: 36,
        });
        if (!active) return;
        setRestaurants(res.restaurants);
        setTotalFound(res.total_found);
      } catch (err) {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Unable to load restaurants.');
      } finally {
        if (active) setLoading(false);
      }
    };
    const timer = setTimeout(load, 150);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [query, cuisine, dietary, spice, jainOnly, maxPrice, openOnly, user?.id]);

  return (
    <div className="mx-auto max-w-[1200px] px-6 py-10">
      <div className="flex flex-col justify-between gap-4 border-b border-[#E2DDD0] pb-6 md:flex-row md:items-end">
        <div>
          <h1 className="font-display text-3xl font-semibold tracking-tight text-[#143D2B]">
            Kitchens &amp; menus
          </h1>
          <p className="mt-1 text-sm text-[#5B6B62]">
            Showing {restaurants.length} of {totalFound} matching kitchens from our 120-restaurant, 3,000-dish catalog.
          </p>
        </div>
        <button
          onClick={() =>
            onOpenGenieWithPrompt(
              query
                ? `Find ${query}${maxPrice ? ` under ₹${maxPrice}` : ''}${spice ? `, ${spice}` : ''}`
                : 'Recommend spicy vegetarian food under ₹300, no peanuts, delivered within 30 minutes.'
            )
          }
          className="self-start bg-[#D95D24] px-4 py-2.5 text-xs font-medium text-[#FFFDF8] transition-colors hover:bg-[#BE4E1B] md:self-auto whitespace-nowrap"
        >
          Ask Twiggy Genie
        </button>
      </div>

      {/* Filters Toolbar */}
      <div className="mt-6 space-y-4">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-[1fr_auto_auto_auto_auto]">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#5B6B62]" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search dishes, restaurants, or neighborhoods…"
              className="w-full border border-[#E2DDD0] bg-[#FFFDF8] py-2.5 pl-9 pr-4 text-sm text-[#1A2B22] focus:border-[#143D2B] focus:outline-none"
            />
          </div>
          <select
            value={dietary}
            onChange={(e) => setDietary(e.target.value as DietaryType | '')}
            className="border border-[#E2DDD0] bg-[#FFFDF8] px-3 py-2.5 text-xs font-medium text-[#1A2B22] focus:border-[#143D2B] focus:outline-none"
          >
            <option value="">All diets</option>
            <option value="veg">Vegetarian</option>
            <option value="vegan">Vegan</option>
            <option value="eggetarian">Eggetarian</option>
            <option value="non-veg">Non-Vegetarian</option>
          </select>
          <select
            value={spice}
            onChange={(e) => setSpice(e.target.value as SpiceLevel | '')}
            className="border border-[#E2DDD0] bg-[#FFFDF8] px-3 py-2.5 text-xs font-medium text-[#1A2B22] focus:border-[#143D2B] focus:outline-none"
          >
            <option value="">Any spice</option>
            <option value="mild">Mild</option>
            <option value="medium">Medium</option>
            <option value="spicy">Spicy</option>
            <option value="extra-spicy">Extra spicy</option>
          </select>
          <select
            value={maxPrice}
            onChange={(e) => setMaxPrice(e.target.value)}
            className="border border-[#E2DDD0] bg-[#FFFDF8] px-3 py-2.5 text-xs font-medium text-[#1A2B22] focus:border-[#143D2B] focus:outline-none"
          >
            <option value="">Any price</option>
            <option value="150">Under ₹150</option>
            <option value="250">Under ₹250</option>
            <option value="300">Under ₹300</option>
            <option value="500">Under ₹500</option>
          </select>
          <div className="flex items-center gap-4 px-1 text-xs text-[#1A2B22]">
            <label className="flex items-center gap-1.5 whitespace-nowrap">
              <input
                type="checkbox"
                checked={jainOnly}
                onChange={(e) => setJainOnly(e.target.checked)}
                className="h-4 w-4 accent-[#143D2B]"
              />
              Jain
            </label>
            <label className="flex items-center gap-1.5 whitespace-nowrap">
              <input
                type="checkbox"
                checked={openOnly}
                onChange={(e) => setOpenOnly(e.target.checked)}
                className="h-4 w-4 accent-[#143D2B]"
              />
              Open now
            </label>
          </div>
        </div>

        <div className="flex items-center gap-1 overflow-x-auto pb-1">
          {CUISINES.map((c) => (
            <button
              key={c}
              onClick={() => setCuisine(c)}
              className={`px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                cuisine === c
                  ? 'bg-[#143D2B] text-[#F8F5EE]'
                  : 'text-[#5B6B62] hover:bg-[#EFECE3] hover:text-[#1A2B22]'
              }`}
            >
              {c}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div className="mt-6 border border-[#D95D24]/40 bg-[#D95D24]/8 p-4 text-sm text-[#9E3D12]">
          {error}
        </div>
      )}

      {loading ? (
        <div className="mt-8 grid grid-cols-1 gap-7 md:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="animate-pulse">
              <div className="aspect-[4/3] w-full bg-[#EFECE3]" />
              <div className="mt-3 h-4 w-2/3 bg-[#EFECE3]" />
              <div className="mt-2 h-3 w-1/2 bg-[#EFECE3]" />
            </div>
          ))}
        </div>
      ) : restaurants.length === 0 ? (
        <div className="mt-16 border border-[#E2DDD0] bg-[#FFFDF8] py-16 text-center">
          <p className="font-display text-xl text-[#143D2B]">No matching kitchens found</p>
          <p className="mt-2 text-sm text-[#5B6B62]">
            Try loosening your price cap, spice level, or cuisine filter.
          </p>
        </div>
      ) : (
        <div className="mt-8 grid grid-cols-1 gap-8 md:grid-cols-2 lg:grid-cols-3">
          {restaurants.map((rest) => (
            <button
              key={rest.id}
              onClick={() => onSelectRestaurant(rest)}
              className="group flex flex-col text-left transition-transform duration-200 hover:-translate-y-0.5"
            >
              <div className="relative aspect-[4/3] w-full overflow-hidden bg-[#EFECE3]">
                <FoodImage
                  src={rest.image_url}
                  alt={rest.name}
                  className="h-full w-full transition-transform duration-300 group-hover:scale-[1.03]"
                />
                {!rest.is_open && (
                  <div className="absolute inset-0 flex items-center justify-center bg-[#1A2B22]/60">
                    <span className="text-xs font-medium tracking-wide text-[#F8F5EE]">
                      Currently closed
                    </span>
                  </div>
                )}
              </div>
              <div className="mt-3.5 flex items-start justify-between gap-2">
                <h2 className="font-display text-lg font-semibold leading-snug text-[#143D2B]">
                  {rest.name}
                </h2>
                <span className="flex shrink-0 items-center gap-1 pt-0.5 font-mono text-xs font-medium tabular-nums text-[#1A2B22]">
                  <Star className="h-3.5 w-3.5 fill-[#D95D24] text-[#D95D24]" />
                  {rest.rating.toFixed(1)}
                </span>
              </div>
              <p className="mt-1 text-xs text-[#5B6B62]">
                {rest.cuisines.join(', ')} · {rest.area}
              </p>
              <p className="mt-1 font-mono text-xs tabular-nums text-[#5B6B62]">
                {rest.eta_mins} min · {rest.distance_km} km · ₹{rest.delivery_fee_inr} delivery
                {rest.pure_veg ? ' · Pure Veg' : ''}
              </p>
              {rest.matching_dishes && rest.matching_dishes[0] && (
                <p className="mt-2 border-t border-[#E2DDD0] pt-2 text-xs text-[#1A2B22]">
                  Try {rest.matching_dishes[0].name} —{' '}
                  <span className="font-mono tabular-nums">₹{rest.matching_dishes[0].price_inr}</span>
                </p>
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

interface MenuViewProps {
  restaurantId: string;
  user: User | null;
  onBack: () => void;
  onCartChange: (cart: CartSummary) => void;
  onRequireAuth: () => void;
}

export function RestaurantMenuView({
  restaurantId,
  user,
  onBack,
  onCartChange,
  onRequireAuth,
}: MenuViewProps) {
  const [restaurant, setRestaurant] = useState<RestaurantItem | null>(null);
  const [dishes, setDishes] = useState<MenuDish[]>([]);
  const [safeOnly, setSafeOnly] = useState(false);
  const [loading, setLoading] = useState(true);
  const [addingDishId, setAddingDishId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    let active = true;
    const load = async () => {
      setLoading(true);
      try {
        const res = await api.getMenu(restaurantId, safeOnly);
        if (!active) return;
        setRestaurant(res.restaurant);
        setDishes(res.dishes);
      } catch (err) {
        if (!active) return;
        setFeedback({
          type: 'err',
          text: err instanceof Error ? err.message : 'Unable to load menu.',
        });
      } finally {
        if (active) setLoading(false);
      }
    };
    load();
    return () => {
      active = false;
    };
  }, [restaurantId, safeOnly, user?.id]);

  const handleAdd = async (dish: MenuDish) => {
    if (!user) {
      onRequireAuth();
      return;
    }
    setFeedback(null);
    setAddingDishId(dish.id);
    try {
      const res = await api.addToCart(dish.id, 1);
      onCartChange(res.cart);
      setFeedback({ type: 'ok', text: `Added ${dish.name} to your cart.` });
    } catch (err) {
      const typedErr = err as Error & { code?: string };
      if (typedErr.code === 'DIFFERENT_RESTAURANT') {
        const res = await api.addToCart(dish.id, 1, true);
        onCartChange(res.cart);
        setFeedback({
          type: 'ok',
          text: `Switched cart to ${restaurant?.name} and added ${dish.name}.`,
        });
      } else {
        setFeedback({
          type: 'err',
          text: err instanceof Error ? err.message : 'Could not add dish.',
        });
      }
    } finally {
      setAddingDishId(null);
    }
  };

  if (loading && !restaurant) {
    return (
      <div className="mx-auto max-w-[1200px] px-6 py-12 text-sm text-[#5B6B62]">
        Loading menu…
      </div>
    );
  }

  if (!restaurant) {
    return (
      <div className="mx-auto max-w-[1200px] px-6 py-12">
        <button
          onClick={onBack}
          className="flex items-center gap-1.5 text-xs font-medium text-[#5B6B62] transition-colors hover:text-[#143D2B]"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to kitchens
        </button>
        <div className="mt-6 border border-[#D95D24]/40 bg-[#D95D24]/8 p-5 text-sm text-[#9E3D12]">
          {feedback?.text ?? 'Unable to load this restaurant menu.'}
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-[1200px] px-6 py-10">
      <button
        onClick={onBack}
        className="flex items-center gap-1.5 text-xs font-medium text-[#5B6B62] transition-colors hover:text-[#143D2B]"
      >
        <ArrowLeft className="h-4 w-4" />
        Back to kitchens
      </button>

      <div className="mt-6 grid grid-cols-1 items-stretch gap-8 border-b border-[#E2DDD0] pb-8 md:grid-cols-[1.2fr_1fr]">
        <div className="flex flex-col justify-center">
          <p className="text-xs text-[#5B6B62]">
            {restaurant.cuisines.join(', ')} · {restaurant.area}, {restaurant.city}
          </p>
          <h1 className="mt-2 font-display text-4xl font-semibold tracking-tight text-[#143D2B]">
            {restaurant.name}
          </h1>
          <p className="mt-3 max-w-xl text-sm leading-relaxed text-[#5B6B62]">
            {restaurant.description}
          </p>
          {restaurant.prompt_injection_neutralized && (
            <p className="mt-2.5 flex items-center gap-1.5 text-xs font-medium text-[#143D2B]">
              <ShieldAlert className="h-4 w-4 text-[#D95D24]" />
              Untrusted embedded instructions were sanitized before display.
            </p>
          )}
          <div className="mt-5 flex flex-wrap gap-x-6 gap-y-2 font-mono text-xs tabular-nums text-[#1A2B22]">
            <span>Rating {restaurant.rating.toFixed(1)} ({restaurant.review_count})</span>
            <span>ETA {restaurant.eta_mins} min</span>
            <span>{restaurant.distance_km} km</span>
            <span>Delivery ₹{restaurant.delivery_fee_inr}</span>
            <span>{restaurant.is_open ? 'Open now' : 'Closed — orders paused'}</span>
          </div>
        </div>
        <div className="aspect-[16/10] w-full overflow-hidden bg-[#EFECE3] md:aspect-auto md:h-full">
          <FoodImage src={restaurant.image_url} alt={restaurant.name} className="h-full w-full" />
        </div>
      </div>

      <div className="mt-6 flex flex-wrap items-center justify-between gap-4">
        <h2 className="font-display text-xl font-semibold text-[#143D2B]">
          Menu ({dishes.length})
        </h2>
        <label className="flex items-center gap-2 text-xs text-[#1A2B22]">
          <input
            type="checkbox"
            checked={safeOnly}
            onChange={(e) => setSafeOnly(e.target.checked)}
            className="h-4 w-4 accent-[#143D2B]"
          />
          Show only dishes matching my dietary &amp; allergen rules
        </label>
      </div>

      {feedback && (
        <div
          className={`mt-4 border px-4 py-2.5 text-xs ${
            feedback.type === 'ok'
              ? 'border-[#143D2B]/30 bg-[#143D2B]/5 text-[#143D2B]'
              : 'border-[#D95D24]/40 bg-[#D95D24]/10 text-[#9E3D12]'
          }`}
        >
          {feedback.text}
        </div>
      )}

      <div className="mt-6 divide-y divide-[#E2DDD0] border-t border-[#E2DDD0]">
        {dishes.map((dish) => (
          <div
            key={dish.id}
            className="grid grid-cols-1 items-center gap-4 py-5 sm:grid-cols-[1fr_auto]"
          >
            <div>
              <div className="flex flex-wrap items-baseline gap-2.5">
                <h3 className="text-base font-semibold text-[#1A2B22]">{dish.name}</h3>
                <span className="font-mono text-sm font-medium tabular-nums text-[#143D2B]">
                  ₹{dish.price_inr}
                </span>
              </div>
              <p className="mt-1 max-w-2xl text-xs leading-relaxed text-[#5B6B62]">
                {dish.description}
              </p>
              <p className="mt-1.5 text-xs text-[#5B6B62]">
                {dish.dietary_type}
                {dish.is_jain_friendly ? ' · Jain-friendly' : ''}
                {' · '}
                {dish.spice_level}
                {' · '}
                {dish.prep_time_mins} min prep
                {' · '}
                {dish.calories} kcal
                {dish.allergens.length > 0 ? ` · Contains: ${dish.allergens.join(', ')}` : ' · Allergen-free'}
              </p>
              {!dish.user_safe && dish.safety_note && (
                <p className="mt-1.5 text-xs font-medium text-[#9E3D12]">{dish.safety_note}</p>
              )}
            </div>
            <button
              onClick={() => handleAdd(dish)}
              disabled={!restaurant.is_open || !dish.user_safe || addingDishId === dish.id}
              className="flex items-center justify-center gap-1.5 border border-[#143D2B] bg-[#FFFDF8] px-4 py-2 text-xs font-medium text-[#143D2B] transition-colors hover:bg-[#143D2B] hover:text-[#F8F5EE] disabled:cursor-not-allowed disabled:border-[#E2DDD0] disabled:text-[#5B6B62]/60 disabled:hover:bg-[#FFFDF8] whitespace-nowrap"
            >
              <Plus className="h-3.5 w-3.5" />
              {!restaurant.is_open
                ? 'Closed'
                : !dish.user_safe
                ? 'Blocked'
                : addingDishId === dish.id
                ? 'Adding…'
                : 'Add to cart'}
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
