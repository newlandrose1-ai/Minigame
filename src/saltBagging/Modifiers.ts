export enum ModifierId {
  ShakyHands = 'shaky_hands',
  CheapScale = 'cheap_scale',
}

export enum ModifierChannel {
  Input = 'input',
  Information = 'information',
}

export interface ShakyHandsModifier {
  readonly id: ModifierId.ShakyHands;
  readonly name: string;
  readonly channel: ModifierChannel.Input;
  readonly description: string;
  readonly fumbleProbability: number;
  readonly slipProbability: number;
}

export interface CheapScaleModifier {
  readonly id: ModifierId.CheapScale;
  readonly name: string;
  readonly channel: ModifierChannel.Information;
  readonly description: string;
  readonly maxNoiseGrams: number;
}

export type Modifier = ShakyHandsModifier | CheapScaleModifier;

export const MODIFIER_CATALOG: Readonly<Record<ModifierId, Modifier>> = {
  [ModifierId.ShakyHands]: {
    id: ModifierId.ShakyHands,
    name: 'Shaky Hands',
    channel: ModifierChannel.Input,
    description:
      'Input noise: may fumble or slip to an adjacent piece symmetrically on add and remove, without changing piece weights.',
    fumbleProbability: 0.16,
    slipProbability: 0.24,
  },
  [ModifierId.CheapScale]: {
    id: ModifierId.CheapScale,
    name: 'Cheap Scale',
    channel: ModifierChannel.Information,
    description:
      'Information noise: displays an uncalibrated weight reading (±3g drift) without altering actual bag weight or settlement.',
    maxNoiseGrams: 3,
  },
};

export function getModifierDefinition(id: ModifierId): Modifier {
  const mod = MODIFIER_CATALOG[id];
  if (!mod) {
    throw new Error(`Unknown modifier "${String(id)}". Only Shaky Hands and Cheap Scale are supported.`);
  }
  return mod;
}

export type InputNoiseResolution =
  | {
      readonly outcome: 'exact';
      readonly resolvedPieceId: string;
    }
  | {
      readonly outcome: 'slipped';
      readonly resolvedPieceId: string;
      readonly intendedPieceId: string;
    }
  | {
      readonly outcome: 'fumbled';
      readonly resolvedPieceId: null;
      readonly intendedPieceId: string;
    };

/**
 * Symmetric input noise resolver for Shaky Hands.
 * Applies identically to both add (poolOrder) and remove (bagOrder) actions
 * and can only select an existing discrete piece ID or fumble (no-op).
 */
export function resolveSymmetricInputNoise(
  intendedPieceId: string,
  candidateOrder: readonly string[],
  modifier: ShakyHandsModifier | null,
  rng: () => number = Math.random
): InputNoiseResolution {
  if (!modifier) {
    return {
      outcome: 'exact',
      resolvedPieceId: intendedPieceId,
    };
  }

  const intendedIndex = candidateOrder.indexOf(intendedPieceId);
  if (intendedIndex === -1) {
    return {
      outcome: 'exact',
      resolvedPieceId: intendedPieceId,
    };
  }

  const roll = rng();
  if (roll < modifier.fumbleProbability) {
    return {
      outcome: 'fumbled',
      resolvedPieceId: null,
      intendedPieceId,
    };
  }

  if (
    roll < modifier.fumbleProbability + modifier.slipProbability &&
    candidateOrder.length > 1
  ) {
    const preferNext = rng() >= 0.5;
    let neighborIndex: number;
    if (intendedIndex === 0) {
      neighborIndex = 1;
    } else if (intendedIndex === candidateOrder.length - 1) {
      neighborIndex = candidateOrder.length - 2;
    } else {
      neighborIndex = preferNext ? intendedIndex + 1 : intendedIndex - 1;
    }

    return {
      outcome: 'slipped',
      resolvedPieceId: candidateOrder[neighborIndex],
      intendedPieceId,
    };
  }

  return {
    outcome: 'exact',
    resolvedPieceId: intendedPieceId,
  };
}

export interface ScaleDisplayReading {
  readonly displayedWeight: number;
  readonly noiseOffset: number;
  readonly isNoisy: boolean;
}

/**
 * Pure information-layer noise for Cheap Scale.
 * Computes a noisy display weight without ever modifying actual bag weight.
 */
export function computeScaleDisplayReading(
  actualWeight: number,
  modifier: CheapScaleModifier | null,
  rng: () => number = Math.random
): ScaleDisplayReading {
  if (!modifier || actualWeight <= 0 || modifier.maxNoiseGrams <= 0) {
    return {
      displayedWeight: actualWeight,
      noiseOffset: 0,
      isNoisy: false,
    };
  }

  const offsets: number[] = [];
  for (let d = -modifier.maxNoiseGrams; d <= modifier.maxNoiseGrams; d++) {
    if (d !== 0) {
      offsets.push(d);
    }
  }

  const rawIndex = Math.floor(rng() * offsets.length);
  const clampedIndex = Math.max(0, Math.min(offsets.length - 1, rawIndex));
  const rawOffset = offsets[clampedIndex];
  const displayedWeight = Math.max(0, actualWeight + rawOffset);

  return {
    displayedWeight,
    noiseOffset: displayedWeight - actualWeight,
    isNoisy: true,
  };
}
