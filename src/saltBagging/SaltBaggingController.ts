import {
  BagWeightStatus,
  createCustomerOrder,
  CustomerOrder,
  evaluateBagAgainstOrder,
  OrderBagEvaluation,
  ToleranceBand,
} from './CustomerOrder.ts';
import {
  CheapScaleModifier,
  computeScaleDisplayReading,
  getModifierDefinition,
  Modifier,
  ModifierId,
  resolveSymmetricInputNoise,
  ScaleDisplayReading,
  ShakyHandsModifier,
} from './Modifiers.ts';
import {
  assertWholeDiscreteWeight,
  createSaltPiece,
  SaltPiece,
} from './SaltPiece.ts';

export interface SaltBaggingModifierState {
  shakyHands: boolean;
  cheapScale: boolean;
}

export interface BagSubmissionResult {
  readonly submitted: true;
  readonly finalWeight: number;
  readonly pieceCount: number;
  readonly pieceIds: readonly string[];
  readonly pieces: ReadonlyArray<Readonly<SaltPiece>>;
  readonly orderId: string | null;
  readonly targetWeight: number | null;
  readonly toleranceBand: ToleranceBand | null;
  readonly bagStatus: BagWeightStatus | null;
  readonly isWithinTolerance: boolean | null;
  readonly wasOverfilled: boolean | null;
}

export type PieceActionResult =
  | {
      readonly ok: true;
      readonly piece: Readonly<SaltPiece>;
      readonly runningWeight: number;
      readonly intendedPieceId: string;
      readonly inputOutcome: 'exact' | 'slipped';
    }
  | {
      readonly ok: false;
      readonly reason: string;
      readonly runningWeight: number;
      readonly fumbled?: boolean;
      readonly intendedPieceId?: string;
    };

export interface BagFulfillmentPort<TResult = unknown> {
  canStartOrder?(
    order: CustomerOrder,
    pool?: ReadonlyArray<SaltPiece>
  ): { readonly ok: boolean; readonly reason?: string };
  ProcessCompletedBag(
    order: CustomerOrder,
    finalWeight: number,
    wasOverfilled: boolean
  ): TResult;
}

export type SubmitBagResult<TResult = unknown> =
  | {
      readonly ok: true;
      readonly result: BagSubmissionResult;
      readonly fulfillmentResult: TResult | null;
    }
  | {
      readonly ok: false;
      readonly reason: string;
    };

export interface SaltBaggingSnapshot {
  readonly pool: ReadonlyArray<Readonly<SaltPiece>>;
  readonly bag: ReadonlyArray<Readonly<SaltPiece>>;
  readonly selectedPoolPieceId: string | null;
  readonly runningWeight: number;
  readonly displayedWeight: number;
  readonly scaleReading: ScaleDisplayReading;
  readonly modifierState: Readonly<SaltBaggingModifierState>;
  readonly activeModifiers: ReadonlyArray<Modifier>;
  readonly order: Readonly<CustomerOrder> | null;
  readonly orderEvaluation: OrderBagEvaluation | null;
  readonly displayedOrderEvaluation: OrderBagEvaluation | null;
  readonly sessionBlockedReason: string | null;
  readonly hasSubmitted: boolean;
  readonly lastSubmission: BagSubmissionResult | null;
}

export class SaltBaggingController {
  private piecesById = new Map<string, SaltPiece>();
  private poolOrder: string[] = [];
  private bagOrder: string[] = [];
  private selectedPoolPieceId: string | null = null;
  private runningWeight = 0;
  private activeModifiers = new Map<ModifierId, Modifier>();
  private scaleReading: ScaleDisplayReading = {
    displayedWeight: 0,
    noiseOffset: 0,
    isNoisy: false,
  };
  private currentOrder: CustomerOrder | null = null;
  private fulfillmentPort: BagFulfillmentPort | null = null;
  private readonly rng: () => number;
  private sessionBlockedReason: string | null = null;
  private hasSubmitted = false;
  private lastSubmission: BagSubmissionResult | null = null;

  constructor(
    initialPieces: ReadonlyArray<SaltPiece> = [],
    initialModifiers: Partial<SaltBaggingModifierState> = {},
    initialOrder: CustomerOrder | null = null,
    fulfillmentPort: BagFulfillmentPort | null = null,
    rng: () => number = Math.random
  ) {
    this.rng = rng;
    this.currentOrder = initialOrder ? createCustomerOrder(initialOrder) : null;
    this.fulfillmentPort = fulfillmentPort;
    this.setModifierState(initialModifiers);
    this.loadPieces(initialPieces);
    this.validateSessionStart();
  }

