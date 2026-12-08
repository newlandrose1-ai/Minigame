import {
  CSSProperties,
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  Info,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Undo2,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { BenchDrawer } from './components/BenchDrawer';
import { PhysicalSaltTray } from './components/PhysicalSaltTray';
import { SaltPieceIcon } from './components/SaltPieceIcon';
import { ToleranceGauge } from './components/ToleranceGauge';
import {
  BagWeightStatus,
  createSampleOrders,
  CustomerOrder,
} from './saltBagging/CustomerOrder';
import {
  FulfillmentLedgerSnapshot,
  FulfillmentManager,
  FulfillmentSettlementResult,
} from './saltBagging/FulfillmentManager';
import {
  MODIFIER_CATALOG,
  ModifierId,
} from './saltBagging/Modifiers';
import {
  PieceActionResult,
  SaltBaggingController,
  SaltBaggingSnapshot,
} from './saltBagging/SaltBaggingController';
import { createDefaultSaltPool } from './saltBagging/SaltPiece';
import { computePieceVisualRadius } from './saltBagging/trayPhysics';
import { useBaggingHaptics } from './hooks/useBaggingHaptics';
import { playTactileTone } from './utils/tactileSound';

const SAMPLE_ORDERS = createSampleOrders();

const INITIAL_INVENTORY: Record<string, number> = {
  coarse_sea_salt: 160,
  brining_salt: 180,
  flaky_finishing_salt: 100,
};

type FeedbackKind = 'info' | 'add' | 'remove' | 'tolerance' | 'overfill' | 'submit' | 'warn';

interface FeedbackBannerState {
  kind: FeedbackKind;
  title: string;
  detail: string;
}

interface BagTooltipState {
  pieceId: string;
  weight: number;
  left: number;
  top: number;
}

type InspectedTarget = {
  zone: 'tray' | 'bag';
  pieceId: string;
} | null;

function hashPieceUnit(pieceId: string, salt: number): number {
  let h = 2166136261 ^ salt;
  for (let i = 0; i < pieceId.length; i++) {
    h ^= pieceId.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967296;
}

function getPieceSettleVars(pieceId: string): CSSProperties {
  const dir = hashPieceUnit(pieceId, 11) >= 0.5 ? 1 : -1;
  const r0Amp = 5.5 + hashPieceUnit(pieceId, 23) * 4.0; // 5.5°–9.5°
  const r1Amp = 2.6 + hashPieceUnit(pieceId, 37) * 2.2; // 2.6°–4.8°
  const r2Amp = 0.8 + hashPieceUnit(pieceId, 53) * 1.1; // 0.8°–1.9°
  const restTilt = (hashPieceUnit(pieceId, 71) - 0.5) * 10; // -5°..+5°
  const durationMs = Math.round(215 + hashPieceUnit(pieceId, 89) * 80); // 215–295ms

  return {
    '--settle-duration': `${durationMs}ms`,
    '--settle-rest': `${restTilt.toFixed(1)}deg`,
    '--settle-r0': `${(dir * r0Amp).toFixed(1)}deg`,
    '--settle-r1': `${(-dir * r1Amp).toFixed(1)}deg`,
    '--settle-r2': `${(dir * r2Amp).toFixed(1)}deg`,
  } as CSSProperties;
}

function getScaleStatusStyle(status: BagWeightStatus): {
  label: string;
  textClass: string;
} {
  switch (status) {
    case BagWeightStatus.WithinTolerance:
      return {
        label: 'In Tolerance',
        textClass: 'text-[#9bd896]',
      };
    case BagWeightStatus.Overweight:
      return {
        label: 'Overfilled',
        textClass: 'text-[#ebb15d]',
      };
    case BagWeightStatus.Underweight:
      return {
        label: 'Underweight',
        textClass: 'text-[#d9cbb3]',
      };
  }
}

export default function App() {
  const fulfillmentRef = useRef<FulfillmentManager | null>(null);
  if (!fulfillmentRef.current) {
    fulfillmentRef.current = new FulfillmentManager({
      inventoryByGoodId: INITIAL_INVENTORY,
    });
  }
  const fulfillment = fulfillmentRef.current;

  const controllerRef = useRef<SaltBaggingController | null>(null);
  if (!controllerRef.current) {
    const firstOrder = SAMPLE_ORDERS[0];
    const backedPool = fulfillment.buildInventoryBackedPool(
      firstOrder,
      createDefaultSaltPool()
    );
    controllerRef.current = new SaltBaggingController(
      backedPool,
      {},
      firstOrder,
      fulfillment
    );
  }
  const controller = controllerRef.current;

  const [snapshot, setSnapshot] = useState<SaltBaggingSnapshot>(() =>
    controller.getSnapshot()
  );
  const [ledger, setLedger] = useState<FulfillmentLedgerSnapshot>(() =>
    fulfillment.getLedgerSnapshot()
  );
  const [lastSettlement, setLastSettlement] =
    useState<FulfillmentSettlementResult | null>(null);
  const [displayedAtSubmit, setDisplayedAtSubmit] = useState<number | null>(null);
  const [recentlyAddedId, setRecentlyAddedId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<FeedbackBannerState>({
    kind: 'info',
    title: 'Bench ready',
    detail: 'Judge salt pieces by size, hover or tap to weigh, then click to bag.',
  });
  const [soundEnabled, setSoundEnabled] = useState<boolean>(true);
  const [drawerOpen, setDrawerOpen] = useState<boolean>(false);
  const [isDragOverBag, setIsDragOverBag] = useState<boolean>(false);

  // Unified single-tooltip inspection state across both salt tray and baggie
  const bagZoneRef = useRef<HTMLDivElement | null>(null);
  const bagPointerTypeRef = useRef<string>('mouse');
  const [inspectedTarget, setInspectedTarget] = useState<InspectedTarget>(null);
  const [bagTooltip, setBagTooltip] = useState<BagTooltipState | null>(null);

  const bagPieceById = useMemo(
    () => new Map(snapshot.bag.map((p) => [p.id, p])),
    [snapshot.bag]
  );
  const trayPieceById = useMemo(
    () => new Map(snapshot.pool.map((p) => [p.id, p])),
    [snapshot.pool]
  );

  const isCheapScaleActive = snapshot.modifierState.cheapScale;
  const isShakyHandsActive = snapshot.modifierState.shakyHands;

  const scaleEval =
    isCheapScaleActive && !snapshot.hasSubmitted
      ? snapshot.displayedOrderEvaluation
      : snapshot.orderEvaluation;
  const shownWeight =
    isCheapScaleActive && !snapshot.hasSubmitted
      ? snapshot.displayedWeight
      : snapshot.runningWeight;

  const { triggerHaptic } = useBaggingHaptics({
    enabled: soundEnabled,
    bagCount: snapshot.bag.length,
    bagStatus: scaleEval?.status ?? null,
    hasSubmitted: snapshot.hasSubmitted,
    submissionSucceeded: Boolean(
      snapshot.hasSubmitted && (!lastSettlement || lastSettlement.ok)
    ),
  });

  useEffect(() => {
    if (!isCheapScaleActive || snapshot.hasSubmitted || snapshot.runningWeight === 0) {
      return;
    }
    const timer = window.setInterval(() => {
      controller.refreshScaleDisplayReading();
      setSnapshot(controller.getSnapshot());
    }, 1100);
    return () => window.clearInterval(timer);
  }, [controller, isCheapScaleActive, snapshot.hasSubmitted, snapshot.runningWeight]);

  useEffect(() => {
    if (
      inspectedTarget?.zone === 'bag' &&
      !snapshot.bag.some((p) => p.id === inspectedTarget.pieceId)
    ) {
      setInspectedTarget(null);
      setBagTooltip(null);
    } else if (inspectedTarget?.zone !== 'bag' && bagTooltip !== null) {
      setBagTooltip(null);
    }
  }, [inspectedTarget, snapshot.bag, bagTooltip]);

  const syncAll = (nextFeedback: FeedbackBannerState) => {
    setSnapshot(controller.getSnapshot());
    setLedger(fulfillment.getLedgerSnapshot());
    setFeedback(nextFeedback);
  };

  const buildPieceFeedback = (
    action: 'add' | 'remove',
    res: PieceActionResult,
    prevStatus: BagWeightStatus | null
  ): FeedbackBannerState => {
    if (!res.ok) {
      return {
        kind: 'warn',
        title: res.fumbled ? 'Shaky hands fumbled' : 'Action blocked',
        detail: res.reason,
      };
    }

    const nextStatus = controller.getBagStatus();
    const order = controller.getOrder();
    const band = controller.getToleranceBand();
    const cheapScale = controller.getModifierState().cheapScale;
    const scaleWeight = cheapScale
      ? `scale reads ~${controller.getDisplayedWeight()}g`
      : `bag is ${res.runningWeight}g`;

    const slipNote =
      res.inputOutcome === 'slipped'
        ? `Shaky hands slipped onto ${res.piece.type} (${res.piece.weight}g) instead of ${res.intendedPieceId}. `
        : '';

    const shownEval = cheapScale
      ? controller.getDisplayedOrderEvaluation()
      : controller.getOrderEvaluation();
    const shownStatus = shownEval?.status ?? nextStatus;

    if (
      action === 'add' &&
      shownStatus === BagWeightStatus.Overweight &&
      order &&
      band
    ) {
      return {
        kind: 'overfill',
        title: `Added ${res.piece.type} (${res.piece.weight}g) · Overfilled`,
        detail: `${slipNote}Exceeded ${band.maxWeight}g (${scaleWeight}). Excess salt deducts extra stock at a fixed $${order.fixedSalePrice} sale price.`,
      };
    }

    if (
      shownStatus === BagWeightStatus.WithinTolerance &&
      prevStatus !== BagWeightStatus.WithinTolerance &&
      band
    ) {
      return {
        kind: 'tolerance',
        title: `${action === 'add' ? 'Added' : 'Removed'} ${res.piece.type} (${res.piece.weight}g) · In tolerance`,
        detail: `${slipNote}Inside ${band.minWeight}g–${band.maxWeight}g (${scaleWeight}). Adjust or submit when ready.`,
      };
    }

    if (action === 'add') {
      return {
        kind: 'add',
        title: `Added ${res.piece.type} (${res.piece.weight}g)`,
        detail: `${slipNote}Placed inside baggie (${scaleWeight}).`,
      };
    }

    return {
      kind: 'remove',
      title: `Removed ${res.piece.type} (${res.piece.weight}g)`,
      detail: `${slipNote}Returned to salt tray (${scaleWeight}).`,
    };
  };

  const handleToggleModifier = (id: ModifierId) => {
    const active = snapshot.activeModifiers.some((m) => m.id === id);
    if (active) {
      controller.disableModifier(id);
    } else {
      controller.enableModifier(id);
    }
    playTactileTone('select', soundEnabled);
    const mod = MODIFIER_CATALOG[id];
    syncAll({
      kind: active ? 'info' : 'warn',
      title: `${mod.name} ${active ? 'off' : 'on'}`,
      detail: mod.description,
    });
  };

  const handleSelectOrder = (order: CustomerOrder) => {
    const backedPool = fulfillment.buildInventoryBackedPool(
      order,
      createDefaultSaltPool()
    );
    const check = fulfillment.canStartOrder(order, backedPool);
    if (!check.ok) {
      playTactileTone('error', soundEnabled);
      setFeedback({
        kind: 'warn',
        title: 'Cannot start order',
        detail: check.reason,
      });
      return;
    }

    controller.reset(backedPool, order);
    setLastSettlement(null);
    setDisplayedAtSubmit(null);
    setRecentlyAddedId(null);
    setInspectedTarget(null);
    setBagTooltip(null);
    playTactileTone('select', soundEnabled);
    syncAll({
      kind: 'info',
      title: `${order.customerName}`,
      detail: `${order.goodName} · Requested ${order.targetWeight} g (±${order.tolerancePercent}%).`,
    });
  };

  const handleAddFromTray = (pieceId: string) => {
    const prevStatus = isCheapScaleActive
      ? snapshot.displayedOrderEvaluation?.status ?? null
      : snapshot.orderEvaluation?.status ?? null;
    const res = controller.addPieceToBag(pieceId);
    playTactileTone(res.ok ? 'add' : 'error', soundEnabled);
    if (!res.ok) {
      triggerHaptic('error');
    } else {
      setRecentlyAddedId(res.piece.id);
    }
    setInspectedTarget(null);
    syncAll(buildPieceFeedback('add', res, prevStatus));
  };

  const handleRemoveFromBag = (pieceId: string) => {
    const prevStatus = isCheapScaleActive
      ? snapshot.displayedOrderEvaluation?.status ?? null
      : snapshot.orderEvaluation?.status ?? null;
    const res = controller.removePieceFromBag(pieceId);
    playTactileTone(res.ok ? 'remove' : 'error', soundEnabled);
    triggerHaptic(res.ok ? 'remove' : 'error');
    if (res.ok && recentlyAddedId === res.piece.id) {
      setRecentlyAddedId(null);
    }
    setInspectedTarget(null);
    setBagTooltip(null);
    syncAll(buildPieceFeedback('remove', res, prevStatus));
  };

  const handleSubmitBag = () => {
    const readingBeforeSubmit = controller.getDisplayedWeight();
    const res = controller.submitBag();
    if (res.ok) {
      setDisplayedAtSubmit(readingBeforeSubmit);
      const settlement = res.fulfillmentResult as FulfillmentSettlementResult | null;
      setLastSettlement(settlement);
      setInspectedTarget(null);
      setBagTooltip(null);
      playTactileTone('submit', soundEnabled);
      if (settlement && settlement.ok) {
        const r = settlement.receipt;
        syncAll({
          kind: r.wasOverfilled ? 'overfill' : 'submit',
          title: `Submitted ${r.finalWeight}g (${r.bagStatus})`,
          detail: `Deducted ${r.ingredientConsumed}u of ${r.goodName} · Earned $${r.revenueEarned}.`,
        });
      } else if (settlement && !settlement.ok) {
        triggerHaptic('error');
        syncAll({
          kind: 'warn',
          title: 'Settlement rejected',
          detail: settlement.reason,
        });
      } else {
        syncAll({
          kind: 'submit',
          title: `Submitted ${res.result.finalWeight}g`,
          detail: 'Bag submission recorded.',
        });
      }
    } else {
      playTactileTone('error', soundEnabled);
      triggerHaptic('error');
      syncAll({
        kind: 'warn',
        title: 'Submit blocked',
        detail: res.reason,
      });
    }
  };

  const handleResetActiveOrder = () => {
    if (!snapshot.order) return;
    if (fulfillment.hasProcessedOrder(snapshot.order.id)) {
      playTactileTone('error', soundEnabled);
      triggerHaptic('error');
      setFeedback({
        kind: 'warn',
        title: 'Order already settled',
        detail: `Order ${snapshot.order.id} is complete. Select another order or restock pantry.`,
      });
      return;
    }
    const backedPool = fulfillment.buildInventoryBackedPool(
      snapshot.order,
      createDefaultSaltPool()
    );
    controller.reset(backedPool, snapshot.order);
    setLastSettlement(null);
    setDisplayedAtSubmit(null);
    setRecentlyAddedId(null);
    setInspectedTarget(null);
    setBagTooltip(null);
    playTactileTone('remove', soundEnabled);
    triggerHaptic('remove');
    syncAll({
      kind: 'info',
      title: 'Baggie emptied',
      detail: 'All salt chunks dropped back into the tray.',
    });
  };

  const handleResetDemoLedger = () => {
    const freshFulfillment = new FulfillmentManager({
      inventoryByGoodId: INITIAL_INVENTORY,
    });
    fulfillmentRef.current = freshFulfillment;
    const firstOrder = SAMPLE_ORDERS[0];
    const backedPool = freshFulfillment.buildInventoryBackedPool(
      firstOrder,
      createDefaultSaltPool()
    );
    controller.setFulfillmentPort(freshFulfillment);
    controller.reset(backedPool, firstOrder);
    setLastSettlement(null);
    setDisplayedAtSubmit(null);
    setRecentlyAddedId(null);
    setInspectedTarget(null);
    setBagTooltip(null);
    setSnapshot(controller.getSnapshot());
    setLedger(freshFulfillment.getLedgerSnapshot());
    setFeedback({
      kind: 'info',
      title: 'Pantry restocked',
      detail: 'Salt inventory restored and order queue reset.',
    });
  };

  // Baggie piece inspection tooltip placement (clamped to both baggie zone and viewport)
  const showBagTooltip = (el: HTMLElement, pieceId: string) => {
    const piece = bagPieceById.get(pieceId);
    const zone = bagZoneRef.current;
    if (!piece || !zone) return;

    const zoneRect = zone.getBoundingClientRect();
    const pieceRect = el.getBoundingClientRect();
    const tipW = 64;
    const tipH = 28;

    const rawLeft =
      pieceRect.left - zoneRect.left + pieceRect.width / 2 - tipW / 2;
    const minViewportLeft = 8 - zoneRect.left;
    const maxViewportLeft = window.innerWidth - tipW - 8 - zoneRect.left;
    const clampedLeft = Math.max(
      Math.max(6, minViewportLeft),
      Math.min(Math.min(Math.max(6, zoneRect.width - tipW - 6), maxViewportLeft), rawLeft)
    );

    const spaceAbove = pieceRect.top - zoneRect.top;
    const viewportSpaceAbove = pieceRect.top;
    const placeBelow = spaceAbove < tipH + 8 || viewportSpaceAbove < tipH + 10;
    const rawTop = placeBelow
      ? pieceRect.bottom - zoneRect.top + 6
      : spaceAbove - tipH - 6;
    const minViewportTop = 8 - zoneRect.top;
    const maxViewportTop = window.innerHeight - tipH - 8 - zoneRect.top;
    const clampedTop = Math.max(
      Math.max(6, minViewportTop),
      Math.min(Math.min(Math.max(6, zoneRect.height - tipH - 6), maxViewportTop), rawTop)
    );

    setInspectedTarget({ zone: 'bag', pieceId });
    triggerHaptic('inspect');
    setBagTooltip({
      pieceId,
      weight: piece.weight,
      left: Math.round(clampedLeft),
      top: Math.round(clampedTop),
    });
  };

  const clearBagTooltip = (pieceId?: string) => {
    setInspectedTarget((prev) => {
      if (!prev || prev.zone !== 'bag') return prev;
      if (pieceId && prev.pieceId !== pieceId) return prev;
      return null;
    });
    setBagTooltip((prev) => {
      if (!prev) return null;
      if (pieceId && prev.pieceId !== pieceId) return null;
      return null;
    });
  };

  const handleBagPiecePointerEnter = (
    e: ReactPointerEvent<HTMLButtonElement>,
    pieceId: string
  ) => {
    if (e.pointerType === 'mouse') {
      showBagTooltip(e.currentTarget, pieceId);
    }
  };

  const handleBagPiecePointerLeave = (
    e: ReactPointerEvent<HTMLButtonElement>,
    pieceId: string
  ) => {
    if (e.pointerType === 'mouse') {
      clearBagTooltip(pieceId);
    }
  };

  const handleBagPieceClick = (
    e: ReactMouseEvent<HTMLButtonElement>,
    pieceId: string
  ) => {
    if (snapshot.hasSubmitted || Boolean(snapshot.sessionBlockedReason)) return;
    if (e.detail === 0) {
      handleRemoveFromBag(pieceId);
      return;
    }
    const pType = bagPointerTypeRef.current;
    if (pType === 'touch' || pType === 'pen') {
      const isAlreadyInspected =
        inspectedTarget?.zone === 'bag' && inspectedTarget.pieceId === pieceId;
      if (!isAlreadyInspected) {
        showBagTooltip(e.currentTarget, pieceId);
        return;
      }
    }
    handleRemoveFromBag(pieceId);
  };

  const nextAvailableOrder =
    SAMPLE_ORDERS.find(
      (o) => !fulfillment.hasProcessedOrder(o.id) && o.id !== snapshot.order?.id
    ) ?? null;

  const scaleStyle = scaleEval ? getScaleStatusStyle(scaleEval.status) : null;
  const interactionDisabled =
    snapshot.hasSubmitted || Boolean(snapshot.sessionBlockedReason);

  const inspectedTrayPiece =
    inspectedTarget?.zone === 'tray'
      ? trayPieceById.get(inspectedTarget.pieceId) ?? null
      : null;
  const inspectedBagPiece =
    inspectedTarget?.zone === 'bag'
      ? bagPieceById.get(inspectedTarget.pieceId) ?? null
      : null;
  const lastBagPiece =
    snapshot.bag.length > 0 ? snapshot.bag[snapshot.bag.length - 1] : null;

  const activeOrderIndex = Math.max(
    1,
    SAMPLE_ORDERS.findIndex((o) => o.id === snapshot.order?.id) + 1
  );

  const bagStatusFrameClass = isDragOverBag
    ? 'ring-2 ring-[#8fd18b] border-[#8fd18b] shadow-[0_0_20px_rgba(143,209,139,0.28)]'
    : scaleEval?.status === BagWeightStatus.WithinTolerance
    ? 'border-[#88b982]/75'
    : scaleEval?.status === BagWeightStatus.Overweight
    ? 'border-[#e2a048]/75'
    : '';

  return (
    <div className="min-h-dvh bakery-worktop text-[#f3e4cd] flex flex-col">
      {/* Minimal Status Top Bar */}
      <header className="border-b border-[#4c3420] bg-[#1e120a]/90 shrink-0">
        <div className="max-w-5xl mx-auto px-3 sm:px-5 h-12 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="font-serif-baked text-lg sm:text-xl font-bold tracking-tight text-[#f6ead5] whitespace-nowrap">
              Baked
            </span>
            <span className="text-xs font-mono tabular-nums text-[#dfbd82] whitespace-nowrap">
              ${ledger.revenue} · Bag {activeOrderIndex}/{SAMPLE_ORDERS.length}
            </span>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setSoundEnabled((prev) => !prev)}
              className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-md baked-plaque text-[#d9c4a6] hover:text-[#f6ead5] cursor-pointer"
              aria-label={soundEnabled ? 'Mute sound effects' : 'Enable sound effects'}
            >
              {soundEnabled ? (
                <Volume2 className="w-4 h-4" />
              ) : (
                <VolumeX className="w-4 h-4" />
              )}
            </button>

            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              className={`min-h-[44px] px-3 inline-flex items-center gap-1.5 rounded-md text-xs font-serif-baked font-semibold cursor-pointer whitespace-nowrap ${
                snapshot.activeModifiers.length > 0
                  ? 'baked-plaque-active text-[#fae6c3]'
                  : 'baked-plaque text-[#f2dec0] hover:text-white'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>Bench</span>
              {snapshot.activeModifiers.length > 0 && (
                <span className="font-mono text-[11px] tabular-nums">
                  ({snapshot.activeModifiers.length})
                </span>
              )}
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-5xl w-full mx-auto flex-1 flex flex-col px-3 sm:px-5 pt-2.5 sm:pt-4 pb-2 sm:pb-5 gap-2.5 sm:gap-3.5">
        {/* Goal, Live Scale & Fill Progress */}
        {scaleEval && scaleStyle && (
          <section
            aria-label="Customer request and scale"
            className="scratched-metal-tray rounded-xl border-2 border-[#261810] px-3 py-2 sm:px-4 sm:py-3 space-y-2 shrink-0"
          >
            <div className="grid grid-cols-[1fr_auto] gap-2.5 sm:gap-3 items-center">
              {/* Target Goal */}
              <div className="order-slate rounded-md px-2.5 py-1.5 sm:px-3 sm:py-2 min-w-0">
                <div className="flex items-baseline gap-2 flex-wrap">
                  <span className="font-serif-baked text-2xl sm:text-3xl font-bold font-mono tabular-nums text-[#fbf0db] leading-none">
                    {scaleEval.order.targetWeight} g
                  </span>
                  <span className="text-[11px] sm:text-xs font-mono tabular-nums text-[#dfbd82] whitespace-nowrap">
                    ({scaleEval.toleranceBand.minWeight}–{scaleEval.toleranceBand.maxWeight} g)
                  </span>
                </div>
                <div className="mt-0.5 text-[11px] sm:text-xs text-[#cbb79b] truncate">
                  {scaleEval.order.customerName} · ${scaleEval.fixedSalePrice}
                </div>
              </div>

              {/* Digital Scale LCD */}
              <div className="scale-lcd rounded px-2.5 py-1.5 sm:px-4 sm:py-2 flex items-center gap-2.5 sm:gap-3">
                <div>
                  <div className="text-[10px] uppercase tracking-wider text-[#95a18e] font-mono">
                    {isCheapScaleActive && !snapshot.hasSubmitted
                      ? 'Cheap Scale'
                      : snapshot.hasSubmitted
                      ? 'Settled'
                      : 'Scale'}
                  </div>
                  <div className="text-xl sm:text-2xl font-bold font-mono tabular-nums text-[#dce5cf] leading-tight">
                    {isCheapScaleActive && !snapshot.hasSubmitted && shownWeight > 0
                      ? `~${shownWeight} g`
                      : `${shownWeight} g`}
                  </div>
                </div>
                <div className="border-l border-[#394236] pl-2 sm:pl-2.5 text-right">
                  <div className={`text-[11px] sm:text-xs font-semibold ${scaleStyle.textClass}`}>
                    {scaleStyle.label}
                  </div>
                  <div className="text-[11px] font-mono tabular-nums text-[#a8b39f]">
                    {scaleEval.deltaFromTarget >= 0
                      ? `+${scaleEval.deltaFromTarget} g`
                      : `${scaleEval.deltaFromTarget} g`}
                  </div>
                </div>
              </div>
            </div>

            <ToleranceGauge
              evaluation={scaleEval}
              shownWeight={shownWeight}
              isCheapScaleActive={isCheapScaleActive}
              hasSubmitted={snapshot.hasSubmitted}
            />

            {/* Single compact real-time feedback strip */}
            <div
              role="status"
              aria-live="polite"
              className="flex items-center justify-between gap-2 text-[11px] sm:text-xs pt-0.5 border-t border-[#ffffff]/10"
            >
              <div className="flex items-center gap-1.5 min-w-0">
                {feedback.kind === 'overfill' || feedback.kind === 'warn' ? (
                  <AlertTriangle className="w-3.5 h-3.5 text-[#ebb15d] shrink-0" />
                ) : feedback.kind === 'tolerance' || feedback.kind === 'submit' ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-[#9bd896] shrink-0" />
                ) : (
                  <Info className="w-3.5 h-3.5 text-[#d6c2a5] shrink-0" />
                )}
                <span className="font-medium text-[#f3e4cd] truncate">
                  {feedback.title}
                </span>
              </div>
              {isCheapScaleActive &&
                snapshot.hasSubmitted &&
                displayedAtSubmit !== null && (
                  <span className="font-mono tabular-nums text-[#e8d5b5] shrink-0">
                    Shown ~{displayedAtSubmit}g · Real {snapshot.runningWeight}g
                  </span>
                )}
            </div>
          </section>
        )}

        {/* PRIMARY WORKSPACE: Portrait puts Baggie upper-middle + Salt Tray in lower reach; Desktop side-by-side */}
        <section
          aria-label="Salt tray and baggie workspace"
          className="flex-1 grid grid-cols-1 sm:grid-cols-2 gap-2.5 sm:gap-4 items-stretch"
        >
          {/* Transparent Zip-Top Baggie (Upper-Middle focal on portrait; Right on desktop) */}
          <div className="order-1 sm:order-2 rounded-xl border-2 border-[#4d3420] bg-[#22150d]/85 p-2.5 sm:p-4 flex flex-col justify-between min-w-0 shadow-inner">
            <div className="flex items-center justify-between gap-2 px-1 mb-1.5 sm:mb-2">
              <div className="flex items-baseline gap-2">
                <h2 className="font-serif-baked text-sm sm:text-base font-bold text-[#f7ebd4]">
                  Baggie
                </h2>
                {isDragOverBag && (
                  <span className="text-[11px] font-mono text-[#9bd896]">
                    Drop to bag
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={handleResetActiveOrder}
                disabled={interactionDisabled || snapshot.bag.length === 0}
                className="min-h-[40px] sm:min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1 text-xs font-serif-baked rounded baked-plaque text-[#e4d3b8] hover:text-white disabled:opacity-40 cursor-pointer whitespace-nowrap shrink-0"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Empty</span>
              </button>
            </div>

            {/* Transparent Zip-Top Plastic Baggie Drop Zone */}
            <div
              ref={bagZoneRef}
              onPointerDown={(e) => {
                if (e.target === e.currentTarget) {
                  clearBagTooltip();
                }
              }}
              className="relative flex-1 flex flex-col justify-center sm:mb-3"
            >
              <div
                className={`transparent-baggie rounded-b-xl rounded-t-md overflow-hidden flex flex-col min-h-[132px] h-full sm:h-[255px] transition-shadow duration-150 ${bagStatusFrameClass}`}
              >
                {/* Upper pouch lip + double-ridge zip-seal track */}
                <div className="h-1.5 bg-white/10" aria-hidden="true" />
                <div className="h-5 bg-gradient-to-b from-white/22 via-[#c9d7e2]/15 to-white/10 border-y-2 border-[#f2e8d8]/45 flex items-center justify-between px-3">
                  <span className="text-[10px] font-mono uppercase tracking-wider text-[#f3e4cd]/80">
                    Zip Seal
                  </span>
                  <span className="text-[10px] font-mono tabular-nums text-[#f3e4cd]/85">
                    {snapshot.bag.length} inside
                  </span>
                </div>

                {/* Baggie interior holding physical crystalline chunks */}
                <div className="flex-1 p-2.5 sm:p-3 flex flex-col justify-end overflow-y-auto">
                  {snapshot.bag.length === 0 ? (
                    <div className="my-auto text-center text-xs text-[#d6c2a5]/75">
                      {isDragOverBag
                        ? 'Release to drop salt into baggie'
                        : 'Drag or tap salt from tray'}
                    </div>
                  ) : (
                    <div className="flex flex-wrap-reverse items-end justify-center gap-1">
                      {snapshot.bag.map((piece) => {
                        const isFresh = recentlyAddedId === piece.id;
                        const isInspected =
                          inspectedTarget?.zone === 'bag' &&
                          inspectedTarget.pieceId === piece.id;
                        const visualDiameter = Math.round(
                          computePieceVisualRadius(piece.weight, piece.type) * 1.48
                        );
                        const hitSize = Math.max(48, visualDiameter);

                        return (
                          <button
                            key={piece.id}
                            type="button"
                            disabled={interactionDisabled}
                            onPointerEnter={(e) =>
                              handleBagPiecePointerEnter(e, piece.id)
                            }
                            onPointerLeave={(e) =>
                              handleBagPiecePointerLeave(e, piece.id)
                            }
                            onPointerDown={(e) => {
                              bagPointerTypeRef.current = e.pointerType || 'mouse';
                            }}
                            onFocus={(e) => showBagTooltip(e.currentTarget, piece.id)}
                            onBlur={() => clearBagTooltip(piece.id)}
                            onClick={(e) => handleBagPieceClick(e, piece.id)}
                            aria-label={`${piece.type} salt piece in bag, ${piece.weight} grams`}
                            style={{
                              width: `${hitSize}px`,
                              height: `${hitSize}px`,
                            }}
                            className={`rounded-full flex items-center justify-center transition-transform duration-150 hover:scale-105 focus-visible:outline-none cursor-pointer disabled:cursor-not-allowed ${
                              isInspected || isFresh
                                ? 'drop-shadow-[0_0_8px_rgba(246,223,168,0.5)]'
                                : 'drop-shadow-[0_3px_4px_rgba(0,0,0,0.6)]'
                            } ${isShakyHandsActive ? 'shaky-hands-target' : ''}`}
                          >
                            <span
                              style={{
                                ...getPieceSettleVars(piece.id),
                                width: `${visualDiameter}px`,
                                height: `${visualDiameter}px`,
                              }}
                              className="piece-settle-in block pointer-events-none"
                            >
                              <SaltPieceIcon
                                type={piece.type}
                                pieceId={piece.id}
                                highlighted={isInspected}
                                className="w-full h-full pointer-events-none"
                              />
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>

              {/* Single reused weight tooltip inside baggie zone */}
              {inspectedTarget?.zone === 'bag' && bagTooltip && (
                <div
                  role="tooltip"
                  style={{
                    left: `${bagTooltip.left}px`,
                    top: `${bagTooltip.top}px`,
                    width: '64px',
                    height: '28px',
                  }}
                  className="pointer-events-none absolute z-30 flex items-center justify-center rounded border border-[#b88a4a] bg-[#1b120c]/96 text-[#f7ebd4] text-xs font-mono font-bold tabular-nums shadow-[inset_0_1px_0_rgba(246,216,162,0.22),0_5px_12px_rgba(0,0,0,0.72)]"
                >
                  {bagTooltip.weight} g
                </div>
              )}
            </div>

            {/* Desktop Submit / Next Order actions (Mobile uses dedicated bottom thumb bar) */}
            <div className="hidden sm:block space-y-2">
              <button
                type="button"
                onClick={handleSubmitBag}
                disabled={interactionDisabled}
                className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-serif-baked font-semibold rounded baked-plaque-active text-[#fbf0db] hover:brightness-110 disabled:opacity-45 disabled:cursor-not-allowed transition-all cursor-pointer whitespace-nowrap"
              >
                <Check className="w-4 h-4" />
                <span>{snapshot.hasSubmitted ? 'Bag Submitted' : 'Submit Bag'}</span>
              </button>

              {snapshot.hasSubmitted && nextAvailableOrder && (
                <button
                  type="button"
                  onClick={() => handleSelectOrder(nextAvailableOrder)}
                  className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-serif-baked rounded baked-plaque text-[#f2dec0] hover:text-white cursor-pointer whitespace-nowrap"
                >
                  <span>Next Order: {nextAvailableOrder.customerName}</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              )}

              {snapshot.hasSubmitted && !nextAvailableOrder && (
                <button
                  type="button"
                  onClick={handleResetDemoLedger}
                  className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-serif-baked rounded baked-plaque text-[#f2dec0] hover:text-white cursor-pointer whitespace-nowrap"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Restock Pantry</span>
                </button>
              )}
            </div>
          </div>

          {/* Physical Salt Tray (Lower-Middle on portrait; Left on desktop) */}
          <div className="order-2 sm:order-1 flex flex-col">
            <PhysicalSaltTray
              pieces={snapshot.pool}
              disabled={interactionDisabled}
              shakyHandsActive={isShakyHandsActive}
              inspectedId={
                inspectedTarget?.zone === 'tray' ? inspectedTarget.pieceId : null
              }
              onInspectChange={(pieceId) => {
                if (pieceId) {
                  setBagTooltip(null);
                  setInspectedTarget({ zone: 'tray', pieceId });
                  triggerHaptic('inspect');
                } else {
                  setInspectedTarget((prev) =>
                    prev?.zone === 'tray' ? null : prev
                  );
                }
              }}
              onBagPiece={handleAddFromTray}
              dropZoneRef={bagZoneRef}
              onDragOverDropZone={setIsDragOverBag}
            />
          </div>
        </section>

        {/* Mobile Sticky Thumb-Zone Controls (48-54px touch targets + button fallback) */}
        <div className="sm:hidden sticky bottom-0 z-30 pt-1.5 pb-[max(0.35rem,env(safe-area-inset-bottom))] bg-gradient-to-t from-[#1b0f08] via-[#1b0f08]/95 to-transparent shrink-0">
          <div className="flex items-center gap-2.5">
            {inspectedTrayPiece && !interactionDisabled ? (
              <button
                type="button"
                onClick={() => handleAddFromTray(inspectedTrayPiece.id)}
                className="min-h-[52px] px-4 rounded-lg baked-plaque text-[#fae6c3] font-serif-baked font-semibold text-sm inline-flex items-center justify-center gap-1.5 shrink-0 cursor-pointer active:scale-95 transition-transform"
              >
                <Plus className="w-4 h-4" />
                <span>Bag {inspectedTrayPiece.weight}g</span>
              </button>
            ) : inspectedBagPiece && !interactionDisabled ? (
              <button
                type="button"
                onClick={() => handleRemoveFromBag(inspectedBagPiece.id)}
                className="min-h-[52px] px-4 rounded-lg baked-plaque text-[#fae6c3] font-serif-baked font-semibold text-sm inline-flex items-center justify-center gap-1.5 shrink-0 cursor-pointer active:scale-95 transition-transform"
              >
                <Undo2 className="w-4 h-4" />
                <span>Drop {inspectedBagPiece.weight}g</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={interactionDisabled || !lastBagPiece}
                onClick={() => lastBagPiece && handleRemoveFromBag(lastBagPiece.id)}
                className="min-h-[52px] px-4 rounded-lg baked-plaque text-[#e4d3b8] font-serif-baked font-semibold text-sm inline-flex items-center justify-center gap-1.5 shrink-0 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed active:scale-95 transition-transform"
              >
                <Undo2 className="w-4 h-4" />
                <span>{lastBagPiece ? `Undo ${lastBagPiece.weight}g` : 'Undo'}</span>
              </button>
            )}

            {snapshot.hasSubmitted && nextAvailableOrder ? (
              <button
                type="button"
                onClick={() => handleSelectOrder(nextAvailableOrder)}
                className="flex-1 min-h-[52px] px-4 rounded-lg baked-plaque-active text-[#fbf0db] font-serif-baked font-bold text-base inline-flex items-center justify-center gap-2 cursor-pointer active:scale-[0.98] transition-transform"
              >
                <span>Next: {nextAvailableOrder.customerName.split(' ')[0]}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            ) : snapshot.hasSubmitted && !nextAvailableOrder ? (
              <button
                type="button"
                onClick={handleResetDemoLedger}
                className="flex-1 min-h-[52px] px-4 rounded-lg baked-plaque-active text-[#fbf0db] font-serif-baked font-bold text-base inline-flex items-center justify-center gap-2 cursor-pointer active:scale-[0.98] transition-transform"
              >
                <RotateCcw className="w-4 h-4" />
                <span>Restock Pantry</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={handleSubmitBag}
                disabled={interactionDisabled}
                className="flex-1 min-h-[52px] px-4 rounded-lg baked-plaque-active text-[#fbf0db] font-serif-baked font-bold text-base inline-flex items-center justify-center gap-2 disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer active:scale-[0.98] transition-transform"
              >
                <Check className="w-5 h-5" />
                <span>Submit Bag</span>
              </button>
            )}
          </div>
        </div>
      </main>

      {/* Collapsible Bottom Sheet / Drawer for Orders, Modifiers, Ledger, and Restock */}
      <BenchDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        orders={SAMPLE_ORDERS}
        activeOrderId={snapshot.order?.id ?? null}
        fulfilledOrderIds={ledger.processedOrderIds}
        activeModifierIds={snapshot.activeModifiers.map((m) => m.id)}
        ledger={ledger}
        lastSettlement={lastSettlement}
        sessionBlockedReason={snapshot.sessionBlockedReason}
        onSelectOrder={handleSelectOrder}
        onToggleModifier={handleToggleModifier}
        onRestockLedger={handleResetDemoLedger}
      />
    </div>
  );
}
