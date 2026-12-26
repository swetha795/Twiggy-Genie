import React, { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { syncUserProfileToFirestore } from '../lib/firebase';
import type { DietaryType, RestaurantItem, SpiceLevel, User } from '../lib/types';

const ALLERGENS = ['peanuts', 'tree-nuts', 'dairy', 'gluten', 'soy', 'shellfish', 'eggs'];

interface ProfileViewProps {
  user: User;
  onUserUpdated: (user: User) => void;
  onSelectRestaurant: (rest: RestaurantItem) => void;
}

export function ProfileView({ user, onUserUpdated, onSelectRestaurant }: ProfileViewProps) {
  const [dietary, setDietary] = useState<DietaryType>(user.preferences.dietaryPreference);
  const [jainOnly, setJainOnly] = useState(user.preferences.jainOnly);
  const [spice, setSpice] = useState<SpiceLevel>(user.preferences.spicePreference);
  const [allergens, setAllergens] = useState<string[]>(user.preferences.allergens);
  const [maxBudget, setMaxBudget] = useState(user.preferences.maxBudgetInr);
  const [address, setAddress] = useState(user.preferences.deliveryAddress);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [recs, setRecs] = useState<RestaurantItem[]>([]);
  const [recsNote, setRecsNote] = useState('');

  useEffect(() => {
    api
      .getRecommendations()
      .then((res) => {
        setRecs(res.restaurants);
        setRecsNote(res.based_on);
      })
      .catch(() => {});
  }, [user.createdAt, user.preferences.dietaryPreference, user.preferences.jainOnly, user.preferences.maxBudgetInr]);

  const toggleAllergen = (a: string) => {
    setAllergens((prev) => (prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setMessage(null);
    try {
      const res = await api.updatePreferences({
        dietaryPreference: dietary,
        jainOnly,
        spicePreference: spice,
        allergens,
        maxBudgetInr: Number(maxBudget),
        deliveryAddress: address,
      });
      syncUserProfileToFirestore(res.user.name, res.user.email, res.preferences).catch(() => {});
      onUserUpdated(res.user);
      setMessage('Food preferences and safety rules saved.');
      const nextRecs = await api.getRecommendations();
      setRecs(nextRecs.restaurants);
      setRecsNote(nextRecs.based_on);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Unable to save preferences.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mx-auto max-w-[1000px] px-6 py-10">
      <div className="border-b border-[#E2DDD0] pb-6">
        <h1 className="font-display text-3xl font-semibold text-[#143D2B]">
          Profile &amp; food preferences
        </h1>
        <p className="mt-1 text-sm text-[#5B6B62]">
          {user.name} · {user.email} · Every cart check and AI recommendation enforces these rules on the server.
        </p>
      </div>

      <form onSubmit={handleSave} className="mt-8 border border-[#E2DDD0] bg-[#FFFDF8] p-7">
        <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
          <div>
            <label className="block text-xs font-medium text-[#1A2B22]">Dietary preference</label>
            <select
              value={dietary}
              onChange={(e) => setDietary(e.target.value as DietaryType)}
              className="mt-1.5 w-full border border-[#E2DDD0] bg-[#F8F5EE] px-3 py-2.5 text-sm text-[#1A2B22] focus:border-[#143D2B] focus:outline-none"
            >
              <option value="none">No restriction</option>
              <option value="veg">Vegetarian (strictly blocks meat &amp; eggs)</option>
              <option value="vegan">Vegan (strictly blocks dairy, eggs &amp; meat)</option>
              <option value="eggetarian">Eggetarian</option>
              <option value="non-veg">Non-Vegetarian</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-[#1A2B22]">Preferred spice level</label>
            <select
              value={spice}
              onChange={(e) => setSpice(e.target.value as SpiceLevel)}
              className="mt-1.5 w-full border border-[#E2DDD0] bg-[#F8F5EE] px-3 py-2.5 text-sm text-[#1A2B22] focus:border-[#143D2B] focus:outline-none"
            >
              <option value="mild">Mild</option>
              <option value="medium">Medium</option>
              <option value="spicy">Spicy</option>
              <option value="extra-spicy">Extra spicy</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-[#1A2B22]">Default max budget per dish (₹)</label>
            <input
              type="number"
              min={50}
              max={10000}
              step={25}
              value={maxBudget}
              onChange={(e) => setMaxBudget(Number(e.target.value))}
              className="mt-1.5 w-full border border-[#E2DDD0] bg-[#F8F5EE] px-3 py-2.5 font-mono text-sm tabular-nums text-[#1A2B22] focus:border-[#143D2B] focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[#1A2B22]">Default delivery address</label>
            <input
              type="text"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              className="mt-1.5 w-full border border-[#E2DDD0] bg-[#F8F5EE] px-3 py-2.5 text-sm text-[#1A2B22] focus:border-[#143D2B] focus:outline-none"
            />
          </div>
        </div>

        <label className="mt-6 flex items-center gap-2.5 text-sm text-[#1A2B22]">
          <input
            type="checkbox"
            checked={jainOnly}
            onChange={(e) => setJainOnly(e.target.checked)}
            className="h-4 w-4 accent-[#143D2B]"
          />
          Require Jain-friendly dishes only (blocks non-Jain items on cart add)
        </label>

        <div className="mt-6">
          <span className="block text-xs font-medium text-[#1A2B22]">
            Strict allergen blocklist
          </span>
          <div className="mt-2 flex flex-wrap gap-2">
            {ALLERGENS.map((a) => {
              const active = allergens.includes(a);
              return (
                <button
                  key={a}
                  type="button"
                  onClick={() => toggleAllergen(a)}
                  className={`border px-3 py-1.5 text-xs capitalize transition-colors ${
                    active
                      ? 'border-[#143D2B] bg-[#143D2B] text-[#F8F5EE]'
                      : 'border-[#E2DDD0] bg-[#F8F5EE] text-[#5B6B62] hover:border-[#143D2B]'
                  }`}
                >
                  {a}
                </button>
              );
            })}
          </div>
        </div>

        <div className="mt-7 flex items-center justify-between border-t border-[#E2DDD0] pt-5">
          <span className="text-xs text-[#143D2B]">{message ?? ''}</span>
          <button
            type="submit"
            disabled={saving}
            className="bg-[#143D2B] px-5 py-2.5 text-xs font-medium text-[#F8F5EE] transition-colors hover:bg-[#0F2F21] disabled:opacity-60"
          >
            {saving ? 'Saving…' : 'Save preferences'}
          </button>
        </div>
      </form>

      {recs.length > 0 && (
        <section className="mt-12">
          <h2 className="font-display text-2xl font-semibold text-[#143D2B]">
            Recommended for you
          </h2>
          <p className="mt-1 text-xs text-[#5B6B62]">Based on {recsNote}</p>
          <div className="mt-5 grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {recs.map((r) => (
              <button
                key={r.id}
                onClick={() => onSelectRestaurant(r)}
                className="border border-[#E2DDD0] bg-[#FFFDF8] p-4 text-left transition-colors hover:border-[#143D2B]"
              >
                <p className="font-display text-base font-semibold text-[#143D2B]">{r.name}</p>
                <p className="mt-1 text-xs text-[#5B6B62]">
                  {r.cuisines.join(', ')} · {r.area}
                </p>
                <p className="mt-2 font-mono text-xs tabular-nums text-[#1A2B22]">
                  {r.rating.toFixed(1)} rating · {r.eta_mins} min · ₹{r.delivery_fee_inr} fee
                </p>
              </button>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