  public getPool(): ReadonlyArray<Readonly<SaltPiece>> {
    return this.poolOrder.map((id) => ({ ...this.getPieceOrThrow(id) }));
  }

  public getBag(): ReadonlyArray<Readonly<SaltPiece>> {
    return this.bagOrder.map((id) => ({ ...this.getPieceOrThrow(id) }));
  }

  public getRunningWeight(): number {
    return this.runningWeight;
  }

  public getOrder(): Readonly<CustomerOrder> | null {
    return this.currentOrder ? { ...this.currentOrder } : null;
  }

  public setOrder(order: CustomerOrder | null): void {
    this.currentOrder = order ? createCustomerOrder(order) : null;
  }

  public getOrderEvaluation(): OrderBagEvaluation | null {
    if (!this.currentOrder) {
      return null;
    }
    return evaluateBagAgainstOrder(this.currentOrder, this.runningWeight);
  }

  public getToleranceBand(): ToleranceBand | null {
    return this.getOrderEvaluation()?.toleranceBand ?? null;
  }

  public getBagStatus(): BagWeightStatus | null {
    return this.getOrderEvaluation()?.status ?? null;
  }

  public getDisplayedWeight(): number {
    return this.scaleReading.displayedWeight;
  }

  public getScaleReading(): ScaleDisplayReading {
    return { ...this.scaleReading };
  }

  public refreshScaleDisplayReading(): ScaleDisplayReading {
    const cheapScale =
      (this.activeModifiers.get(ModifierId.CheapScale) as
        | CheapScaleModifier
        | undefined) ?? null;
    this.scaleReading = computeScaleDisplayReading(
      this.runningWeight,
      cheapScale,
      this.rng
    );
    return { ...this.scaleReading };
  }

  public getDisplayedOrderEvaluation(): OrderBagEvaluation | null {
    if (!this.currentOrder) {
      return null;
    }
    return evaluateBagAgainstOrder(
      this.currentOrder,
      this.scaleReading.displayedWeight
    );
  }

  public getModifierState(): Readonly<SaltBaggingModifierState> {
    return {
      shakyHands: this.activeModifiers.has(ModifierId.ShakyHands),
      cheapScale: this.activeModifiers.has(ModifierId.CheapScale),
    };
  }

  public getActiveModifiers(): ReadonlyArray<Modifier> {
    return Array.from(this.activeModifiers.values());
  }

  public enableModifier(id: ModifierId): void {
    const definition = getModifierDefinition(id);
    this.activeModifiers.set(id, definition);
    this.refreshScaleDisplayReading();
  }

  public disableModifier(id: ModifierId): void {
    getModifierDefinition(id);
    this.activeModifiers.delete(id);
    this.refreshScaleDisplayReading();
  }

  public setModifierState(next: Partial<SaltBaggingModifierState>): void {
    if (next.shakyHands !== undefined) {
      if (next.shakyHands) {
        this.activeModifiers.set(
          ModifierId.ShakyHands,
          getModifierDefinition(ModifierId.ShakyHands)
        );
      } else {
        this.activeModifiers.delete(ModifierId.ShakyHands);
      }
    }
    if (next.cheapScale !== undefined) {
      if (next.cheapScale) {
        this.activeModifiers.set(
          ModifierId.CheapScale,
          getModifierDefinition(ModifierId.CheapScale)
        );
      } else {
        this.activeModifiers.delete(ModifierId.CheapScale);
      }
    }
    this.refreshScaleDisplayReading();
  }

  public getHasSubmitted(): boolean {
    return this.hasSubmitted;
  }

  public getLastSubmission(): BagSubmissionResult | null {
    return this.lastSubmission
      ? {
          ...this.lastSubmission,
          pieceIds: [...this.lastSubmission.pieceIds],
          pieces: this.lastSubmission.pieces.map((p) => ({ ...p })),
        }
      : null;
  }

  public setFulfillmentPort(port: BagFulfillmentPort | null): void {
    this.fulfillmentPort = port;
    this.validateSessionStart();
  }

  public getSessionBlockedReason(): string | null {
    return this.sessionBlockedReason;
  }

  public getSelectedPoolPieceId(): string | null {
    return this.selectedPoolPieceId;
  }

