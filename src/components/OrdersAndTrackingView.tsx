import { useEffect, useState } from 'react';
import { ArrowLeft, CheckCircle2, XCircle } from 'lucide-react';
import { api } from '../lib/api';
import { syncOrderStatusToFirestore } from '../lib/firebase';
import type { OrderRecord, OrderStatus } from '../lib/types';

const LIFECYCLE: Array<{ status: OrderStatus; label: string }> = [
  { status: 'PLACED', label: 'Placed' },
  { status: 'ACCEPTED', label: 'Accepted' },
  { status: 'PREPARING', label: 'Preparing' },
  { status: 'OUT_FOR_DELIVERY', label: 'Out for delivery' },
  { status: 'DELIVERED', label: 'Delivered' },
];

interface OrdersViewProps {
  selectedOrder: OrderRecord | null;
  onSelectOrder: (order: OrderRecord | null) => void;
  onStartOrdering: () => void;
}

export function OrdersAndTrackingView({
  selectedOrder,
  onSelectOrder,
  onStartOrdering,
}: OrdersViewProps) {
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);

  const loadOrders = async () => {
    try {
      const res = await api.listOrders();
      setOrders(res.orders);
      if (selectedOrder) {
        const updated = res.orders.find((o) => o.id === selectedOrder.id);
        if (updated) onSelectOrder(updated);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load orders.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadOrders();
    // Use real-time SSE stream when viewing an active order
    if (selectedOrder && selectedOrder.status !== 'DELIVERED' && selectedOrder.status !== 'CANCELLED') {
      const abort = new AbortController();
      api.subscribeOrderStream(
        selectedOrder.id,
        (updated) => {
          onSelectOrder(updated);
          setOrders((prev) => prev.map((o) => (o.id === updated.id ? updated : o)));
        },
        () => {
          // Graceful fallback to list poll if SSE drops
        },
        abort.signal
      );
      return () => abort.abort();
    }
    const timer = setInterval(loadOrders, 6000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedOrder?.id, selectedOrder?.status]);

  const handleCancel = async (orderId: string) => {
    setCancelling(true);
    setError(null);
    try {
      const res = await api.cancelOrder(orderId, 'Cancelled from order tracking');
      syncOrderStatusToFirestore(orderId, 'CANCELLED').catch(() => {});
      onSelectOrder(res.order);
      setOrders((prev) => prev.map((o) => (o.id === orderId ? res.order : o)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to cancel order.');
    } finally {
      setCancelling(false);
    }
  };

  if (selectedOrder) {
    const activeIdx = LIFECYCLE.findIndex((s) => s.status === selectedOrder.status);
    const isCancelled = selectedOrder.status === 'CANCELLED';

    return (
      <div className="mx-auto max-w-[960px] px-6 py-10">
        <button
          onClick={() => onSelectOrder(null)}
          className="flex items-center gap-1.5 text-xs font-medium text-[#5B6B62] transition-colors hover:text-[#143D2B]"
        >
          <ArrowLeft className="h-4 w-4" />
          All orders
        </button>

        <div className="mt-6 border border-[#E2DDD0] bg-[#FFFDF8] p-8">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#E2DDD0] pb-6">
            <div>
              <p className="font-mono text-xs text-[#5B6B62]">
                Order {selectedOrder.id} · Confirmation {selectedOrder.confirmation_id.slice(0, 12)}…
              </p>
              <h1 className="mt-1.5 font-display text-3xl font-semibold text-[#143D2B]">
                {selectedOrder.restaurant_name}
              </h1>
              <p className="mt-1 text-sm text-[#5B6B62]">
                Delivering to {selectedOrder.delivery_address} · ETA {selectedOrder.eta_mins} min ({selectedOrder.distance_km} km)
              </p>
            </div>
            <div className="text-right">
              <p className="text-xs text-[#5B6B62]">Current status</p>
              <p className="mt-1 flex items-center justify-end gap-1.5 text-sm font-semibold text-[#143D2B]">
                {isCancelled ? (
                  <XCircle className="h-4 w-4 text-[#9E3D12]" />
                ) : (
                  <CheckCircle2 className="h-4 w-4 text-[#D95D24]" />
                )}
                {selectedOrder.status.replaceAll('_', ' ')}
              </p>
            </div>
          </div>

          {/* Lifecycle Progress Bar */}
          {!isCancelled && (
            <div className="py-8">
              <div className="grid grid-cols-5 gap-2">
                {LIFECYCLE.map((step, idx) => {
                  const done = idx <= activeIdx;
                  const current = idx === activeIdx;
                  return (
                    <div key={step.status} className="flex flex-col">
                      <div
                        className={`h-1.5 w-full transition-colors duration-300 ${
                          done ? (current ? 'bg-[#D95D24]' : 'bg-[#143D2B]') : 'bg-[#E2DDD0]'
                        }`}
                      />
                      <span
                        className={`mt-2 text-[10px] leading-tight font-medium sm:text-xs ${
                          done ? 'text-[#143D2B]' : 'text-[#5B6B62]'
                        }`}
                      >
                        {step.label}
                      </span>
                    </div>
                  );
                })}
              </div>
              <p className="mt-4 text-xs text-[#5B6B62]">
                Live updates refresh automatically as your kitchen progresses through each stage.
              </p>
            </div>
          )}

          {error && (
            <div className="mb-4 border border-[#D95D24]/40 bg-[#D95D24]/8 px-3.5 py-2.5 text-xs text-[#9E3D12]">
              {error}
            </div>
          )}

          {/* Items */}
          <div className="border-t border-[#E2DDD0] pt-6">
            <h2 className="font-display text-lg font-semibold text-[#143D2B]">Order summary</h2>
            <div className="mt-3 divide-y divide-[#E2DDD0]">
              {selectedOrder.items.map((item) => (
                <div key={item.dish_id} className="flex items-center justify-between py-3 text-sm">
                  <span>
                    {item.quantity} × {item.dish_name}
                  </span>
                  <span className="font-mono tabular-nums">
                    ₹{item.unit_price_inr * item.quantity}
                  </span>
                </div>
              ))}
            </div>
            <div className="mt-4 space-y-1.5 border-t border-[#E2DDD0] pt-4 text-xs text-[#5B6B62]">
              <div className="flex justify-between">
                <span>Subtotal</span>
                <span className="font-mono tabular-nums text-[#1A2B22]">₹{selectedOrder.subtotal_inr}</span>
              </div>
              <div className="flex justify-between">
                <span>Delivery fee</span>
                <span className="font-mono tabular-nums text-[#1A2B22]">₹{selectedOrder.delivery_fee_inr}</span>
              </div>
              <div className="flex justify-between">
                <span>Tax</span>
                <span className="font-mono tabular-nums text-[#1A2B22]">₹{selectedOrder.tax_inr}</span>
              </div>
              <div className="flex justify-between pt-2 text-base font-semibold text-[#143D2B]">
                <span>Total paid</span>
                <span className="font-mono tabular-nums">₹{selectedOrder.total_inr}</span>
              </div>
            </div>
          </div>

          {/* Timeline */}
          <div className="mt-8 border-t border-[#E2DDD0] pt-6">
            <h3 className="text-xs font-semibold text-[#143D2B]">Status timeline</h3>
            <div className="mt-3 space-y-2.5">
              {selectedOrder.status_history.map((ev, idx) => (
                <div key={idx} className="flex items-baseline justify-between gap-4 text-xs">
                  <span className="text-[#1A2B22]">
                    <strong className="font-medium">{ev.status.replaceAll('_', ' ')}</strong> — {ev.note}
                  </span>
                  <span className="shrink-0 font-mono text-[11px] tabular-nums text-[#5B6B62]">
                    {new Date(ev.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                  </span>
                </div>
              ))}
            </div>
          </div>

          {!isCancelled && selectedOrder.status !== 'DELIVERED' && (
            <div className="mt-8 flex justify-end border-t border-[#E2DDD0] pt-6">
              <button
                onClick={() => handleCancel(selectedOrder.id)}
                disabled={cancelling}
                className="border border-[#9E3D12]/40 px-4 py-2 text-xs font-medium text-[#9E3D12] transition-colors hover:bg-[#9E3D12]/10 disabled:opacity-50"
              >
                {cancelling ? 'Cancelling…' : 'Cancel order'}
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-[1000px] px-6 py-10">
      <div className="flex items-end justify-between border-b border-[#E2DDD0] pb-6">
        <div>
          <h1 className="font-display text-3xl font-semibold text-[#143D2B]">Orders</h1>
          <p className="mt-1 text-sm text-[#5B6B62]">Track live deliveries and review past meals.</p>
        </div>
      </div>

      {error && (
        <div className="mt-6 border border-[#D95D24]/40 bg-[#D95D24]/8 p-4 text-xs text-[#9E3D12]">
          {error}
        </div>
      )}

      {loading ? (
        <p className="mt-10 text-sm text-[#5B6B62]">Loading your orders…</p>
      ) : orders.length === 0 ? (
        <div className="mt-10 border border-[#E2DDD0] bg-[#FFFDF8] py-16 text-center">
          <p className="font-display text-xl text-[#143D2B]">No orders placed yet</p>
          <p className="mt-1.5 text-sm text-[#5B6B62]">
            Ask Twiggy Genie for recommendations or browse our open kitchens.
          </p>
          <button
            onClick={onStartOrdering}
            className="mt-5 bg-[#143D2B] px-5 py-2.5 text-xs font-medium text-[#F8F5EE] hover:bg-[#0F2F21]"
          >
            Explore kitchens
          </button>
        </div>
      ) : (
        <div className="mt-6 divide-y divide-[#E2DDD0] border-t border-[#E2DDD0]">
          {orders.map((o) => (
            <button
              key={o.id}
              onClick={() => onSelectOrder(o)}
              className="flex w-full flex-col justify-between gap-2 py-5 text-left transition-colors hover:bg-[#FFFDF8] sm:flex-row sm:items-center sm:px-3"
            >
              <div>
                <p className="font-display text-lg font-semibold text-[#143D2B]">{o.restaurant_name}</p>
                <p className="mt-0.5 text-xs text-[#5B6B62]">
                  {o.id} · {o.items.map((i) => `${i.quantity}× ${i.dish_name}`).join(', ')}
                </p>
                <p className="mt-1 font-mono text-xs tabular-nums text-[#5B6B62]">
                  {new Date(o.created_at).toLocaleString()}
                </p>
              </div>
              <div className="flex items-center gap-6 sm:text-right">
                <span className="text-xs font-semibold text-[#143D2B]">
                  {o.status.replaceAll('_', ' ')}
                </span>
                <span className="font-mono text-sm font-medium tabular-nums text-[#1A2B22]">
                  ₹{o.total_inr}
                </span>
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
