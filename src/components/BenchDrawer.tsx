import { useEffect } from 'react';
import { RotateCcw, X } from 'lucide-react';
import { CustomerOrder } from '../saltBagging/CustomerOrder';
import {
  FulfillmentLedgerSnapshot,
  FulfillmentSettlementResult,
} from '../saltBagging/FulfillmentManager';
import { MODIFIER_CATALOG, ModifierId } from '../saltBagging/Modifiers';

interface BenchDrawerProps {
  open: boolean;
  onClose: () => void;
  orders: ReadonlyArray<CustomerOrder>;
  activeOrderId: string | null;
  fulfilledOrderIds: ReadonlyArray<string>;
  activeModifierIds: ReadonlyArray<ModifierId>;
  ledger: FulfillmentLedgerSnapshot;
  lastSettlement: FulfillmentSettlementResult | null;
  sessionBlockedReason: string | null;
  onSelectOrder: (order: CustomerOrder) => void;
  onToggleModifier: (id: ModifierId) => void;
  onRestockLedger: () => void;
}

export function BenchDrawer({
  open,
  onClose,
  orders,
  activeOrderId,
  fulfilledOrderIds,
  activeModifierIds,
  ledger,
  lastSettlement,
  sessionBlockedReason,
  onSelectOrder,
  onToggleModifier,
  onRestockLedger,
}: BenchDrawerProps) {
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  if (!open) {
    return null;
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/65 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="bench-drawer-title"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="bakery-worktop w-full sm:max-w-lg max-h-[86vh] overflow-y-auto rounded-t-2xl sm:rounded-2xl border-2 border-[#5c3d24] shadow-[0_-12px_36px_rgba(0,0,0,0.72)] p-4 sm:p-5 space-y-4">
        {/* Drawer drag handle (mobile affordance) + Header */}
        <div className="flex flex-col items-center sm:hidden -mt-1 mb-1">
          <span
            aria-hidden="true"
            className="w-10 h-1 rounded-full bg-[#8f6e3d]/70"
          />
        </div>

        <div className="flex items-center justify-between gap-3 border-b border-[#4c3420] pb-2.5">
          <div>
            <h2
              id="bench-drawer-title"
              className="font-serif-baked text-lg font-bold text-[#f7ebd4]"
            >
              Bench Ledger & Orders
            </h2>
            <p className="text-xs text-[#cbb79b]">
              Switch orders, toggle modifiers, or check pantry stock.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close bench drawer"
            className="min-w-[48px] min-h-[48px] inline-flex items-center justify-center rounded-lg baked-plaque text-[#e6d6bc] hover:text-white cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Customer Orders */}
        <section className="space-y-2">
          <h3 className="text-xs font-mono uppercase tracking-wider text-[#dfbd82]">
            Customer Orders
          </h3>
          <div className="grid grid-cols-1 gap-2">
            {orders.map((order) => {
              const isSelected = activeOrderId === order.id;
              const isFulfilled = fulfilledOrderIds.includes(order.id);
              return (
                <button
                  key={order.id}
                  type="button"
                  disabled={isFulfilled}
                  onClick={() => {
                    onSelectOrder(order);
                    onClose();
                  }}
                  className={`min-h-[48px] w-full px-3.5 py-2 rounded-lg text-left flex items-center justify-between gap-3 transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                    isSelected
                      ? 'baked-plaque-active text-[#fbf0db]'
                      : 'baked-plaque text-[#d6c2a5] hover:text-white'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="font-serif-baked font-semibold text-sm truncate">
                      {order.customerName}
                    </div>
                    <div className="text-xs text-[#cbb79b] truncate">
                      {order.goodName} · {order.targetWeight}g (±{order.tolerancePercent}%)
                    </div>
                  </div>
                  <span className="font-mono text-xs font-bold tabular-nums text-[#dfbd82] shrink-0">
                    {isFulfilled ? 'Done' : `$${order.fixedSalePrice}`}
                  </span>
                </button>
              );
            })}
          </div>
        </section>

        {/* Modifiers */}
        <section className="space-y-2">
          <h3 className="text-xs font-mono uppercase tracking-wider text-[#dfbd82]">
            Active Modifiers
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {Object.values(MODIFIER_CATALOG).map((mod) => {
              const isActive = activeModifierIds.includes(mod.id);
              return (
                <button
                  key={mod.id}
                  type="button"
                  aria-pressed={isActive}
                  onClick={() => onToggleModifier(mod.id)}
                  className={`min-h-[52px] px-3.5 py-2 rounded-lg text-left transition-colors cursor-pointer ${
                    isActive
                      ? 'baked-plaque-active text-[#fae6c3]'
                      : 'baked-plaque text-[#cbb79b] hover:text-[#f6ead5]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-serif-baked font-semibold text-sm">
                      {mod.name}
                    </span>
                    <span className="font-mono text-xs font-bold">
                      {isActive ? 'ON' : 'OFF'}
                    </span>
                  </div>
                  <p className="mt-0.5 text-[11px] text-[#cbb79b] leading-snug">
                    {mod.description}
                  </p>
                </button>
              );
            })}
          </div>
        </section>

        {/* Fulfillment Ledger */}
        <section className="baked-plaque rounded-lg p-3.5 space-y-2 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="font-serif-baked text-sm font-semibold text-[#f6ead5]">
              Fulfillment Ledger
            </span>
            <span className="font-mono tabular-nums text-[#dfbd82]">
              ${ledger.revenue} · {ledger.processedOrderIds.length} settled · Trust deferred
            </span>
          </div>

          <div className="grid grid-cols-1 gap-1 font-mono tabular-nums text-[#cbb79b]">
            {Object.entries(ledger.inventoryByGoodId).map(([goodId, qty]) => (
              <div key={goodId} className="flex justify-between">
                <span>{goodId}</span>
                <span>{qty}u</span>
              </div>
            ))}
          </div>

          {sessionBlockedReason && (
            <div className="text-[#ebb15d]">Blocked: {sessionBlockedReason}</div>
          )}

          {lastSettlement && lastSettlement.ok && (
            <div className="pt-2 border-t border-[#4b453e] font-mono tabular-nums text-[#e6d6bc]">
              Last: {lastSettlement.receipt.orderId} · {lastSettlement.receipt.finalWeight}g (
              {lastSettlement.receipt.bagStatus}) · -{lastSettlement.receipt.ingredientConsumed}u · +$
              {lastSettlement.receipt.revenueEarned}
            </div>
          )}

          <button
            type="button"
            onClick={() => {
              onRestockLedger();
              onClose();
            }}
            className="min-h-[48px] w-full mt-1 inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg baked-plaque text-sm font-serif-baked font-semibold text-[#f2dec0] hover:text-white cursor-pointer"
          >
            <RotateCcw className="w-4 h-4" />
            <span>Restock Pantry & Reset Orders</span>
          </button>
        </section>

        {/* Quick Controls Reference */}
        <section className="text-[11px] text-[#cbb79b] leading-relaxed px-1">
          <strong className="text-[#f3e4cd]">Controls:</strong> Drag a salt piece up into the baggie, or tap once to weigh and tap again (or press Bag) to add. Submit manually when your weight is ready.
        </section>
      </div>
    </div>
  );
}