  public selectPoolPiece(pieceId: string | null): boolean {
    if (this.hasSubmitted || this.sessionBlockedReason) {
      return false;
    }
    if (pieceId === null) {
      this.selectedPoolPieceId = null;
      return true;
    }
    const piece = this.piecesById.get(pieceId);
    if (!piece || !piece.inPool) {
      return false;
    }
    this.selectedPoolPieceId = pieceId;
    return true;
  }

  public addSelectedPieceToBag(): PieceActionResult {
    if (!this.selectedPoolPieceId) {
      return {
        ok: false,
        reason: 'Select a discrete salt piece from the pool first.',
        runningWeight: this.runningWeight,
      };
    }
    return this.addPieceToBag(this.selectedPoolPieceId);
  }

  public getSnapshot(): SaltBaggingSnapshot {
    return {
      pool: this.getPool(),
      bag: this.getBag(),
      selectedPoolPieceId: this.selectedPoolPieceId,
      runningWeight: this.runningWeight,
      displayedWeight: this.scaleReading.displayedWeight,
      scaleReading: { ...this.scaleReading },
      modifierState: this.getModifierState(),
      activeModifiers: this.getActiveModifiers(),
      order: this.getOrder(),
      orderEvaluation: this.getOrderEvaluation(),
      displayedOrderEvaluation: this.getDisplayedOrderEvaluation(),
      sessionBlockedReason: this.sessionBlockedReason,
      hasSubmitted: this.hasSubmitted,
      lastSubmission: this.getLastSubmission(),
    };
  }

  public addPieceToBag(pieceId: string): PieceActionResult {
    if (this.sessionBlockedReason) {
      return {
        ok: false,
        reason: this.sessionBlockedReason,
        runningWeight: this.runningWeight,
      };
    }

    if (this.hasSubmitted) {
      return {
        ok: false,
        reason: 'Cannot modify bag after submission.',
        runningWeight: this.runningWeight,
      };
    }

    const intendedPiece = this.piecesById.get(pieceId);
    if (!intendedPiece) {
      return {
        ok: false,
        reason: `SaltPiece "${pieceId}" does not exist.`,
        runningWeight: this.runningWeight,
      };
    }

    if (!intendedPiece.inPool) {
      return {
        ok: false,
        reason: `SaltPiece "${pieceId}" is already in the bag.`,
        runningWeight: this.runningWeight,
      };
    }

    const shakyHands =
      (this.activeModifiers.get(ModifierId.ShakyHands) as
        | ShakyHandsModifier
        | undefined) ?? null;
    const resolution = resolveSymmetricInputNoise(
      pieceId,
      this.poolOrder,
      shakyHands,
      this.rng
    );

    if (resolution.outcome === 'fumbled') {
      return {
        ok: false,
        fumbled: true,
        intendedPieceId: pieceId,
        reason: `Shaky hands fumbled ${intendedPiece.type} (${intendedPiece.weight}g) before it reached the bag.`,
        runningWeight: this.runningWeight,
      };
    }

    const resolvedId = resolution.resolvedPieceId;
    const piece = this.piecesById.get(resolvedId);
    if (!piece || !piece.inPool) {
      return {
        ok: false,
        reason: `SaltPiece "${resolvedId}" is unavailable in pool.`,
        runningWeight: this.runningWeight,
      };
    }

    if (!Number.isInteger(piece.weight) || piece.weight <= 0) {
      return {
        ok: false,
        reason: 'Fractional or non-positive piece weight is not permitted.',
        runningWeight: this.runningWeight,
      };
    }

    const poolIndex = this.poolOrder.indexOf(resolvedId);
    if (poolIndex === -1) {
      return {
        ok: false,
        reason: `SaltPiece "${resolvedId}" is missing from pool state.`,
        runningWeight: this.runningWeight,
      };
    }

    this.poolOrder.splice(poolIndex, 1);
    this.bagOrder.push(resolvedId);
    piece.inPool = false;
    this.runningWeight += piece.weight;
    if (
      this.selectedPoolPieceId === resolvedId ||
      this.selectedPoolPieceId === pieceId
    ) {
      this.selectedPoolPieceId = null;
    }

    this.verifyInvariants();
    this.refreshScaleDisplayReading();

    return {
      ok: true,
      piece: { ...piece },
      runningWeight: this.runningWeight,
      intendedPieceId: pieceId,
      inputOutcome: resolution.outcome,
    };
  }

