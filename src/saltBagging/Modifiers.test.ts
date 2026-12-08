import assert from 'node:assert/strict';
import test from 'node:test';
import { BagWeightStatus, createSampleOrders } from './CustomerOrder.ts';
import { FulfillmentManager } from './FulfillmentManager.ts';
import {
  computeScaleDisplayReading,
  getModifierDefinition,
  MODIFIER_CATALOG,
  ModifierChannel,
  ModifierId,
} from './Modifiers.ts';
import { SaltBaggingController } from './SaltBaggingController.ts';
import { createDefaultSaltPool } from './SaltPiece.ts';

function makeSequenceRng(values: number[]): () => number {
  let idx = 0;
  return () => {
    const val = values[idx % values.length];
    idx += 1;
    return val;
  };
}

test('MODIFIER_CATALOG defines only Shaky Hands and Cheap Scale and rejects unknown modifiers', () => {
  const ids = Object.keys(MODIFIER_CATALOG);
  assert.deepEqual(ids.sort(), [ModifierId.CheapScale, ModifierId.ShakyHands]);

  assert.equal(
    getModifierDefinition(ModifierId.ShakyHands).channel,
    ModifierChannel.Input
  );
  assert.equal(
    getModifierDefinition(ModifierId.CheapScale).channel,
    ModifierChannel.Information
  );

  assert.throws(() =>
    getModifierDefinition('sticky_fingers' as ModifierId)
  );
});

test('Shaky Hands applies symmetric fumble and adjacent-slip input noise without ghost grams', () => {
  const pool = createDefaultSaltPool();
  // First roll 0.05 (< 0.16 fumble), second roll 0.25 (slip) + 0.9 (next neighbor),
  // third roll 0.05 (fumble on remove), fourth roll 0.25 (slip on remove) + 0.9,
  // remaining 0.99 (exact)
  const rng = makeSequenceRng([0.05, 0.25, 0.9, 0.05, 0.25, 0.9, 0.99]);
  const controller = new SaltBaggingController(
    pool,
    { shakyHands: true },
    null,
    null,
    rng
  );

  // 1. Add fumble -> no piece moved, runningWeight stays 0
  const addFumble = controller.addPieceToBag('chunk-1');
  assert.equal(addFumble.ok, false);
  if (!addFumble.ok) {
    assert.equal(addFumble.fumbled, true);
  }
  assert.equal(controller.getRunningWeight(), 0);
  assert.equal(controller.getBag().length, 0);

  // 2. Add slip on chunk-1 -> slips to adjacent chunk-2 (18g)
  const addSlip = controller.addPieceToBag('chunk-1');
  assert.equal(addSlip.ok, true);
  if (addSlip.ok) {
    assert.equal(addSlip.inputOutcome, 'slipped');
    assert.equal(addSlip.intendedPieceId, 'chunk-1');
    assert.equal(addSlip.piece.id, 'chunk-2');
    assert.equal(controller.getRunningWeight(), 18);
  }

  // Add cube-1 (10g) cleanly with exact roll
  // Reset controller with exact RNG for placing two pieces cleanly, then test symmetric remove noise
  const removeRng = makeSequenceRng([0.99, 0.99, 0.05, 0.25, 0.9, 0.99]);
  const remController = new SaltBaggingController(
    createDefaultSaltPool(),
    { shakyHands: true },
    null,
    null,
    removeRng
  );

  remController.addPieceToBag('chunk-1'); // 25g (0.99 exact)
  remController.addPieceToBag('cube-1');  // 10g (0.99 exact) -> 35g
  assert.equal(remController.getRunningWeight(), 35);

  // 3. Remove fumble -> no piece removed, runningWeight stays 35
  const remFumble = remController.removePieceFromBag('chunk-1');
  assert.equal(remFumble.ok, false);
  if (!remFumble.ok) {
    assert.equal(remFumble.fumbled, true);
  }
  assert.equal(remController.getRunningWeight(), 35);

  // 4. Remove slip on chunk-1 -> slips to adjacent cube-1 (10g), restores 25g exactly
  const remSlip = remController.removePieceFromBag('chunk-1');
  assert.equal(remSlip.ok, true);
  if (remSlip.ok) {
    assert.equal(remSlip.inputOutcome, 'slipped');
    assert.equal(remSlip.piece.id, 'cube-1');
    assert.equal(remController.getRunningWeight(), 25);
  }

  // 5. Remove remaining chunk-1 -> exact 0g
  const remLast = remController.removePieceFromBag('chunk-1');
  assert.equal(remLast.ok, true);
  assert.equal(remController.getRunningWeight(), 0);
  assert.equal(remController.getBag().length, 0);
});

