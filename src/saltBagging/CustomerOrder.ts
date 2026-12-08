export enum BagWeightStatus {
  Underweight = 'Underweight',
  WithinTolerance = 'WithinTolerance',
  Overweight = 'Overweight',
}

export interface CustomerOrder {
  readonly id: string;
  readonly customerId: string;
  readonly customerName: string;
  readonly goodId: string;
  readonly goodName: string;
  readonly targetWeight: number;
  readonly tolerancePercent: number;
  readonly fixedSalePrice: number;
  readonly ingredientPerGram: number;
}

export interface ToleranceBand {
  readonly targetWeight: number;
  readonly tolerancePercent: number;
  readonly toleranceMargin: number;
  readonly minWeight: number;
  readonly maxWeight: number;
}

export interface OrderBagEvaluation {
  readonly order: Readonly<CustomerOrder>;
  readonly toleranceBand: ToleranceBand;
  readonly status: BagWeightStatus;
  readonly runningWeight: number;
  readonly deltaFromTarget: number;
  readonly gramsToMinTolerance: number;
  readonly gramsOverMaxTolerance: number;
  readonly targetIngredientAmount: number;
  readonly currentIngredientAmount: number;
  readonly excessIngredientAboveTarget: number;
  readonly fixedSalePrice: number;
}

export function roundWeightMetric(value: number): number {
  return Math.round((value + Number.EPSILON) * 1_000_000) / 1_000_000;
}

export function createCustomerOrder(order: CustomerOrder): CustomerOrder {
  if (!order.id.trim()) {
    throw new Error('CustomerOrder id must be a non-empty string.');
  }
  if (!order.customerId.trim()) {
    throw new Error('CustomerOrder customerId must be a non-empty string.');
  }
  if (!order.goodId.trim()) {
    throw new Error('CustomerOrder goodId must be a non-empty string.');
  }
  if (!Number.isFinite(order.targetWeight) || order.targetWeight <= 0) {
    throw new Error(`Invalid targetWeight "${order.targetWeight}": must be > 0.`);
  }
  if (
    !Number.isFinite(order.tolerancePercent) ||
    order.tolerancePercent < 0 ||
    order.tolerancePercent > 100
  ) {
    throw new Error(
      `Invalid tolerancePercent "${order.tolerancePercent}": must be between 0 and 100.`
    );
  }
  if (!Number.isFinite(order.fixedSalePrice) || order.fixedSalePrice < 0) {
    throw new Error(`Invalid fixedSalePrice "${order.fixedSalePrice}": must be >= 0.`);
  }
  if (!Number.isFinite(order.ingredientPerGram) || order.ingredientPerGram <= 0) {
    throw new Error(
      `Invalid ingredientPerGram "${order.ingredientPerGram}": must be > 0.`
    );
  }

  return { ...order };
}

export function calculateToleranceBand(
  targetWeight: number,
  tolerancePercent: number
): ToleranceBand {
  if (!Number.isFinite(targetWeight) || targetWeight <= 0) {
    throw new Error(`Invalid targetWeight "${targetWeight}": must be > 0.`);
  }
  if (
    !Number.isFinite(tolerancePercent) ||
    tolerancePercent < 0 ||
    tolerancePercent > 100
  ) {
    throw new Error(
      `Invalid tolerancePercent "${tolerancePercent}": must be between 0 and 100.`
    );
  }

  const toleranceMargin = roundWeightMetric((targetWeight * tolerancePercent) / 100);
  const minWeight = roundWeightMetric(Math.max(0, targetWeight - toleranceMargin));
  const maxWeight = roundWeightMetric(targetWeight + toleranceMargin);

  return {
    targetWeight,
    tolerancePercent,
    toleranceMargin,
    minWeight,
    maxWeight,
  };
}

export function classifyBagWeight(
  runningWeight: number,
  band: ToleranceBand
): BagWeightStatus {
  if (runningWeight < band.minWeight) {
    return BagWeightStatus.Underweight;
  }
  if (runningWeight > band.maxWeight) {
    return BagWeightStatus.Overweight;
  }
  return BagWeightStatus.WithinTolerance;
}

export function evaluateBagAgainstOrder(
  order: CustomerOrder,
  runningWeight: number
): OrderBagEvaluation {
  const toleranceBand = calculateToleranceBand(
    order.targetWeight,
    order.tolerancePercent
  );
  const status = classifyBagWeight(runningWeight, toleranceBand);
  const deltaFromTarget = roundWeightMetric(runningWeight - order.targetWeight);
  const gramsToMinTolerance =
    runningWeight < toleranceBand.minWeight
      ? roundWeightMetric(toleranceBand.minWeight - runningWeight)
      : 0;
  const gramsOverMaxTolerance =
    runningWeight > toleranceBand.maxWeight
      ? roundWeightMetric(runningWeight - toleranceBand.maxWeight)
      : 0;

  const targetIngredientAmount = roundWeightMetric(
    order.targetWeight * order.ingredientPerGram
  );
  const currentIngredientAmount = roundWeightMetric(
    runningWeight * order.ingredientPerGram
  );
  const excessIngredientAboveTarget = roundWeightMetric(
    Math.max(0, runningWeight - order.targetWeight) * order.ingredientPerGram
  );

  return {
    order: { ...order },
    toleranceBand,
    status,
    runningWeight,
    deltaFromTarget,
    gramsToMinTolerance,
    gramsOverMaxTolerance,
    targetIngredientAmount,
    currentIngredientAmount,
    excessIngredientAboveTarget,
    fixedSalePrice: order.fixedSalePrice,
  };
}

export function createSampleOrders(): CustomerOrder[] {
  return [
    createCustomerOrder({
      id: 'order-101',
      customerId: 'cust-maren',
      customerName: 'Maren (Town Baker)',
      goodId: 'coarse_sea_salt',
      goodName: 'Coarse Sea Salt',
      targetWeight: 30,
      tolerancePercent: 10, // 27g - 33g
      fixedSalePrice: 24,
      ingredientPerGram: 1,
    }),
    createCustomerOrder({
      id: 'order-102',
      customerId: 'cust-bram',
      customerName: 'Bram (Dockside Smokehouse)',
      goodId: 'brining_salt',
      goodName: 'Brining Salt',
      targetWeight: 45,
      tolerancePercent: 8, // 41.4g - 48.6g
      fixedSalePrice: 38,
      ingredientPerGram: 1.2,
    }),
    createCustomerOrder({
      id: 'order-103',
      customerId: 'cust-ilya',
      customerName: 'Ilya (Pastry Stall)',
      goodId: 'flaky_finishing_salt',
      goodName: 'Flaky Finishing Salt',
      targetWeight: 12,
      tolerancePercent: 15, // 10.2g - 13.8g
      fixedSalePrice: 15,
      ingredientPerGram: 1.5,
    }),
  ];
}
