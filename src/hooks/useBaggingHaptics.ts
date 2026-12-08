import { useCallback, useEffect, useRef } from 'react';
import { BagWeightStatus } from '../saltBagging/CustomerOrder.ts';

export type BaggingHapticEvent =
  | 'pieceLand'
  | 'toleranceLand'
  | 'submitSuccess'
  | 'remove'
  | 'inspect'
  | 'error';

export const BAGGING_HAPTIC_PATTERNS: Record<BaggingHapticEvent, number | number[]> = {
  pieceLand: [14],
  toleranceLand: [14, 24, 18],
  submitSuccess: [18, 30, 26],
  remove: 10,
  inspect: 8,
  error: [24, 20, 24],
};

export interface NavigatorLike {
  vibrate?: (pattern: VibratePattern) => boolean;
}

export function triggerNavigatorVibrate(
  pattern: VibratePattern,
  enabled = true,
  nav: NavigatorLike | undefined = typeof navigator !== 'undefined'
    ? navigator
    : undefined
): boolean {
  if (!enabled || !nav || typeof nav.vibrate !== 'function') {
    return false;
  }
  try {
    return Boolean(nav.vibrate(pattern));
  } catch {
    return false;
  }
}

export interface BaggingHapticSnapshot {
  bagCount: number;
  bagStatus: BagWeightStatus | null;
  hasSubmitted: boolean;
  submissionSucceeded: boolean;
}

/**
 * Pure transition evaluator that determines whether a haptic vibration event
 * should fire when bag contents or submission state change.
 */
export function resolveBaggingHapticTransition(
  prev: BaggingHapticSnapshot,
  next: BaggingHapticSnapshot
): BaggingHapticEvent | null {
  if (!prev.hasSubmitted && next.hasSubmitted && next.submissionSucceeded) {
    return 'submitSuccess';
  }

  if (!next.hasSubmitted && next.bagCount > prev.bagCount) {
    if (
      next.bagStatus === BagWeightStatus.WithinTolerance &&
      prev.bagStatus !== BagWeightStatus.WithinTolerance
    ) {
      return 'toleranceLand';
    }
    return 'pieceLand';
  }

  return null;
}

export interface UseBaggingHapticsOptions {
  enabled?: boolean;
  bagCount: number;
  bagStatus: BagWeightStatus | null;
  hasSubmitted: boolean;
  submissionSucceeded: boolean;
}

export interface UseBaggingHapticsResult {
  isSupported: boolean;
  triggerHaptic: (event: BaggingHapticEvent) => boolean;
}

/**
 * React hook that triggers mobile Navigator.vibrate patterns when salt pieces
 * land in the baggie or when a bag submission succeeds, and exposes imperative
 * helpers for auxiliary interactions (inspect, remove, error).
 */
export function useBaggingHaptics({
  enabled = true,
  bagCount,
  bagStatus,
  hasSubmitted,
  submissionSucceeded,
}: UseBaggingHapticsOptions): UseBaggingHapticsResult {
  const isSupported =
    typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function';

  const prevSnapshotRef = useRef<BaggingHapticSnapshot>({
    bagCount,
    bagStatus,
    hasSubmitted,
    submissionSucceeded,
  });

  const triggerHaptic = useCallback(
    (event: BaggingHapticEvent): boolean => {
      return triggerNavigatorVibrate(BAGGING_HAPTIC_PATTERNS[event], enabled);
    },
    [enabled]
  );

  useEffect(() => {
    const nextSnapshot: BaggingHapticSnapshot = {
      bagCount,
      bagStatus,
      hasSubmitted,
      submissionSucceeded,
    };
    const event = resolveBaggingHapticTransition(
      prevSnapshotRef.current,
      nextSnapshot
    );
    prevSnapshotRef.current = nextSnapshot;

    if (event) {
      triggerHaptic(event);
    }
  }, [bagCount, bagStatus, hasSubmitted, submissionSucceeded, triggerHaptic]);

  return {
    isSupported,
    triggerHaptic,
  };
}
