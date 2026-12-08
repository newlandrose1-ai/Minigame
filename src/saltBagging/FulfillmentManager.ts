import {
  BagWeightStatus,
  CustomerOrder,
  evaluateBagAgainstOrder,
  roundWeightMetric,
} from './CustomerOrder.ts';
import { SaltPiece } from './SaltPiece.ts';

export interface FulfillmentReceipt {
  readonly orderId: string;
  readonly customerId: string;
  readonly customerName: string;
  readonly goodId: string;
  readonly goodName: string;
  readonly targetWeight: number;
  readonly finalWeight: number;
  readonly bagStatus: BagWeightStatus;
  readonly wasOverfilled: boolean;
  readonly fixedSalePrice: number;
  readonly revenueEarned: number;
  readonly targetIngredientAmount: number;
  readonly ingredientConsumed: number;
  readonly excessIngredientConsumed: number;
  readonly inventoryBefore: number;
  readonly inventoryAfter: number;
  readonly trustSettlementStatus: 'deferred';
}

export type FulfillmentSettlementResult =
  | {
      readonly ok: true;
      readonly receipt: FulfillmentReceipt;
    }
  | {
      readonly ok: false;
      readonly reason: string;
      readonly alreadyProcessed?: boolean;
    };

export type StartOrderValidationResult =
  | {
      readonly ok: true;
      readonly availableInventory: number;
      readonly requiredTargetInventory: number;
      readonly maxPoolIngredient: number | null;
    }
  | {
      readonly ok: false;
      readonly reason: string;
    };

export interface FulfillmentLedgerSnapshot {
  readonly revenue: number;
  readonly inventoryByGoodId: Readonly<Record<string, number>>;
  readonly processedOrderIds: readonly string[];
  readonly receipts: readonly FulfillmentReceipt[];
}

export interface FulfillmentInitialState {
  inventoryByGoodId?: Record<string, number>;
  initialRevenue?: number;
}

export class FulfillmentManager {
  private inventoryByGoodId = new Map<string, number>();
  private processedOrderIds = new Set<string>();
  private receipts: FulfillmentReceipt[] = [];
  private revenue: number;

  constructor(initialState: FulfillmentInitialState = {}) {
    this.revenue = initialState.initialRevenue ?? 0;

    if (initialState.inventoryByGoodId) {
      for (const [goodId, amount] of Object.entries(initialState.inventoryByGoodId)) {
        this.inventoryByGoodId.set(goodId, Math.max(0, roundWeightMetric(amount)));
      }
    }
  }

  public getInventory(goodId: string): number {
    return this.inventoryByGoodId.get(goodId) ?? 0;
  }

  public setInventory(goodId: string, amount: number): void {
    if (!goodId.trim()) {
      throw new Error('goodId must be non-empty.');
    }
    this.inventoryByGoodId.set(goodId, Math.max(0, roundWeightMetric(amount)));
  }

  public getRevenue(): number {
    return this.revenue;
  }

  public hasProcessedOrder(orderId: string): boolean {
    return this.processedOrderIds.has(orderId);
  }

  public getReceipts(): readonly FulfillmentReceipt[] {
    return this.receipts.map((r) => ({ ...r }));
  }

  public getLedgerSnapshot(): FulfillmentLedgerSnapshot {
    const inventoryObj: Record<string, number> = {};
    for (const [key, val] of this.inventoryByGoodId.entries()) {
      inventoryObj[key] = val;
    }

    return {
      revenue: this.revenue,
      inventoryByGoodId: inventoryObj,
      processedOrderIds: Array.from(this.processedOrderIds),
      receipts: this.getReceipts(),
    };
  }

