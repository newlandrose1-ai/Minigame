import assert from 'node:assert/strict';
import test from 'node:test';
import { BagWeightStatus } from '../saltBagging/CustomerOrder.ts';
import {
  BAGGING_HAPTIC_PATTERNS,
  resolveBaggingHapticTransition,
  triggerNavigatorVibrate,
} from './useBaggingHaptics.ts';

test('triggerNavigatorVibrate calls navigator.vibrate with expected patterns and respects guards', () => {
  const calls: VibratePattern[] = [];
  const mockNav = {
    vibrate(pattern: VibratePattern) {
      calls.push(pattern);
      return true;
    },
  };

  assert.equal(
    triggerNavigatorVibrate(BAGGING_HAPTIC_PATTERNS.pieceLand, true, mockNav),
    true
  );
  assert.equal(
    triggerNavigatorVibrate(BAGGING_HAPTIC_PATTERNS.submitSuccess, true, mockNav),
    true
  );
  assert.deepEqual(calls, [
    BAGGING_HAPTIC_PATTERNS.pieceLand,
    BAGGING_HAPTIC_PATTERNS.submitSuccess,
  ]);

  // Disabled does not call vibrate
  assert.equal(
    triggerNavigatorVibrate(BAGGING_HAPTIC_PATTERNS.pieceLand, false, mockNav),
    false
  );
  assert.equal(calls.length, 2);

  // Missing or throwing navigator fails safely
  assert.equal(
    triggerNavigatorVibrate(BAGGING_HAPTIC_PATTERNS.pieceLand, true, {}),
    false
  );
  assert.equal(
    triggerNavigatorVibrate(BAGGING_HAPTIC_PATTERNS.pieceLand, true, {
      vibrate() {
        throw new Error('Blocked');
      },
    }),
    false
  );
});

test('resolveBaggingHapticTransition triggers pieceLand and toleranceLand when pieces enter baggie', () => {
  const initial = {
    bagCount: 0,
    bagStatus: BagWeightStatus.Underweight,
    hasSubmitted: false,
    submissionSucceeded: false,
  };

  const afterFirstPiece = {
    bagCount: 1,
    bagStatus: BagWeightStatus.Underweight,
    hasSubmitted: false,
    submissionSucceeded: false,
  };
  assert.equal(
    resolveBaggingHapticTransition(initial, afterFirstPiece),
    'pieceLand'
  );

  const afterTolerancePiece = {
    bagCount: 2,
    bagStatus: BagWeightStatus.WithinTolerance,
    hasSubmitted: false,
    submissionSucceeded: false,
  };
  assert.equal(
    resolveBaggingHapticTransition(afterFirstPiece, afterTolerancePiece),
    'toleranceLand'
  );

  // Removing a piece should not fire a landing transition
  assert.equal(
    resolveBaggingHapticTransition(afterTolerancePiece, afterFirstPiece),
    null
  );
});

test('resolveBaggingHapticTransition triggers submitSuccess only when submission transitions to succeeded', () => {
  const beforeSubmit = {
    bagCount: 2,
    bagStatus: BagWeightStatus.WithinTolerance,
    hasSubmitted: false,
    submissionSucceeded: false,
  };

  const afterSuccess = {
    bagCount: 2,
    bagStatus: BagWeightStatus.WithinTolerance,
    hasSubmitted: true,
    submissionSucceeded: true,
  };
  assert.equal(
    resolveBaggingHapticTransition(beforeSubmit, afterSuccess),
    'submitSuccess'
  );

  // Rejected or failed submission does not fire submitSuccess
  const afterRejected = {
    bagCount: 2,
    bagStatus: BagWeightStatus.WithinTolerance,
    hasSubmitted: true,
    submissionSucceeded: false,
  };
  assert.equal(
    resolveBaggingHapticTransition(beforeSubmit, afterRejected),
    null
  );

  // Resetting to next order does not fire submitSuccess or pieceLand
  assert.equal(
    resolveBaggingHapticTransition(afterSuccess, {
      bagCount: 0,
      bagStatus: BagWeightStatus.Underweight,
      hasSubmitted: false,
      submissionSucceeded: false,
    }),
    null
  );
});
