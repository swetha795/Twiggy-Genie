import React, { useState } from 'react';
import { X } from 'lucide-react';
import { api, setAuthToken } from '../lib/api';
import {
  signInWithGoogle,
  syncUserProfileToFirestore,
} from '../lib/firebase';
import type { DietaryType, SpiceLevel, User } from '../lib/types';

const ALLERGEN_OPTIONS = ['peanuts', 'tree-nuts', 'dairy', 'gluten', 'soy', 'shellfish', 'eggs'];

interface AuthModalProps {
  isOpen: boolean;
  onClose: () => void;
  onAuthenticated: (user: User) => void;
  initialMode?: 'login' | 'register';
}

export function AuthModal({ isOpen, onClose, onAuthenticated, initialMode = 'login' }: AuthModalProps) {
  const [mode, setMode] = useState<'login' | 'register'>(initialMode);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [dietaryPreference, setDietaryPreference] = useState<DietaryType>('veg');
  const [jainOnly, setJainOnly] = useState(false);
  const [spicePreference, setSpicePreference] = useState<SpiceLevel>('medium');
  const [allergens, setAllergens] = useState<string[]>([]);
  const [maxBudgetInr, setMaxBudgetInr] = useState(350);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!isOpen) return null;

  const toggleAllergen = (item: string) => {
    setAllergens((prev) => (prev.includes(item) ? prev.filter((a) => a !== item) : [...prev, item]));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      if (mode === 'login') {
        const res = await api.login(email, password);
        setAuthToken(res.token);
        onAuthenticated(res.user);
      } else {
        const res = await api.register({
          name,
          email,
          password,
          dietaryPreference,
          jainOnly,
          allergens,
          spicePreference,
          maxBudgetInr,
        });
        setAuthToken(res.token);
        onAuthenticated(res.user);
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setError(null);
    setLoading(true);
    try {
      const cred = await signInWithGoogle();
      const token = await cred.user.getIdToken();
      setAuthToken(token);
      const synced = await api.syncFirebase();
      syncUserProfileToFirestore(synced.user.name, synced.user.email, synced.user.preferences).catch(() => {});
      onAuthenticated(synced.user);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Google sign-in was cancelled or failed.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#1A2B22]/45 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label={mode === 'login' ? 'Sign in to Twiggy Genie' : 'Create your Twiggy Genie account'}
    >
      <div className="relative max-h-[90vh] w-full max-w-md overflow-y-auto border border-[#E2DDD0] bg-[#FFFDF8] p-7">
        <button
          onClick={onClose}
          className="absolute right-5 top-5 p-1.5 text-[#5B6B62] transition-colors hover:text-[#1A2B22]"
          aria-label="Close sign in dialog"
        >
          <X className="h-5 w-5" />
        </button>

        <h2 className="font-display text-2xl font-semibold tracking-tight text-[#143D2B]">
          {mode === 'login' ? 'Welcome back' : 'Create account'}
        </h2>
        <p className="mt-1.5 text-sm text-[#5B6B62]">
          {mode === 'login'
            ? 'Sign in to save your dietary safeguards, cart, and live orders.'
            : 'Set your dietary preferences once—every order and AI suggestion honors them automatically.'}
        </p>

        <div className="mt-5 flex gap-1 bg-[#EFECE3] p-1">
          <button
            type="button"
            onClick={() => { setMode('login'); setError(null); }}
            className={`flex-1 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
              mode === 'login' ? 'bg-[#FFFDF8] text-[#143D2B]' : 'text-[#5B6B62] hover:text-[#1A2B22]'
            }`}
          >
            Sign in
          </button>
          <button
            type="button"
            onClick={() => { setMode('register'); setError(null); }}
            className={`flex-1 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
              mode === 'register' ? 'bg-[#FFFDF8] text-[#143D2B]' : 'text-[#5B6B62] hover:text-[#1A2B22]'
            }`}
          >
            Create account
          </button>
        </div>

        {error && (
          <div className="mt-4 border border-[#D95D24]/40 bg-[#D95D24]/8 px-3.5 py-2.5 text-xs text-[#9E3D12]">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-5 space-y-3.5">
          {mode === 'register' && (
            <div>
              <label className="block text-xs font-medium text-[#1A2B22]">Full name</label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Aarav Mehta"
                className="mt-1 w-full border border-[#E2DDD0] bg-[#F8F5EE] px-3 py-2.5 text-sm text-[#1A2B22] focus:border-[#143D2B] focus:outline-none"
              />
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-[#1A2B22]">Email</label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              className="mt-1 w-full border border-[#E2DDD0] bg-[#F8F5EE] px-3 py-2.5 text-sm text-[#1A2B22] focus:border-[#143D2B] focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[#1A2B22]">Password</label>
            <input
              type="password"
              required
              minLength={6}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Minimum 6 characters"
              className="mt-1 w-full border border-[#E2DDD0] bg-[#F8F5EE] px-3 py-2.5 text-sm text-[#1A2B22] focus:border-[#143D2B] focus:outline-none"
            />
          </div>

          {mode === 'register' && (
            <div className="space-y-3 border-t border-[#E2DDD0] pt-3.5">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#1A2B22]">Dietary rule</label>
                  <select
                    value={dietaryPreference}
                    onChange={(e) => setDietaryPreference(e.target.value as DietaryType)}
                    className="mt-1 w-full border border-[#E2DDD0] bg-[#F8F5EE] px-2.5 py-2 text-xs text-[#1A2B22] focus:border-[#143D2B] focus:outline-none"
                  >
                    <option value="none">No restriction</option>
                    <option value="veg">Vegetarian</option>
                    <option value="vegan">Vegan</option>
                    <option value="eggetarian">Eggetarian</option>
                    <option value="non-veg">Non-Vegetarian</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#1A2B22]">Spice level</label>
                  <select
                    value={spicePreference}
                    onChange={(e) => setSpicePreference(e.target.value as SpiceLevel)}
                    className="mt-1 w-full border border-[#E2DDD0] bg-[#F8F5EE] px-2.5 py-2 text-xs text-[#1A2B22] focus:border-[#143D2B] focus:outline-none"
                  >
                    <option value="mild">Mild</option>
                    <option value="medium">Medium</option>
                    <option value="spicy">Spicy</option>
                    <option value="extra-spicy">Extra spicy</option>
                  </select>
                </div>
              </div>

              <div className="flex items-center justify-between">
                <label className="flex items-center gap-2 text-xs text-[#1A2B22]">
                  <input
                    type="checkbox"
                    checked={jainOnly}
                    onChange={(e) => setJainOnly(e.target.checked)}
                    className="h-4 w-4 accent-[#143D2B]"
                  />
                  Jain-friendly dishes only
                </label>
                <label className="flex items-center gap-1.5 text-xs text-[#5B6B62]">
                  Max ₹
                  <input
                    type="number"
                    min={100}
                    max={5000}
                    step={50}
                    value={maxBudgetInr}
                    onChange={(e) => setMaxBudgetInr(Number(e.target.value))}
                    className="w-20 border border-[#E2DDD0] bg-[#F8F5EE] px-2 py-1 text-right font-mono text-xs tabular-nums text-[#1A2B22]"
                  />
                </label>
              </div>

              <div>
                <span className="block text-xs font-medium text-[#1A2B22]">Allergens to block</span>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {ALLERGEN_OPTIONS.map((item) => {
                    const active = allergens.includes(item);
                    return (
                      <button
                        key={item}
                        type="button"
                        onClick={() => toggleAllergen(item)}
                        className={`border px-2.5 py-1 text-xs capitalize transition-colors ${
                          active
                            ? 'border-[#143D2B] bg-[#143D2B] text-[#F8F5EE]'
                            : 'border-[#E2DDD0] bg-[#F8F5EE] text-[#5B6B62] hover:border-[#143D2B]'
                        }`}
                      >
                        {item}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="mt-2 w-full bg-[#143D2B] px-4 py-2.5 text-sm font-medium text-[#F8F5EE] transition-colors hover:bg-[#0F2F21] disabled:opacity-60"
          >
            {loading ? 'Please wait…' : mode === 'login' ? 'Sign in' : 'Create account'}
          </button>
        </form>

        <div className="my-4 flex items-center gap-3 text-xs text-[#5B6B62]">
          <div className="h-px flex-1 bg-[#E2DDD0]" />
          <span>or</span>
          <div className="h-px flex-1 bg-[#E2DDD0]" />
        </div>

        <button
          type="button"
          onClick={handleGoogleSignIn}
          disabled={loading}
          className="w-full border border-[#E2DDD0] bg-[#FFFDF8] px-4 py-2.5 text-sm font-medium text-[#1A2B22] transition-colors hover:bg-[#EFECE3] disabled:opacity-60"
        >
          Continue with Google
        </button>
      </div>
    </div>
  );
}