  /**
   * Pre-start validation to prevent submit-time fulfillment ghost state.
   * Validates order uniqueness and sufficient inventory for order.goodId
   * before the minigame session begins.
   */
  public canStartOrder(
    order: CustomerOrder,
    pool?: ReadonlyArray<SaltPiece>
  ): StartOrderValidationResult {
    if (this.processedOrderIds.has(order.id)) {
      return {
        ok: false,
        reason: `Order "${order.id}" has already been settled.`,
      };
    }

    const availableInventory = this.getInventory(order.goodId);
    const evaluation = evaluateBagAgainstOrder(order, order.targetWeight);
    const requiredTargetInventory = evaluation.targetIngredientAmount;

    if (availableInventory < requiredTargetInventory) {
      return {
        ok: false,
        reason: `Insufficient "${order.goodId}" inventory: need at least ${requiredTargetInventory} units for target weight, have ${availableInventory}.`,
      };
    }

    let maxPoolIngredient: number | null = null;
    if (pool) {
      const totalPoolWeight = pool.reduce((sum, piece) => sum + piece.weight, 0);
      maxPoolIngredient = roundWeightMetric(
        totalPoolWeight * order.ingredientPerGram
      );
      if (maxPoolIngredient > availableInventory) {
        return {
          ok: false,
          reason: `Pool capacity (${maxPoolIngredient} units of "${order.goodId}") exceeds available inventory (${availableInventory} units).`,
        };
      }
      if (totalPoolWeight < evaluation.toleranceBand.minWeight) {
        return {
          ok: false,
          reason: `Pool weight (${totalPoolWeight}g) cannot reach minimum tolerance (${evaluation.toleranceBand.minWeight}g).`,
        };
      }
    }

    return {
      ok: true,
      availableInventory,
      requiredTargetInventory,
      maxPoolIngredient,
    };
  }

  /**
   * Filters a candidate salt pool so the total baggable ingredient never
   * exceeds available inventory for order.goodId, preventing ghost state on submit.
   */
  public buildInventoryBackedPool(
    order: CustomerOrder,
    candidatePool: ReadonlyArray<SaltPiece>
  ): SaltPiece[] {
    const availableInventory = this.getInventory(order.goodId);
    const maxBaggableGrams = Math.floor(availableInventory / order.ingredientPerGram);
    let runningPoolGrams = 0;
    const backed: SaltPiece[] = [];

    for (const piece of candidatePool) {
      if (runningPoolGrams + piece.weight <= maxBaggableGrams) {
        backed.push({ ...piece, inPool: true });
        runningPoolGrams += piece.weight;
      }
    }

    return backed;
  }

  /**
   * Single settlement owner for completed salt bags.
   * Owns inventory consumption and fixed-price revenue.
   * Trust settlement is intentionally out of scope / deferred until the trust patch.
   */
  public ProcessCompletedBag(
    order: CustomerOrder,
    finalWeight: number,
    wasOverfilled: boolean
  ): FulfillmentSettlementResult {
    if (this.processedOrderIds.has(order.id)) {
      return {
        ok: false,
        reason: `Duplicate settlement blocked: order "${order.id}" was already processed.`,
        alreadyProcessed: true,
      };
    }

    if (!Number.isFinite(finalWeight) || finalWeight < 0 || !Number.isInteger(finalWeight)) {
      return {
        ok: false,
        reason: `Invalid finalWeight "${String(finalWeight)}": expected a non-negative integer weight.`,
      };
    }

    const evaluation = evaluateBagAgainstOrder(order, finalWeight);
    const effectiveOverfilled =
      wasOverfilled || evaluation.status === BagWeightStatus.Overweight;

    const ingredientConsumed = evaluation.currentIngredientAmount;
    const inventoryBefore = this.getInventory(order.goodId);

    if (inventoryBefore < ingredientConsumed) {
      return {
        ok: false,
        reason: `Inventory shortfall for "${order.goodId}": needed ${ingredientConsumed}, available ${inventoryBefore}.`,
      };
    }

    // Pinned Overfill Rule:
    // - Ingredient deduction scales with final bag weight (player charged for excess ingredient).
    // - Revenue remains fixed at the order's target sale price (0 if underweight).
    const revenueEarned =
      evaluation.status === BagWeightStatus.Underweight ? 0 : order.fixedSalePrice;

    const inventoryAfter = roundWeightMetric(inventoryBefore - ingredientConsumed);

    this.inventoryByGoodId.set(order.goodId, inventoryAfter);
    this.revenue = roundWeightMetric(this.revenue + revenueEarned);
    this.processedOrderIds.add(order.id);

    const receipt: FulfillmentReceipt = {
      orderId: order.id,
      customerId: order.customerId,
      customerName: order.customerName,
      goodId: order.goodId,
      goodName: order.goodName,
      targetWeight: order.targetWeight,
      finalWeight,
      bagStatus: evaluation.status,
      wasOverfilled: effectiveOverfilled,
      fixedSalePrice: order.fixedSalePrice,
      revenueEarned,
      targetIngredientAmount: evaluation.targetIngredientAmount,
      ingredientConsumed,
      excessIngredientConsumed: evaluation.excessIngredientAboveTarget,
      inventoryBefore,
      inventoryAfter,
      trustSettlementStatus: 'deferred',
    };

    this.receipts.push(receipt);

    return {
      ok: true,
      receipt: { ...receipt },
    };
  }
}