  public removePieceFromBag(pieceId: string): PieceActionResult {
    if (this.sessionBlockedReason) {
      return {
        ok: false,
        reason: this.sessionBlockedReason,
        runningWeight: this.runningWeight,
      };
    }

    if (this.hasSubmitted) {
      return {
        ok: false,
        reason: 'Cannot modify bag after submission.',
        runningWeight: this.runningWeight,
      };
    }

    const intendedPiece = this.piecesById.get(pieceId);
    if (!intendedPiece) {
      return {
        ok: false,
        reason: `SaltPiece "${pieceId}" does not exist.`,
        runningWeight: this.runningWeight,
      };
    }

    if (intendedPiece.inPool) {
      return {
        ok: false,
        reason: `SaltPiece "${pieceId}" is currently in the pool, not in the bag.`,
        runningWeight: this.runningWeight,
      };
    }

    const shakyHands =
      (this.activeModifiers.get(ModifierId.ShakyHands) as
        | ShakyHandsModifier
        | undefined) ?? null;
    const resolution = resolveSymmetricInputNoise(
      pieceId,
      this.bagOrder,
      shakyHands,
      this.rng
    );

    if (resolution.outcome === 'fumbled') {
      return {
        ok: false,
        fumbled: true,
        intendedPieceId: pieceId,
        reason: `Shaky hands fumbled removing ${intendedPiece.type} (${intendedPiece.weight}g) from the bag.`,
        runningWeight: this.runningWeight,
      };
    }

    const resolvedId = resolution.resolvedPieceId;
    const piece = this.piecesById.get(resolvedId);
    if (!piece || piece.inPool) {
      return {
        ok: false,
        reason: `SaltPiece "${resolvedId}" is not in the bag.`,
        runningWeight: this.runningWeight,
      };
    }

    const bagIndex = this.bagOrder.indexOf(resolvedId);
    if (bagIndex === -1) {
      return {
        ok: false,
        reason: `SaltPiece "${resolvedId}" is missing from bag state.`,
        runningWeight: this.runningWeight,
      };
    }

    this.bagOrder.splice(bagIndex, 1);
    this.poolOrder.push(resolvedId);
    piece.inPool = true;
    this.runningWeight -= piece.weight;

    this.verifyInvariants();
    this.refreshScaleDisplayReading();

    return {
      ok: true,
      piece: { ...piece },
      runningWeight: this.runningWeight,
      intendedPieceId: pieceId,
      inputOutcome: resolution.outcome,
    };
  }

  /**
   * Explicitly rejects pouring, fractional additions, or partial-piece actions
   * per the pinned "No Pouring" rule.
   */
  public rejectPourOrFractionalAction(attemptedGrams: number): PieceActionResult {
    return {
      ok: false,
      reason: `Rejected non-discrete addition (${String(attemptedGrams)}g): pouring and fractional or partial-piece handling are disabled. Only whole discrete SaltPiece items may be moved.`,
      runningWeight: this.runningWeight,
    };
  }

  public submitBag(): SubmitBagResult {
    if (this.sessionBlockedReason) {
      return {
        ok: false,
        reason: this.sessionBlockedReason,
      };
    }

    if (this.hasSubmitted) {
      return {
        ok: false,
        reason: 'Bag has already been submitted.',
      };
    }

    if (this.fulfillmentPort && !this.currentOrder) {
      return {
        ok: false,
        reason: 'Cannot submit to fulfillment without an active CustomerOrder.',
      };
    }

    this.verifyInvariants();

    const bagPieces = this.getBag();
    const evaluation = this.getOrderEvaluation();
    const wasOverfilled = evaluation
      ? evaluation.status === BagWeightStatus.Overweight
      : false;

    const submission: BagSubmissionResult = {
      submitted: true,
      finalWeight: this.runningWeight,
      pieceCount: bagPieces.length,
      pieceIds: bagPieces.map((piece) => piece.id),
      pieces: bagPieces,
      orderId: evaluation?.order.id ?? null,
      targetWeight: evaluation?.order.targetWeight ?? null,
      toleranceBand: evaluation?.toleranceBand ?? null,
      bagStatus: evaluation?.status ?? null,
      isWithinTolerance: evaluation
        ? evaluation.status === BagWeightStatus.WithinTolerance
        : null,
      wasOverfilled: evaluation ? wasOverfilled : null,
    };

    this.hasSubmitted = true;
    this.selectedPoolPieceId = null;
    this.lastSubmission = submission;

    let fulfillmentResult: unknown = null;
    if (this.fulfillmentPort && evaluation) {
      fulfillmentResult = this.fulfillmentPort.ProcessCompletedBag(
        { ...evaluation.order },
        this.runningWeight,
        wasOverfilled
      );
    }

    return {
      ok: true,
      result: this.getLastSubmission()!,
      fulfillmentResult,
    };
  }