test('Shaky Hands preserves zero ghost grams across 200 randomized add/remove operations', () => {
  let seed = 42;
  const deterministicRng = () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };

  const controller = new SaltBaggingController(
    createDefaultSaltPool(),
    { shakyHands: true },
    null,
    null,
    deterministicRng
  );

  for (let i = 0; i < 200; i++) {
    const pool = controller.getPool();
    const bag = controller.getBag();
    if (pool.length > 0 && (bag.length === 0 || deterministicRng() < 0.55)) {
      const target = pool[Math.floor(deterministicRng() * pool.length)];
      controller.addPieceToBag(target.id);
    } else if (bag.length > 0) {
      const target = bag[Math.floor(deterministicRng() * bag.length)];
      controller.removePieceFromBag(target.id);
    }

    const expectedWeight = controller
      .getBag()
      .reduce((sum, p) => sum + p.weight, 0);
    assert.equal(controller.getRunningWeight(), expectedWeight);
    controller.verifyInvariants();
  }

  // Empty remaining bag and confirm 0g
  while (controller.getBag().length > 0) {
    controller.removePieceFromBag(controller.getBag()[0].id);
  }
  assert.equal(controller.getRunningWeight(), 0);
});

test('Cheap Scale adds display noise without altering actual bag weight or FulfillmentManager settlement', () => {
  const order = createSampleOrders()[0]; // target 30g ±10% [27..33], fixedSalePrice 24, 1/g
  const fulfillment = new FulfillmentManager({
    inventoryByGoodId: { coarse_sea_salt: 100 },
  });

  // RNG 0.0 picks -3g offset from [-3, -2, -1, 1, 2, 3]
  const controller = new SaltBaggingController(
    createDefaultSaltPool(),
    { cheapScale: true },
    order,
    fulfillment,
    () => 0.0
  );

  // Empty scale stays 0g
  assert.equal(controller.getDisplayedWeight(), 0);

  // Add 25g + 10g = 35g actual (Overweight: > 33g)
  controller.addPieceToBag('chunk-1'); // 25g
  controller.addPieceToBag('cube-1');  // 10g -> actual 35g

  assert.equal(controller.getRunningWeight(), 35);
  assert.equal(controller.getBagStatus(), BagWeightStatus.Overweight);

  // Cheap Scale displays 35 - 3 = 32g (appears WithinTolerance on display!)
  assert.equal(controller.getDisplayedWeight(), 32);
  assert.equal(controller.getScaleReading().isNoisy, true);
  assert.equal(
    controller.getDisplayedOrderEvaluation()?.status,
    BagWeightStatus.WithinTolerance
  );

  // Manual submit MUST settle actual 35g and actual wasOverfilled=true, NOT displayed 32g!
  const submit = controller.submitBag();
  assert.equal(submit.ok, true);
  if (submit.ok) {
    assert.equal(submit.result.finalWeight, 35);
    assert.equal(submit.result.wasOverfilled, true);
  }

  assert.equal(fulfillment.getInventory('coarse_sea_salt'), 65); // 100 - 35
  assert.equal(fulfillment.getRevenue(), 24);
  assert.equal(fulfillment.getReceipts()[0].finalWeight, 35);
  assert.equal(fulfillment.getReceipts()[0].wasOverfilled, true);

  // Pure helper verification when modifier is null
  assert.deepEqual(computeScaleDisplayReading(35, null), {
    displayedWeight: 35,
    noiseOffset: 0,
    isNoisy: false,
  });
});
