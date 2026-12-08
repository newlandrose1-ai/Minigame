import { BagWeightStatus, OrderBagEvaluation } from '../saltBagging/CustomerOrder';

interface ToleranceGaugeProps {
  evaluation: OrderBagEvaluation;
  shownWeight: number;
  isCheapScaleActive: boolean;
  hasSubmitted: boolean;
}

export function ToleranceGauge({
  evaluation,
  shownWeight,
  isCheapScaleActive,
  hasSubmitted,
}: ToleranceGaugeProps) {
  const { toleranceBand, order, status } = evaluation;
  const gaugeMax = Math.max(
    toleranceBand.maxWeight * 1.38,
    shownWeight + 6,
    1
  );
  const toPct = (grams: number) =>
    `${Math.min(100, Math.max(0, (grams / gaugeMax) * 100))}%`;

  const needleColor =
    status === BagWeightStatus.WithinTolerance
      ? 'bg-[#8fd18b]'
      : status === BagWeightStatus.Overweight
      ? 'bg-[#e2a048]'
      : 'bg-[#d8c4a6]';

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-[#ccb79a]">
        <span>0g</span>
        <span>
          Band {toleranceBand.minWeight}–{toleranceBand.maxWeight}g · Target {order.targetWeight}g
        </span>
        <span>{Math.round(gaugeMax)}g</span>
      </div>

      <div
        className="relative h-5 rounded-sm bg-[#1c1a17] border border-[#5a452d] overflow-hidden shadow-inner"
        role="img"
        aria-label={`Scale gauge at ${shownWeight} grams. Valid tolerance band is ${toleranceBand.minWeight} to ${toleranceBand.maxWeight} grams.`}
      >
        {/* Tolerance Band Zone */}
        <div
          className="absolute top-0 bottom-0 bg-[#4b6f47]/45 border-x border-[#88b982]"
          style={{
            left: toPct(toleranceBand.minWeight),
            width: `${Math.max(
              0,
              ((toleranceBand.maxWeight - toleranceBand.minWeight) / gaugeMax) *
                100
            )}%`,
          }}
        />

        {/* Exact Target Brass Tick */}
        <div
          className="absolute top-0 bottom-0 w-0.5 bg-[#f2d08a]"
          style={{ left: toPct(order.targetWeight) }}
        />

        {/* Current Weight Needle */}
        <div
          className={`absolute top-0 bottom-0 w-2 -ml-1 transition-all duration-150 ${needleColor}`}
          style={{ left: toPct(shownWeight) }}
        />
      </div>

      <div className="flex items-center justify-between text-xs text-[#cbb596]">
        <span>
          {status === BagWeightStatus.Underweight &&
            `Need +${evaluation.gramsToMinTolerance}g to reach tolerance.`}
          {status === BagWeightStatus.WithinTolerance &&
            'In tolerance — tap to adjust or submit when ready.'}
          {status === BagWeightStatus.Overweight &&
            `Over by ${evaluation.gramsOverMaxTolerance}g — excess wastes stock.`}
        </span>
        {isCheapScaleActive && !hasSubmitted && (
          <span className="font-mono text-[#e8b062] whitespace-nowrap shrink-0">
            ±3g drift
          </span>
        )}
      </div>
    </div>
  );
}
