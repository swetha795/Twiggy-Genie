import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { syncOrderStatusToFirestore } from '../lib/firebase';
import type { OrderRecord, RestaurantItem } from '../lib/types';

const VALID_TRANSITIONS: Record<OrderRecord['status'], OrderRecord['status'][]> = {
  PLACED: ['ACCEPTED', 'CANCELLED'],
  ACCEPTED: ['PREPARING', 'CANCELLED'],
  PREPARING: ['OUT_FOR_DELIVERY', 'CANCELLED'],
  OUT_FOR_DELIVERY: ['DELIVERED', 'CANCELLED'],
  DELIVERED: [],
  CANCELLED: [],
};

export function AdminDashboardView() {
  const [data, setData] = useState<Awaited<ReturnType<typeof api.getAdminOverview>> | null>(null);
  const [fatalError, setFatalError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [tab, setTab] = useState<'orders' | 'kitchens' | 'audit'>('orders');

  const load = async () => {
    try {
      const res = await api.getAdminOverview();
      setData(res);
      setFatalError(null);
    } catch (err) {
      setFatalError(err instanceof Error ? err.message : 'Admin access required.');
    }
  };

  useEffect(() => {
    load();
  }, []);

  const toggleOpen = async (rest: RestaurantItem) => {
    setActionError(null);
    setBusyId(rest.id);
    try {
      await api.toggleRestaurantStatus(rest.id, !rest.is_open);
      await load();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not update kitchen status.');
    } finally {
      setBusyId(null);
    }
  };

  const advanceOrder = async (order: OrderRecord, status: OrderRecord['status']) => {
    if (status === order.status) return;
    setActionError(null);
    setBusyId(order.id);
    try {
      await api.updateOrderStatusAdmin(order.id, status);
      const rawOwnerUid = order.user_id.startsWith('fb_') ? order.user_id.slice(3) : undefined;
      if (rawOwnerUid) {
        syncOrderStatusToFirestore(order.id, status, rawOwnerUid).catch(() => {});
      }
      await load();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not update order.');
    } finally {
      setBusyId(null);
    }
  };

  if (fatalError) {
    return (
      <div className="mx-auto max-w-[1100px] px-6 py-12">
        <div className="border border-[#D95D24]/40 bg-[#D95D24]/8 p-5 text-sm text-[#9E3D12]">
          {fatalError}
        </div>
      </div>
    );
  }

  if (!data) {
    return <div className="mx-auto max-w-[1100px] px-6 py-12 text-sm text-[#5B6B62]">Loading operations overview…</div>;
  }

  return (
    <div className="mx-auto max-w-[1200px] px-6 py-10">
      <div className="border-b border-[#E2DDD0] pb-6">
        <h1 className="font-display text-3xl font-semibold text-[#143D2B]">Admin overview</h1>
        <p className="mt-1 text-sm text-[#5B6B62]">
          Manage kitchen availability, order lifecycle stages, and backend guardrail events.
        </p>
      </div>

      <div className="mt-8 grid grid-cols-2 gap-4 lg:grid-cols-4">
        {[
          { label: 'Kitchens open', value: `${data.stats.open_restaurants} / ${data.stats.restaurants}` },
          { label: 'Indexed dishes', value: String(data.stats.dishes) },
          { label: 'Orders placed', value: String(data.stats.orders) },
          { label: 'Guardrail blocks', value: String(data.stats.guardrail_blocks) },
        ].map((metric) => (
          <div key={metric.label} className="border border-[#E2DDD0] bg-[#FFFDF8] p-5">
            <p className="text-xs text-[#5B6B62]">{metric.label}</p>
            <p className="mt-1.5 font-display text-2xl font-semibold tabular-nums text-[#143D2B]">
              {metric.value}
            </p>
          </div>
        ))}
      </div>

      {actionError && (
        <div className="mt-6 flex items-center justify-between border border-[#D95D24]/40 bg-[#D95D24]/8 px-4 py-3 text-xs text-[#9E3D12]">
          <span>{actionError}</span>
          <button onClick={() => setActionError(null)} className="font-semibold underline">
            Dismiss
          </button>
        </div>
      )}

      <div className="mt-8 flex gap-1 bg-[#EFECE3] p-1 w-fit">
        {(['orders', 'kitchens', 'audit'] as const).map((t) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={`px-4 py-1.5 text-xs font-medium capitalize transition-colors ${
              tab === t ? 'bg-[#FFFDF8] text-[#143D2B]' : 'text-[#5B6B62] hover:text-[#1A2B22]'
            }`}
          >
            {t === 'audit' ? 'Guardrail log' : t}
          </button>
        ))}
      </div>

      {tab === 'orders' && (
        <div className="mt-5 overflow-x-auto border border-[#E2DDD0] bg-[#FFFDF8]">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#E2DDD0] bg-[#F8F5EE] text-[#5B6B62]">
              <tr>
                <th className="px-4 py-3 font-medium">Order ID</th>
                <th className="px-4 py-3 font-medium">Restaurant</th>
                <th className="px-4 py-3 font-medium">Total</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 font-medium">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2DDD0]">
              {data.orders.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-[#5B6B62]">
                    No orders yet.
                  </td>
                </tr>
              ) : (
                data.orders.map((o) => (
                  <tr key={o.id}>
                    <td className="px-4 py-3 font-mono">{o.id}</td>
                    <td className="px-4 py-3">{o.restaurant_name}</td>
                    <td className="px-4 py-3 font-mono tabular-nums">₹{o.total_inr}</td>
                    <td className="px-4 py-3">{o.status.replaceAll('_', ' ')}</td>
                    <td className="px-4 py-3">
                      <select
                        value={o.status}
                        disabled={busyId === o.id || VALID_TRANSITIONS[o.status].length === 0}
                        onChange={(e) => advanceOrder(o, e.target.value as OrderRecord['status'])}
                        className="border border-[#E2DDD0] bg-[#F8F5EE] px-2 py-1 text-xs disabled:opacity-50"
                      >
                        <option value={o.status}>{o.status}</option>
                        {VALID_TRANSITIONS[o.status].map((nextStatus) => (
                          <option key={nextStatus} value={nextStatus}>
                            {nextStatus}
                          </option>
                        ))}
                      </select>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'kitchens' && (
        <div className="mt-5 overflow-x-auto border border-[#E2DDD0] bg-[#FFFDF8]">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#E2DDD0] bg-[#F8F5EE] text-[#5B6B62]">
              <tr>
                <th className="px-4 py-3 font-medium">Kitchen</th>
                <th className="px-4 py-3 font-medium">Area</th>
                <th className="px-4 py-3 font-medium">Rating</th>
                <th className="px-4 py-3 font-medium">State</th>
                <th className="px-4 py-3 font-medium">Toggle</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2DDD0]">
              {data.restaurants.map((r) => (
                <tr key={r.id}>
                  <td className="px-4 py-3 font-medium text-[#143D2B]">{r.name}</td>
                  <td className="px-4 py-3">{r.area}</td>
                  <td className="px-4 py-3 font-mono tabular-nums">{r.rating.toFixed(1)}</td>
                  <td className="px-4 py-3">{r.is_open ? 'Open' : 'Closed'}</td>
                  <td className="px-4 py-3">
                    <button
                      onClick={() => toggleOpen(r)}
                      disabled={busyId === r.id}
                      className="border border-[#E2DDD0] px-2.5 py-1 text-xs hover:border-[#143D2B] disabled:opacity-50"
                    >
                      {busyId === r.id ? 'Updating…' : r.is_open ? 'Close kitchen' : 'Reopen'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'audit' && (
        <div className="mt-5 overflow-x-auto border border-[#E2DDD0] bg-[#FFFDF8]">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#E2DDD0] bg-[#F8F5EE] text-[#5B6B62]">
              <tr>
                <th className="px-4 py-3 font-medium">Tool</th>
                <th className="px-4 py-3 font-medium">Outcome</th>
                <th className="px-4 py-3 font-medium">Detail</th>
                <th className="px-4 py-3 font-medium">Latency</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2DDD0]">
              {data.audit_logs.map((log) => (
                <tr key={log.id}>
                  <td className="px-4 py-3 font-mono">{log.tool_name}</td>
                  <td className="px-4 py-3 font-medium text-[#143D2B]">
                    {log.blocked_by_guardrail ? 'Blocked' : 'Allowed'}
                  </td>
                  <td className="px-4 py-3 text-[#5B6B62]">{log.guardrail_reason ?? 'Passed checks'}</td>
                  <td className="px-4 py-3 font-mono tabular-nums">{log.latency_ms}ms</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
