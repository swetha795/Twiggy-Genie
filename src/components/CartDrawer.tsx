import { useEffect, useState } from 'react';
import { Minus, Plus, ShieldCheck, ShoppingBag, Trash2, X } from 'lucide-react';
import { api } from '../lib/api';
import { mirrorOrderToFirestore } from '../lib/firebase';
import type { CartSummary, OrderPreview, OrderRecord } from '../lib/types';
import { FoodImage } from './FoodImage';

interface CartDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  cart: CartSummary;
  onCartChange: (cart: CartSummary) => void;
  onOrderPlaced: (order: OrderRecord) => void;
  defaultAddress: string;
}

export function CartDrawer({
  isOpen,
  onClose,
  cart,
  onCartChange,
  onOrderPlaced,
  defaultAddress,
}: CartDrawerProps) {
  const [preview, setPreview] = useState<OrderPreview | null>(null);
  const [extraConfirmed, setExtraConfirmed] = useState(false);
  const [address, setAddress] = useState(defaultAddress);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setAddress(defaultAddress);
  }, [defaultAddress]);

  useEffect(() => {
    if (cart.item_count === 0) {
      setPreview(null);
      setExtraConfirmed(false);
    }
  }, [cart.item_count, cart.restaurant_id]);

  if (!isOpen) return null;

  const updateQty = async (dishId: string, qty: number) => {
    setError(null);
    setPreview(null);
    setExtraConfirmed(false);
    try {
      const res = await api.updateCartQty(dishId, qty);
      onCartChange(res.cart);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update quantity.');
    }
  };

  const handleClear = async () => {
    setError(null);
    setPreview(null);
    setExtraConfirmed(false);
    try {
      const res = await api.clearCart();
      onCartChange(res.cart);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to clear cart.');
    }
  };

  const handlePreview = async () => {
    setError(null);
    setBusy(true);
    setExtraConfirmed(false);
    try {
      const p = await api.previewOrder();
      setPreview(p);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Order preview failed.');
    } finally {
      setBusy(false);
    }
  };

  const handlePlaceOrder = async () => {
    if (!preview) return;
    setError(null);
    setBusy(true);
    try {
      const res = await api.placeOrder(
        preview.confirmation_id,
        preview.requires_extra_confirmation ? extraConfirmed : false,
        address || defaultAddress
      );
      mirrorOrderToFirestore(res.order).catch(() => {});
      setPreview(null);
      setExtraConfirmed(false);
      onCartChange({
        ...cart,
        restaurant_id: null,
        restaurant_name: null,
        items: [],
        item_count: 0,
        subtotal_inr: 0,
        delivery_fee_inr: 0,
        tax_inr: 0,
        total_inr: 0,
        eta_mins: null,
        distance_km: null,
      });
      onOrderPlaced(res.order);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not place order.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-[#1A2B22]/40 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-label="Your shopping cart"
    >
      <div className="flex h-full w-full max-w-md flex-col border-l border-[#E2DDD0] bg-[#FFFDF8]">
        <div className="flex items-center justify-between border-b border-[#E2DDD0] px-6 py-4">
          <div>
            <h2 className="font-display text-xl font-semibold text-[#143D2B]">Your cart</h2>
            {cart.restaurant_name && (
              <p className="text-xs text-[#5B6B62]">
                {cart.restaurant_name} · ETA {cart.eta_mins} min · {cart.distance_km} km
              </p>
            )}
          </div>
          <button
            onClick={onClose}
            className="p-2 text-[#5B6B62] transition-colors hover:text-[#1A2B22]"
            aria-label="Close cart"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-5">
          {error && (
            <div className="mb-4 border border-[#D95D24]/40 bg-[#D95D24]/8 px-3.5 py-2.5 text-xs text-[#9E3D12]">
              {error}
            </div>
          )}

          {cart.items.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center py-16 text-center">
              <ShoppingBag className="h-10 w-10 text-[#5B6B62]/40" strokeWidth={1.3} />
              <p className="mt-3 font-display text-lg text-[#1A2B22]">Your bag is empty</p>
              <p className="mt-1 max-w-xs text-sm text-[#5B6B62]">
                Explore menus or ask Twiggy Genie to find dishes matched to your taste, budget, and allergies.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-[#E2DDD0]">
              {cart.items.map((item) => (
                <div key={item.dish_id} className="flex items-start gap-3.5 py-4">
                  <FoodImage
                    src={item.image_url}
                    alt={item.dish_name}
                    className="h-16 w-16 shrink-0 bg-[#EFECE3]"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-[#1A2B22]">{item.dish_name}</p>
                    <p className="mt-0.5 text-xs text-[#5B6B62]">
                      {item.dietary_type}
                      {item.is_jain_friendly ? ' · Jain' : ''}
                      {' · '}
                      {item.spice_level}
                    </p>
                    <div className="mt-2.5 flex items-center justify-between">
                      <span className="font-mono text-sm font-medium tabular-nums text-[#1A2B22]">
                        ₹{item.unit_price_inr * item.quantity}
                      </span>
                      <div className="flex items-center border border-[#E2DDD0] bg-[#F8F5EE]">
                        <button
                          onClick={() => updateQty(item.dish_id, item.quantity - 1)}
                          disabled={busy}
                          className="p-1.5 text-[#1A2B22] transition-colors hover:bg-[#EFECE3] disabled:opacity-50"
                          aria-label={`Decrease quantity of ${item.dish_name}`}
                        >
                          <Minus className="h-3.5 w-3.5" />
                        </button>
                        <span className="min-w-[2rem] text-center font-mono text-xs tabular-nums">
                          {item.quantity}
                        </span>
                        <button
                          onClick={() => updateQty(item.dish_id, item.quantity + 1)}
                          disabled={busy}
                          className="p-1.5 text-[#1A2B22] transition-colors hover:bg-[#EFECE3] disabled:opacity-50"
                          aria-label={`Increase quantity of ${item.dish_name}`}
                        >
                          <Plus className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}

          {preview && (
            <div className="mt-5 border border-[#143D2B]/30 bg-[#F8F5EE] p-4">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#143D2B]">
                <ShieldCheck className="h-4 w-4" />
                Order preview ready for confirmation
              </div>
              <p className="mt-1.5 font-mono text-[11px] text-[#5B6B62]">
                ID: {preview.confirmation_id.slice(0, 18)}… · Expires in 10m
              </p>

              <div className="mt-3">
                <label className="block text-xs font-medium text-[#1A2B22]">Delivery address</label>
                <input
                  type="text"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder={defaultAddress}
                  className="mt-1 w-full border border-[#E2DDD0] bg-[#FFFDF8] px-3 py-2 text-xs text-[#1A2B22] focus:border-[#143D2B] focus:outline-none"
                />
              </div>

              {preview.requires_extra_confirmation && (
                <label className="mt-3 flex items-start gap-2.5 border border-[#D95D24]/40 bg-[#D95D24]/10 p-3 text-xs text-[#7D2E0C]">
                  <input
                    type="checkbox"
                    checked={extraConfirmed}
                    onChange={(e) => setExtraConfirmed(e.target.checked)}
                    className="mt-0.5 h-4 w-4 shrink-0 accent-[#D95D24]"
                  />
                  <span>
                    High-value order protection: total exceeds ₹2,000. I explicitly confirm placing this ₹
                    {preview.summary.total_inr} order.
                  </span>
                </label>
              )}
            </div>
          )}
        </div>

        {cart.items.length > 0 && (
          <div className="border-t border-[#E2DDD0] bg-[#F8F5EE] px-6 py-5">
            <div className="space-y-1.5 text-xs text-[#5B6B62]">
              <div className="flex justify-between">
                <span>Item subtotal</span>
                <span className="font-mono tabular-nums text-[#1A2B22]">₹{cart.subtotal_inr}</span>
              </div>
              <div className="flex justify-between">
                <span>Delivery fee ({cart.distance_km} km)</span>
                <span className="font-mono tabular-nums text-[#1A2B22]">₹{cart.delivery_fee_inr}</span>
              </div>
              <div className="flex justify-between">
                <span>Taxes (5% GST)</span>
                <span className="font-mono tabular-nums text-[#1A2B22]">₹{cart.tax_inr}</span>
              </div>
              <div className="flex justify-between border-t border-[#E2DDD0] pt-2 text-sm font-semibold text-[#1A2B22]">
                <span>Total</span>
                <span className="font-mono tabular-nums">₹{cart.total_inr}</span>
              </div>
            </div>

            <div className="mt-4 flex gap-2.5">
              <button
                onClick={handleClear}
                disabled={busy}
                className="flex items-center justify-center border border-[#E2DDD0] bg-[#FFFDF8] px-3 py-2.5 text-xs font-medium text-[#5B6B62] transition-colors hover:text-[#9E3D12] disabled:opacity-50"
                aria-label="Clear cart"
              >
                <Trash2 className="h-4 w-4" />
              </button>
              {!preview ? (
                <button
                  onClick={handlePreview}
                  disabled={busy}
                  className="flex-1 bg-[#143D2B] px-4 py-2.5 text-sm font-medium text-[#F8F5EE] transition-colors hover:bg-[#0F2F21] disabled:opacity-60"
                >
                  {busy ? 'Validating…' : 'Preview order'}
                </button>
              ) : (
                <button
                  onClick={handlePlaceOrder}
                  disabled={busy || (preview.requires_extra_confirmation && !extraConfirmed)}
                  className="flex-1 bg-[#D95D24] px-4 py-2.5 text-sm font-medium text-[#FFFDF8] transition-colors hover:bg-[#BE4E1B] disabled:opacity-50"
                >
                  {busy ? 'Placing…' : `Confirm & pay ₹${preview.summary.total_inr}`}
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
