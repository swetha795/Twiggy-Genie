import React, { useEffect, useRef, useState } from 'react';
import { ArrowUp, ChevronDown, ChevronRight, RotateCcw, ShieldAlert, ShoppingBag, Wrench } from 'lucide-react';
import { api } from '../lib/api';
import { mirrorOrderToFirestore } from '../lib/firebase';
import type { CartSummary, ChatMessage, OrderPreview, OrderRecord, ToolTrace, User } from '../lib/types';

interface GenieChatViewProps {
  user: User | null;
  cart: CartSummary;
  onCartChange: (cart: CartSummary) => void;
  onOrderPlaced: (order: OrderRecord) => void;
  onRequireAuth: () => void;
  initialPrompt?: string;
}

const STARTER_PROMPTS = [
  'I want spicy vegetarian food under ₹300, no peanuts, delivered within 30 minutes.',
  'Find me mild Jain-friendly South Indian dishes under ₹220.',
  'Show vegan Thai or Chinese bowls under ₹280 without tree-nuts.',
  'Suggest a paneer biryani under ₹300 and add one to my cart.',
];

export function GenieChatView({
  user,
  cart,
  onCartChange,
  onOrderPlaced,
  onRequireAuth,
  initialPrompt,
}: GenieChatViewProps) {
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'welcome',
      role: 'assistant',
      text: 'Tell me what you feel like eating—include budget, spice level, delivery time, or any allergies. I search live menus across 120 kitchens, verify every dish against your profile safeguards, and always ask before placing an order.',
    },
  ]);
  const [input, setInput] = useState(initialPrompt ?? '');
  const [sending, setSending] = useState(false);
  const [expandedTrace, setExpandedTrace] = useState<Record<string, boolean>>({});
  const [activePreview, setActivePreview] = useState<OrderPreview | null>(null);
  const [extraConfirmed, setExtraConfirmed] = useState(false);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [confirmError, setConfirmError] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (initialPrompt) setInput(initialPrompt);
  }, [initialPrompt]);

  useEffect(() => {
    if (cart.item_count === 0) {
      setActivePreview(null);
      setExtraConfirmed(false);
    }
  }, [cart.item_count]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, sending]);

  const sendMessage = async (textOverride?: string) => {
    const prompt = (textOverride ?? input).trim();
    if (!prompt || sending) return;
    if (!user) {
      onRequireAuth();
      return;
    }

    const userMsg: ChatMessage = {
      id: `u_${Date.now()}`,
      role: 'user',
      text: prompt,
    };
    const assistantId = `a_${Date.now()}`;
    const historySnapshot = [...messages, userMsg].filter((m) => m.id !== 'welcome');

    setMessages((prev) => [
      ...prev,
      userMsg,
      { id: assistantId, role: 'assistant', text: '', traces: [] },
    ]);
    setInput('');
    setSending(true);
    setConfirmError(null);

    const collectedTraces: ToolTrace[] = [];

    try {
      await api.streamGenieChat(prompt, historySnapshot.slice(0, -1), {
        onToolTrace: (trace) => {
          collectedTraces.push(trace);
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantId ? { ...m, traces: [...collectedTraces] } : m
            )
          );
        },
        onTextDelta: (delta) => {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantId ? { ...m, text: (m.text || '') + delta } : m
            )
          );
        },
        onCartUpdate: (nextCart) => {
          onCartChange(nextCart);
        },
        onPreview: (preview) => {
          setActivePreview(preview);
          setExtraConfirmed(false);
          setMessages((prev) =>
            prev.map((m) => (m.id === assistantId ? { ...m, preview } : m))
          );
        },
        onDone: (payload) => {
          onCartChange(payload.cart);
          if (payload.preview) {
            setActivePreview(payload.preview);
            setExtraConfirmed(false);
          }
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantId
                ? {
                    ...m,
                    text: payload.reply || m.text,
                    traces: payload.toolTraces,
                    preview: payload.preview,
                  }
                : m
            )
          );
          setSending(false);
        },
        onError: (msg) => {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantId
                ? {
                    ...m,
                    text: msg,
                  }
                : m
            )
          );
          setSending(false);
        },
      });
    } catch (err) {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === assistantId
            ? {
                ...m,
                text: err instanceof Error ? err.message : 'Unable to reach AI Genie right now.',
              }
            : m
        )
      );
      setSending(false);
    }
  };

  const handleConfirmPreview = async () => {
    if (!activePreview) return;
    setConfirmBusy(true);
    setConfirmError(null);
    try {
      const res = await api.placeOrder(
        activePreview.confirmation_id,
        activePreview.requires_extra_confirmation ? extraConfirmed : false
      );
      mirrorOrderToFirestore(res.order).catch(() => {});
      setActivePreview(null);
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
    } catch (err) {
      setConfirmError(err instanceof Error ? err.message : 'Unable to place order.');
    } finally {
      setConfirmBusy(false);
    }
  };

  return (
    <div className="mx-auto grid max-w-[1200px] grid-cols-1 gap-8 px-6 py-8 lg:grid-cols-[1fr_340px]">
      {/* Main Conversational Column */}
      <div className="flex min-h-[460px] flex-col border border-[#E2DDD0] bg-[#FFFDF8] lg:min-h-[640px]">
        <div className="flex items-center justify-between border-b border-[#E2DDD0] px-6 py-4">
          <div>
            <h1 className="font-display text-2xl font-semibold text-[#143D2B]">Twiggy Genie</h1>
            <p className="mt-0.5 text-xs text-[#5B6B62]">
              {user
                ? `Active safeguards: ${user.preferences.dietaryPreference === 'none' ? 'open diet' : user.preferences.dietaryPreference}${user.preferences.jainOnly ? ' · Jain only' : ''}${user.preferences.allergens.length ? ` · No ${user.preferences.allergens.join(', ')}` : ''} · Max ₹${user.preferences.maxBudgetInr}`
                : 'Sign in to activate personalized dietary & allergen safeguards'}
            </p>
          </div>
          <button
            onClick={() => {
              setMessages((prev) => prev.slice(0, 1));
              setActivePreview(null);
            }}
            className="flex items-center gap-1.5 border border-[#E2DDD0] px-3 py-1.5 text-xs font-medium text-[#5B6B62] transition-colors hover:text-[#1A2B22]"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            New chat
          </button>
        </div>

        {/* Messages */}
        <div className="flex-1 space-y-6 overflow-y-auto px-6 py-6">
          {messages.map((msg) => {
            const isUser = msg.role === 'user';
            const openTrace = Boolean(expandedTrace[msg.id]);
            return (
              <div key={msg.id} className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}>
                {!isUser && msg.traces && msg.traces.length > 0 && (
                  <div className="mb-2 w-full max-w-2xl">
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedTrace((prev) => ({ ...prev, [msg.id]: !prev[msg.id] }))
                      }
                      className="flex items-center gap-1.5 text-xs font-medium text-[#5B6B62] transition-colors hover:text-[#143D2B]"
                    >
                      {openTrace ? (
                        <ChevronDown className="h-3.5 w-3.5" />
                      ) : (
                        <ChevronRight className="h-3.5 w-3.5" />
                      )}
                      <Wrench className="h-3.5 w-3.5" />
                      <span>
                        {msg.traces.length} tool call{msg.traces.length === 1 ? '' : 's'}
                        {msg.traces.some((t) => t.blocked) ? ' · safeguard triggered' : ''}
                      </span>
                    </button>
                    {openTrace && (
                      <div className="mt-2 space-y-1.5 border border-[#E2DDD0] bg-[#F8F5EE] p-3 font-mono text-[11px]">
                        {msg.traces.map((tr, idx) => (
                          <div key={idx} className="border-b border-[#E2DDD0] pb-1.5 last:border-b-0 last:pb-0">
                            <div className="flex items-center justify-between gap-2 text-[#143D2B]">
                              <span className="font-medium">
                                {tr.blocked ? '[BLOCKED] ' : ''}
                                {tr.tool}
                              </span>
                              <span className="tabular-nums text-[#5B6B62]">{tr.latency_ms}ms</span>
                            </div>
                            <p className="mt-0.5 text-[#5B6B62]">{tr.result_summary}</p>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                <div
                  className={`max-w-2xl whitespace-pre-wrap px-4 py-3 text-sm leading-relaxed ${
                    isUser
                      ? 'bg-[#143D2B] text-[#F8F5EE]'
                      : 'border border-[#E2DDD0] bg-[#F8F5EE] text-[#1A2B22]'
                  }`}
                >
                  {msg.text || (sending ? 'Searching kitchens and checking safeguards…' : '')}
                </div>
              </div>
            );
          })}
          <div ref={bottomRef} />
        </div>

        {/* Starter Prompts */}
        {messages.length <= 2 && (
          <div className="border-t border-[#E2DDD0] bg-[#F8F5EE]/70 px-6 py-3">
            <div className="flex flex-wrap gap-2">
              {STARTER_PROMPTS.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => sendMessage(p)}
                  className="border border-[#E2DDD0] bg-[#FFFDF8] px-3 py-1.5 text-left text-xs text-[#1A2B22] transition-colors hover:border-[#143D2B]"
                >
                  {p}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Composer */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            sendMessage();
          }}
          className="flex items-center gap-3 border-t border-[#E2DDD0] px-6 py-4"
        >
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={
              user
                ? 'Try: "Spicy veg under ₹300, no peanuts, under 30 min" or "Make it two"'
                : 'Sign in to start ordering with Twiggy Genie'
            }
            className="flex-1 border border-[#E2DDD0] bg-[#F8F5EE] px-4 py-2.5 text-sm text-[#1A2B22] placeholder:text-[#5B6B62] focus:border-[#143D2B] focus:outline-none"
          />
          <button
            type="submit"
            disabled={sending || (!input.trim() && Boolean(user))}
            className="flex items-center gap-1.5 bg-[#D95D24] px-5 py-2.5 text-sm font-medium text-[#FFFDF8] transition-colors hover:bg-[#BE4E1B] disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <ArrowUp className="h-4 w-4" />
            Send
          </button>
        </form>
      </div>

      {/* Live Cart & Confirmation Panel */}
      <aside className="flex flex-col gap-5">
        <div className="border border-[#E2DDD0] bg-[#FFFDF8] p-5">
          <div className="flex items-center justify-between border-b border-[#E2DDD0] pb-3">
            <h2 className="font-display text-lg font-semibold text-[#143D2B]">Live cart</h2>
            <span className="font-mono text-xs tabular-nums text-[#5B6B62]">
              {cart.item_count} item{cart.item_count === 1 ? '' : 's'}
            </span>
          </div>

          {cart.items.length === 0 ? (
            <div className="py-10 text-center text-xs text-[#5B6B62]">
              <ShoppingBag className="mx-auto mb-2 h-6 w-6 opacity-40" strokeWidth={1.4} />
              Items added by Twiggy Genie appear here in real time.
            </div>
          ) : (
            <>
              <p className="mt-3 text-xs text-[#5B6B62]">
                {cart.restaurant_name} · ETA {cart.eta_mins} min
              </p>
              <div className="mt-3 divide-y divide-[#E2DDD0]">
                {cart.items.map((it) => (
                  <div key={it.dish_id} className="flex items-center justify-between py-2.5 text-xs">
                    <div className="min-w-0 pr-2">
                      <p className="truncate font-medium text-[#1A2B22]">
                        {it.quantity} × {it.dish_name}
                      </p>
                      <p className="text-[11px] text-[#5B6B62]">
                        {it.dietary_type} · {it.spice_level}
                      </p>
                    </div>
                    <span className="font-mono tabular-nums text-[#1A2B22]">
                      ₹{it.unit_price_inr * it.quantity}
                    </span>
                  </div>
                ))}
              </div>
              <div className="mt-3 flex items-center justify-between border-t border-[#E2DDD0] pt-3 text-sm font-semibold text-[#1A2B22]">
                <span>Total (incl. tax & fee)</span>
                <span className="font-mono tabular-nums">₹{cart.total_inr}</span>
              </div>
              {!activePreview && confirmError && (
                <p className="mt-3 flex items-center gap-1 text-xs text-[#9E3D12]">
                  <ShieldAlert className="h-3.5 w-3.5 shrink-0" /> {confirmError}
                </p>
              )}
              {!activePreview && (
                <button
                  type="button"
                  disabled={previewBusy}
                  onClick={async () => {
                    setConfirmError(null);
                    setPreviewBusy(true);
                    try {
                      const p = await api.previewOrder();
                      setActivePreview(p);
                      setExtraConfirmed(false);
                    } catch (err) {
                      setConfirmError(err instanceof Error ? err.message : 'Preview failed.');
                    } finally {
                      setPreviewBusy(false);
                    }
                  }}
                  className="mt-4 w-full bg-[#143D2B] px-4 py-2.5 text-xs font-medium text-[#F8F5EE] transition-colors hover:bg-[#0F2F21] disabled:opacity-60"
                >
                  {previewBusy ? 'Validating…' : 'Preview order'}
                </button>
              )}
            </>
          )}
        </div>

        {activePreview && (
          <div className="border border-[#D95D24]/50 bg-[#FFFDF8] p-5">
            <h3 className="font-display text-base font-semibold text-[#143D2B]">
              Explicit confirmation
            </h3>
            <p className="mt-1 font-mono text-[11px] text-[#5B6B62]">
              Confirmation ID: {activePreview.confirmation_id.slice(0, 14)}…
            </p>
            <p className="mt-2 text-xs text-[#1A2B22]">
              Total <strong className="font-mono tabular-nums">₹{activePreview.summary.total_inr}</strong> · Delivery in{' '}
              <strong className="font-mono tabular-nums">{activePreview.summary.eta_mins} min</strong>
            </p>

            {activePreview.requires_extra_confirmation && (
              <label className="mt-3 flex items-start gap-2 border border-[#D95D24]/40 bg-[#D95D24]/10 p-2.5 text-xs text-[#7D2E0C]">
                <input
                  type="checkbox"
                  checked={extraConfirmed}
                  onChange={(e) => setExtraConfirmed(e.target.checked)}
                  className="mt-0.5 h-4 w-4 accent-[#D95D24]"
                />
                <span>Extra check: total exceeds ₹2,000. Confirm second time to proceed.</span>
              </label>
            )}

            {confirmError && (
              <p className="mt-2 flex items-center gap-1 text-xs text-[#9E3D12]">
                <ShieldAlert className="h-3.5 w-3.5 shrink-0" /> {confirmError}
              </p>
            )}

            <button
              type="button"
              disabled={confirmBusy || (activePreview.requires_extra_confirmation && !extraConfirmed)}
              onClick={handleConfirmPreview}
              className="mt-4 w-full bg-[#D95D24] px-4 py-2.5 text-xs font-medium text-[#FFFDF8] transition-colors hover:bg-[#BE4E1B] disabled:opacity-50"
            >
              {confirmBusy ? 'Placing order…' : 'Confirm & place order'}
            </button>
          </div>
        )}
      </aside>
    </div>
  );
}
