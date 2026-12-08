import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BagWeightStatus,
  calculateToleranceBand,
  classifyBagWeight,
  createCustomerOrder,
  createSampleOrders,
  evaluateBagAgainstOrder,
} from './CustomerOrder.ts';
import { SaltBaggingController } from './SaltBaggingController.ts';
import { createDefaultSaltPool, createSaltPiece, SaltPieceType } from './SaltPiece.ts';

test('calculateToleranceBand computes exact min, max, and margin without float drift', () => {
  const band30 = calculateToleranceBand(30, 10);
  assert.equal(band30.targetWeight, 30);
  assert.equal(band30.tolerancePercent, 10);
  assert.equal(band30.toleranceMargin, 3);
  assert.equal(band30.minWeight, 27);
  assert.equal(band30.maxWeight, 33);

  const band45 = calculateToleranceBand(45, 8);
  assert.equal(band45.toleranceMargin, 3.6);
  assert.equal(band45.minWeight, 41.4);
  assert.equal(band45.maxWeight, 48.6);

  const zeroTol = calculateToleranceBand(20, 0);
  assert.equal(zeroTol.minWeight, 20);
  assert.equal(zeroTol.maxWeight, 20);
});

test('classifyBagWeight accurately distinguishes Underweight, WithinTolerance, and Overweight', () => {
  const band = calculateToleranceBand(30, 10); // [27, 33]

  assert.equal(classifyBagWeight(0, band), BagWeightStatus.Underweight);
  assert.equal(classifyBagWeight(26, band), BagWeightStatus.Underweight);
  assert.equal(classifyBagWeight(27, band), BagWeightStatus.WithinTolerance);
  assert.equal(classifyBagWeight(30, band), BagWeightStatus.WithinTolerance);
  assert.equal(classifyBagWeight(33, band), BagWeightStatus.WithinTolerance);
  assert.equal(classifyBagWeight(34, band), BagWeightStatus.Overweight);
});

test('Entering tolerance does not auto-submit and allows continued add/remove', () => {
  const order = createSampleOrders()[0]; // target 30g, ±10% => 27g..33g
  const controller = new SaltBaggingController(createDefaultSaltPool(), {}, order);

  // Add 25g -> Underweight
  controller.addPieceToBag('chunk-1'); // 25g
  assert.equal(controller.getBagStatus(), BagWeightStatus.Underweight);
  assert.equal(controller.getHasSubmitted(), false);

  // Add 3g -> 28g -> WithinTolerance
  controller.addPieceToBag('crystal-1'); // +3g = 28g
  assert.equal(controller.getRunningWeight(), 28);
  assert.equal(controller.getBagStatus(), BagWeightStatus.WithinTolerance);
  // Must NOT auto-submit!
  assert.equal(controller.getHasSubmitted(), false);
  assert.equal(controller.getLastSubmission(), null);

  // Player can keep adding pieces while inside tolerance -> push to Overweight
  const addCube = controller.addPieceToBag('cube-2'); // +8g = 36g
  assert.equal(addCube.ok, true);
  assert.equal(controller.getRunningWeight(), 36);
  assert.equal(controller.getBagStatus(), BagWeightStatus.Overweight);
  assert.equal(controller.getHasSubmitted(), false);

  // Player can remove pieces back into tolerance and even down to underweight
  const remCrystal = controller.removePieceFromBag('crystal-1'); // -3g = 33g
  assert.equal(remCrystal.ok, true);
  assert.equal(controller.getRunningWeight(), 33);
  assert.equal(controller.getBagStatus(), BagWeightStatus.WithinTolerance);

  const remCube = controller.removePieceFromBag('cube-2'); // -8g = 25g
  assert.equal(remCube.ok, true);
  assert.equal(controller.getRunningWeight(), 25);
  assert.equal(controller.getBagStatus(), BagWeightStatus.Underweight);

  // Re-enter exact target weight 30g -> still manual submit
  controller.addPieceToBag('crystal-1'); // +3g = 28g
  controller.addPieceToBag('crystal-2'); // +2g = 30g
  assert.equal(controller.getRunningWeight(), 30);
  assert.equal(controller.getBagStatus(), BagWeightStatus.WithinTolerance);
  assert.equal(controller.getHasSubmitted(), false);

  // Manual submit completes the bag
  const submit = controller.submitBag();
  assert.equal(submit.ok, true);
  if (submit.ok) {
    assert.equal(submit.result.finalWeight, 30);
    assert.equal(submit.result.bagStatus, BagWeightStatus.WithinTolerance);
    assert.equal(submit.result.isWithinTolerance, true);
    assert.equal(submit.result.wasOverfilled, false);
    assert.equal(submit.result.orderId, order.id);
  }
});

test('Order evaluation computes ingredient usage scaling and fixed sale price info', () => {
  const order = createCustomerOrder({
    id: 'ord-eval',
    customerId: 'c-1',
    customerName: 'Test Customer',
    goodId: 'salt',
    goodName: 'Salt',
    targetWeight: 20,
    tolerancePercent: 10, // 18g..22g
    fixedSalePrice: 50,
    ingredientPerGram: 1.5,
  });

  const evalOver = evaluateBagAgainstOrder(order, 24);
  assert.equal(evalOver.status, BagWeightStatus.Overweight);
  assert.equal(evalOver.deltaFromTarget, 4);
  assert.equal(evalOver.gramsToMinTolerance, 0);
  assert.equal(evalOver.gramsOverMaxTolerance, 2);
  assert.equal(evalOver.targetIngredientAmount, 30);
  assert.equal(evalOver.currentIngredientAmount, 36);
  assert.equal(evalOver.excessIngredientAboveTarget, 6);
  assert.equal(evalOver.fixedSalePrice, 50);

  const controller = new SaltBaggingController(
    [
      createSaltPiece({ id: 'p1', type: SaltPieceType.Chunk, weight: 24 }),
    ],
    {},
    order
  );
  controller.addPieceToBag('p1');
  const submit = controller.submitBag();
  assert.equal(submit.ok, true);
  if (submit.ok) {
    assert.equal(submit.result.bagStatus, BagWeightStatus.Overweight);
    assert.equal(submit.result.isWithinTolerance, false);
    assert.equal(submit.result.wasOverfilled, true);
  }
});
