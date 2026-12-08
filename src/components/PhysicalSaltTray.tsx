import {
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent,
  RefObject,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { SaltPiece } from '../saltBagging/SaltPiece';
import {
  createInitialTrayBodies,
  rescaleTrayBodiesToBounds,
  stepTrayPhysics,
  syncTrayBodiesWithPool,
  TrayBounds,
  TrayPhysicsBody,
} from '../saltBagging/trayPhysics';
import { SaltPieceIcon } from './SaltPieceIcon';

interface PhysicalSaltTrayProps {
  pieces: ReadonlyArray<Readonly<SaltPiece>>;
  disabled: boolean;
  shakyHandsActive: boolean;
  inspectedId: string | null;
  onInspectChange: (pieceId: string | null) => void;
  onBagPiece: (pieceId: string) => void;
  dropZoneRef?: RefObject<HTMLDivElement | null>;
  onDragOverDropZone?: (isOver: boolean) => void;
}

interface TooltipPlacement {
  pieceId: string;
  weight: number;
  left: number;
  top: number;
  placeBelow: boolean;
}

interface DragGhostState {
  piece: SaltPiece;
  x: number;
  y: number;
  diameter: number;
  overDropZone: boolean;
}

const DEFAULT_TRAY_BOUNDS: TrayBounds = {
  width: 420,
  height: 290,
  padding: 12,
};

const TOOLTIP_WIDTH = 64;
const TOOLTIP_HEIGHT = 28;
const MIN_TOUCH_TARGET = 48;
const DRAG_THRESHOLD_PX = 10;

export function PhysicalSaltTray({
  pieces,
  disabled,
  shakyHandsActive,
  inspectedId,
  onInspectChange,
  onBagPiece,
  dropZoneRef,
  onDragOverDropZone,
}: PhysicalSaltTrayProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const pieceNodeRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const bodiesRef = useRef<TrayPhysicsBody[]>([]);
  const boundsRef = useRef<TrayBounds>(DEFAULT_TRAY_BOUNDS);
  const rafRef = useRef<number | null>(null);
  const lastPointerTypeRef = useRef<string>('mouse');
  const suppressNextClickRef = useRef<boolean>(false);
  const dragCleanupRef = useRef<(() => void) | null>(null);

  const [bounds, setBounds] = useState<TrayBounds>(DEFAULT_TRAY_BOUNDS);
  const [renderedBodies, setRenderedBodies] = useState<TrayPhysicsBody[]>(() => {
    const initial = createInitialTrayBodies(pieces, DEFAULT_TRAY_BOUNDS);
    bodiesRef.current = initial;
    return initial;
  });

  const [tooltip, setTooltip] = useState<TooltipPlacement | null>(null);
  const [dragGhost, setDragGhost] = useState<DragGhostState | null>(null);

  const pieceById = useMemo(
    () => new Map(pieces.map((p) => [p.id, p])),
    [pieces]
  );

  const applyBodyTransforms = (bodies: ReadonlyArray<TrayPhysicsBody>) => {
    for (const body of bodies) {
      const el = pieceNodeRefs.current.get(body.id);
      if (!el) continue;
      const hitRadius = Math.max(MIN_TOUCH_TARGET / 2, body.radius);
      const left = body.x - hitRadius;
      const top = body.y - hitRadius;
      el.style.transform = `translate3d(${left.toFixed(1)}px, ${top.toFixed(
        1
      )}px, 0) rotate(${body.angle.toFixed(1)}deg)`;
    }
  };

  const stopPhysicsLoop = () => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  };

  const startPhysicsLoop = () => {
    if (rafRef.current !== null) return;
    const tick = () => {
      const keepRunning = stepTrayPhysics(bodiesRef.current, boundsRef.current);
      applyBodyTransforms(bodiesRef.current);
      if (keepRunning) {
        rafRef.current = window.requestAnimationFrame(tick);
      } else {
        rafRef.current = null;
      }
    };
    rafRef.current = window.requestAnimationFrame(tick);
  };

  // Keep tray bounds synchronized on viewport / layout resize
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width < 40 || rect.height < 40) return;
      const nextBounds: TrayBounds = {
        width: Math.round(rect.width),
        height: Math.round(rect.height),
        padding: 12,
      };
      const prev = boundsRef.current;
      if (
        Math.abs(prev.width - nextBounds.width) < 2 &&
        Math.abs(prev.height - nextBounds.height) < 2
      ) {
        return;
      }
      const rescaled = rescaleTrayBodiesToBounds(bodiesRef.current, prev, nextBounds);
      boundsRef.current = nextBounds;
      bodiesRef.current = rescaled;
      setBounds(nextBounds);
      setRenderedBodies(rescaled);
    };

    updateSize();
    const observer = new ResizeObserver(updateSize);
    observer.observe(el);

    return () => {
      observer.disconnect();
      stopPhysicsLoop();
      dragCleanupRef.current?.();
    };
  }, []);

  const onInspectChangeRef = useRef(onInspectChange);
  onInspectChangeRef.current = onInspectChange;

  const computeTooltipForBody = (pieceId: string): TooltipPlacement | null => {
    const piece = pieceById.get(pieceId);
    const body = bodiesRef.current.find((b) => b.id === pieceId);
    if (!piece || !body) return null;

    const containerRect = containerRef.current?.getBoundingClientRect();
    const minLeft = 6;
    const maxLeft = Math.max(minLeft, boundsRef.current.width - TOOLTIP_WIDTH - 6);
    const rawLeft = body.x - TOOLTIP_WIDTH / 2;
    const clampedLeft = Math.max(minLeft, Math.min(maxLeft, rawLeft));

    const spaceAbove = body.y - body.radius - 8;
    const viewportTopTight =
      containerRect !== undefined && containerRect.top + spaceAbove < TOOLTIP_HEIGHT + 8;
    const placeBelow = spaceAbove < TOOLTIP_HEIGHT + 4 || viewportTopTight;

    const rawTop = placeBelow
      ? body.y + body.radius + 8
      : body.y - body.radius - TOOLTIP_HEIGHT - 6;
    const maxTop = Math.max(6, boundsRef.current.height - TOOLTIP_HEIGHT - 6);
    const clampedTop = Math.max(6, Math.min(maxTop, rawTop));

    return {
      pieceId,
      weight: piece.weight,
      left: Math.round(clampedLeft),
      top: Math.round(clampedTop),
      placeBelow,
    };
  };

  const inspectedIdRef = useRef(inspectedId);
  inspectedIdRef.current = inspectedId;

  // Synchronize physics bodies whenever pieces are added to or returned from bag
  useEffect(() => {
    const { bodies, wokeUp } = syncTrayBodiesWithPool(
      bodiesRef.current,
      pieces,
      boundsRef.current
    );
    bodiesRef.current = bodies;
    setRenderedBodies(bodies);

    if (
      inspectedIdRef.current &&
      !pieces.some((p) => p.id === inspectedIdRef.current)
    ) {
      onInspectChangeRef.current(null);
      setTooltip(null);
    }

    if (wokeUp) {
      startPhysicsLoop();
    }
  }, [pieces]);

  // Apply transforms immediately after React renders updated body list
  useEffect(() => {
    applyBodyTransforms(renderedBodies);
  }, [renderedBodies]);

  // Sync tooltip if external inspectedId clears or changes (e.g. baggie inspected)
  useEffect(() => {
    if (!inspectedId) {
      setTooltip(null);
      return;
    }
    setTooltip(computeTooltipForBody(inspectedId));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inspectedId, bounds, pieces]);

  const showInspectTooltip = (pieceId: string) => {
    onInspectChange(pieceId);
    setTooltip(computeTooltipForBody(pieceId));
  };

  const hideInspectTooltip = (pieceId?: string) => {
    if (pieceId && inspectedId !== pieceId) return;
    onInspectChange(null);
    setTooltip(null);
  };

  const handlePiecePointerEnter = (
    e: ReactPointerEvent<HTMLButtonElement>,
    pieceId: string
  ) => {
    if (e.pointerType === 'mouse') {
      showInspectTooltip(pieceId);
    }
  };

  const handlePiecePointerLeave = (
    e: ReactPointerEvent<HTMLButtonElement>,
    pieceId: string
  ) => {
    if (e.pointerType === 'mouse') {
      hideInspectTooltip(pieceId);
    }
  };

  const isPointInDropZone = (clientX: number, clientY: number): boolean => {
    const zone = dropZoneRef?.current;
    if (!zone) return false;
    const rect = zone.getBoundingClientRect();
    const margin = 18;
    return (
      clientX >= rect.left - margin &&
      clientX <= rect.right + margin &&
      clientY >= rect.top - margin &&
      clientY <= rect.bottom + margin
    );
  };

  const handlePiecePointerDown = (
    e: ReactPointerEvent<HTMLButtonElement>,
    piece: SaltPiece,
    diameter: number
  ) => {
    lastPointerTypeRef.current = e.pointerType || 'mouse';
    if (disabled || (e.pointerType === 'mouse' && e.button !== 0)) {
      return;
    }

    dragCleanupRef.current?.();

    const pointerId = e.pointerId;
    const startX = e.clientX;
    const startY = e.clientY;
    let dragging = false;

    const cleanup = () => {
      window.removeEventListener('pointermove', onWindowMove);
      window.removeEventListener('pointerup', onWindowUp);
      window.removeEventListener('pointercancel', onWindowCancel);
      dragCleanupRef.current = null;
    };

    const finishDrag = (commit: boolean, clientX: number, clientY: number) => {
      cleanup();
      if (!dragging) return;

      suppressNextClickRef.current = true;
      window.setTimeout(() => {
        suppressNextClickRef.current = false;
      }, 60);

      const over = commit && isPointInDropZone(clientX, clientY);
      setDragGhost(null);
      onDragOverDropZone?.(false);
      if (over) {
        onInspectChangeRef.current(null);
        setTooltip(null);
        onBagPiece(piece.id);
      }
    };

    const onWindowMove = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId !== pointerId) return;
      const dx = moveEvent.clientX - startX;
      const dy = moveEvent.clientY - startY;

      if (!dragging && Math.hypot(dx, dy) >= DRAG_THRESHOLD_PX) {
        dragging = true;
        onInspectChangeRef.current(piece.id);
        setTooltip(null);
      }

      if (dragging) {
        const overDropZone = isPointInDropZone(
          moveEvent.clientX,
          moveEvent.clientY
        );
        onDragOverDropZone?.(overDropZone);
        setDragGhost({
          piece,
          x: moveEvent.clientX,
          y: moveEvent.clientY,
          diameter,
          overDropZone,
        });
      }
    };

    const onWindowUp = (upEvent: PointerEvent) => {
      if (upEvent.pointerId !== pointerId) return;
      finishDrag(true, upEvent.clientX, upEvent.clientY);
    };

    const onWindowCancel = (cancelEvent: PointerEvent) => {
      if (cancelEvent.pointerId !== pointerId) return;
      finishDrag(false, cancelEvent.clientX, cancelEvent.clientY);
    };

    dragCleanupRef.current = cleanup;
    window.addEventListener('pointermove', onWindowMove);
    window.addEventListener('pointerup', onWindowUp);
    window.addEventListener('pointercancel', onWindowCancel);
  };

  const handlePieceClick = (
    e: ReactMouseEvent<HTMLButtonElement>,
    pieceId: string
  ) => {
    if (disabled || suppressNextClickRef.current) return;
    if (e.detail === 0) {
      onBagPiece(pieceId);
      return;
    }
    const pType = lastPointerTypeRef.current;
    if (pType === 'touch' || pType === 'pen') {
      if (inspectedId !== pieceId) {
        showInspectTooltip(pieceId);
        return;
      }
      onInspectChange(null);
      setTooltip(null);
      onBagPiece(pieceId);
      return;
    }

    onBagPiece(pieceId);
  };

  const handleTrayBackgroundPointerDown = (
    e: ReactPointerEvent<HTMLDivElement>
  ) => {
    if (e.target === e.currentTarget) {
      onInspectChange(null);
      setTooltip(null);
    }
  };

  return (
    <div className="scratched-metal-tray rounded-xl border-2 border-[#23150d] p-2.5 sm:p-4 flex flex-col justify-between min-w-0 relative">
      {/* Corner tarnished brass rivets */}
      <span
        aria-hidden="true"
        className="absolute top-2 left-2 w-2 h-2 rounded-full bg-gradient-to-br from-[#c89e59] to-[#6d4f27] border border-[#2c1b12]"
      />
      <span
        aria-hidden="true"
        className="absolute top-2 right-2 w-2 h-2 rounded-full bg-gradient-to-br from-[#c89e59] to-[#6d4f27] border border-[#2c1b12]"
      />
      <span
        aria-hidden="true"
        className="absolute bottom-2 left-2 w-2 h-2 rounded-full bg-gradient-to-br from-[#c89e59] to-[#6d4f27] border border-[#2c1b12]"
      />
      <span
        aria-hidden="true"
        className="absolute bottom-2 right-2 w-2 h-2 rounded-full bg-gradient-to-br from-[#c89e59] to-[#6d4f27] border border-[#2c1b12]"
      />

      <div className="flex items-baseline justify-between gap-2 px-1 mb-1.5 sm:mb-2">
        <h2 className="font-serif-baked text-sm sm:text-base font-bold text-[#f7ebd4]">
          Salt Tray
        </h2>
        <span className="text-[11px] font-mono tabular-nums text-[#cbb79b] whitespace-nowrap">
          {pieces.length} left
        </span>
      </div>

      {/* Physical Scattered Tray Playfield */}
      <div
        ref={containerRef}
        onPointerDown={handleTrayBackgroundPointerDown}
        className="tray-bed relative w-full h-[175px] sm:h-[305px] rounded-lg border border-[#1b1d20] overflow-hidden select-none"
      >
        {pieces.length === 0 && (
          <div className="absolute inset-0 flex items-center justify-center px-4 text-center text-xs text-[#cbb79b]">
            Tray empty — all salt chunks are in the baggie.
          </div>
        )}

        {renderedBodies.map((body) => {
          const piece = pieceById.get(body.id);
          if (!piece) return null;
          const diameter = body.radius * 2;
          const hitSize = Math.max(MIN_TOUCH_TARGET, diameter);
          const hitRadius = hitSize / 2;
          const isInspected = inspectedId === piece.id;
          const isDraggingThis = dragGhost?.piece.id === piece.id;

          return (
            <button
              key={piece.id}
              ref={(node) => {
                if (node) {
                  pieceNodeRefs.current.set(piece.id, node);
                } else {
                  pieceNodeRefs.current.delete(piece.id);
                }
              }}
              type="button"
              disabled={disabled}
              onPointerEnter={(e) => handlePiecePointerEnter(e, piece.id)}
              onPointerLeave={(e) => handlePiecePointerLeave(e, piece.id)}
              onPointerDown={(e) => handlePiecePointerDown(e, piece, diameter)}
              onFocus={() => showInspectTooltip(piece.id)}
              onBlur={() => hideInspectTooltip(piece.id)}
              onClick={(e) => handlePieceClick(e, piece.id)}
              aria-label={`${piece.type} salt piece, ${piece.weight} grams`}
              style={{
                width: `${hitSize}px`,
                height: `${hitSize}px`,
                touchAction: 'none',
                transform: `translate3d(${(body.x - hitRadius).toFixed(1)}px, ${(
                  body.y - hitRadius
                ).toFixed(1)}px, 0) rotate(${body.angle.toFixed(1)}deg)`,
              }}
              className={`absolute top-0 left-0 rounded-full flex items-center justify-center transition-[filter,opacity] duration-150 focus-visible:outline-none cursor-grab active:cursor-grabbing disabled:opacity-45 disabled:cursor-not-allowed ${
                isDraggingThis ? 'opacity-30' : 'opacity-100'
              } ${
                isInspected
                  ? 'z-20 drop-shadow-[0_0_8px_rgba(246,223,168,0.6)]'
                  : 'z-10 drop-shadow-[0_4px_5px_rgba(0,0,0,0.65)]'
              } ${shakyHandsActive ? 'shaky-hands-target' : ''}`}
            >
              <span
                style={{ width: `${diameter}px`, height: `${diameter}px` }}
                className="pointer-events-none flex items-center justify-center"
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

        {/* Single reused compact weight tooltip */}
        {tooltip && !dragGhost && (
          <div
            role="tooltip"
            style={{
              left: `${tooltip.left}px`,
              top: `${tooltip.top}px`,
              width: `${TOOLTIP_WIDTH}px`,
              height: `${TOOLTIP_HEIGHT}px`,
            }}
            className="pointer-events-none absolute z-30 flex items-center justify-center rounded border border-[#b88a4a] bg-[#1b120c]/96 text-[#f7ebd4] text-xs font-mono font-bold tabular-nums shadow-[inset_0_1px_0_rgba(246,216,162,0.22),0_5px_12px_rgba(0,0,0,0.72)]"
          >
            {tooltip.weight} g
          </div>
        )}
      </div>

      {/* Floating drag ghost while dragging salt piece toward baggie */}
      {dragGhost && (
        <div
          aria-hidden="true"
          style={{
            left: `${dragGhost.x - dragGhost.diameter / 2}px`,
            top: `${dragGhost.y - dragGhost.diameter / 2}px`,
            width: `${dragGhost.diameter}px`,
            height: `${dragGhost.diameter}px`,
          }}
          className={`pointer-events-none fixed z-50 transition-transform duration-75 ${
            dragGhost.overDropZone
              ? 'scale-110 drop-shadow-[0_0_12px_rgba(155,216,150,0.7)]'
              : 'scale-105 drop-shadow-[0_10px_14px_rgba(0,0,0,0.7)]'
          }`}
        >
          <SaltPieceIcon
            type={dragGhost.piece.type}
            pieceId={dragGhost.piece.id}
            highlighted={true}
            className="w-full h-full"
          />
        </div>
      )}
    </div>
  );
}