  public reset(
    nextPieces?: ReadonlyArray<SaltPiece>,
    nextOrder?: CustomerOrder | null
  ): void {
    this.hasSubmitted = false;
    this.selectedPoolPieceId = null;
    this.lastSubmission = null;
    if (nextOrder !== undefined) {
      this.setOrder(nextOrder);
    }

    if (nextPieces) {
      this.loadPieces(nextPieces);
    } else {
      const allPieces = [
        ...this.poolOrder.map((id) => this.getPieceOrThrow(id)),
        ...this.bagOrder.map((id) => this.getPieceOrThrow(id)),
      ].map((piece) => ({ ...piece, inPool: true }));

      this.loadPieces(allPieces);
    }

    this.validateSessionStart();
  }

  private validateSessionStart(): void {
    if (!this.fulfillmentPort?.canStartOrder || !this.currentOrder) {
      this.sessionBlockedReason = null;
      return;
    }

    const allPieces = Array.from(this.piecesById.values()).map((p) => ({
      ...p,
    }));
    const check = this.fulfillmentPort.canStartOrder(
      { ...this.currentOrder },
      allPieces
    );
    this.sessionBlockedReason = check.ok
      ? null
      : check.reason ?? 'Pre-start inventory validation failed.';
  }

  public verifyInvariants(): void {
    const seen = new Set<string>();

    for (const id of this.poolOrder) {
      if (seen.has(id)) {
        throw new Error(`State corruption: duplicate piece "${id}" in pool.`);
      }
      seen.add(id);
      const piece = this.getPieceOrThrow(id);
      if (!piece.inPool) {
        throw new Error(`State corruption: piece "${id}" is in poolOrder with inPool=false.`);
      }
      assertWholeDiscreteWeight(piece.weight);
    }

    let computedBagWeight = 0;
    for (const id of this.bagOrder) {
      if (seen.has(id)) {
        throw new Error(`State corruption: piece "${id}" appears in both pool and bag or is duplicated.`);
      }
      seen.add(id);
      const piece = this.getPieceOrThrow(id);
      if (piece.inPool) {
        throw new Error(`State corruption: piece "${id}" is in bagOrder with inPool=true.`);
      }
      assertWholeDiscreteWeight(piece.weight);
      computedBagWeight += piece.weight;
    }

    if (seen.size !== this.piecesById.size) {
      throw new Error(
        `State corruption: tracked pieces (${seen.size}) do not match total pieces (${this.piecesById.size}).`
      );
    }

    if (!Number.isInteger(this.runningWeight) || this.runningWeight < 0) {
      throw new Error(`State corruption: invalid runningWeight "${this.runningWeight}".`);
    }

    if (this.runningWeight !== computedBagWeight) {
      throw new Error(
        `Ghost gram mismatch: runningWeight=${this.runningWeight} differs from bag sum=${computedBagWeight}.`
      );
    }
  }

  private loadPieces(pieces: ReadonlyArray<SaltPiece>): void {
    this.piecesById.clear();
    this.poolOrder = [];
    this.bagOrder = [];
    this.runningWeight = 0;

    for (const rawPiece of pieces) {
      const normalized = createSaltPiece({
        id: rawPiece.id,
        type: rawPiece.type,
        weight: rawPiece.weight,
        inPool: rawPiece.inPool,
      });

      if (this.piecesById.has(normalized.id)) {
        throw new Error(`Duplicate SaltPiece id "${normalized.id}" in pool initialization.`);
      }

      this.piecesById.set(normalized.id, normalized);
      if (normalized.inPool) {
        this.poolOrder.push(normalized.id);
      } else {
        this.bagOrder.push(normalized.id);
        this.runningWeight += normalized.weight;
      }
    }

    this.verifyInvariants();
    this.refreshScaleDisplayReading();
  }

  private getPieceOrThrow(id: string): SaltPiece {
    const piece = this.piecesById.get(id);
    if (!piece) {
      throw new Error(`Missing SaltPiece "${id}" in controller registry.`);
    }
    return piece;
  }
}
