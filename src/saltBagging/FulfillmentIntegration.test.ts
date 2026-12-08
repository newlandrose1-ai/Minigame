import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BagWeightStatus,
  createCustomerOrder,
  createSampleOrders,
} from './CustomerOrder.ts';
import {
  FulfillmentManager,
  FulfillmentSettlementResult,
} from './FulfillmentManager.ts';
import { SaltBaggingController } from './SaltBaggingController.ts';
import { createDefaultSaltPool } from './SaltPiece.ts';

test('Selecting discrete pool pieces, adding selected piece, and removing restores exact weight', () => {
  const order = createSampleOrders()[0]; // 30g ±10% [27..33]
  const controller = new SaltBaggingController(createDefaultSaltPool(), {}, order);

  assert.equal(controller.getSelectedPoolPieceId(), null);
  assert.equal(controller.addSelectedPieceToBag().ok, false);

  assert.equal(controller.selectPoolPiece('chunk-1'), true);
  assert.equal(controller.getSelectedPoolPieceId(), 'chunk-1');
  const add1 = controller.addSelectedPieceToBag();
  assert.equal(add1.ok, true);
  assert.equal(controller.getRunningWeight(), 25);
  assert.equal(controller.getSelectedPoolPieceId(), null);

  assert.equal(controller.selectPoolPiece('chunk-1'), false);

  assert.equal(controller.selectPoolPiece('crystal-1'), true);
  assert.equal(controller.addSelectedPieceToBag().ok, true);
  assert.equal(controller.getRunningWeight(), 28);
  assert.equal(controller.getBagStatus(), BagWeightStatus.WithinTolerance);
  assert.equal(controller.getHasSubmitted(), false);

  assert.equal(controller.removePieceFromBag('crystal-1').ok, true);
  assert.equal(controller.getRunningWeight(), 25);
  assert.equal(controller.selectPoolPiece('cube-3'), true);
  assert.equal(controller.addSelectedPieceToBag().ok, true);
  assert.equal(controller.getRunningWeight(), 31);
});

test('Manual submit invokes FulfillmentManager.ProcessCompletedBag exactly once and defers trust calculation', () => {
  const order = createSampleOrders()[0]; // coarse_sea_salt, 30g ±10%, price 24, 1/g
  const fulfillment = new FulfillmentManager({
    inventoryByGoodId: { coarse_sea_salt: 120 },
    initialRevenue: 100,
  });

  let callCount = 0;
  const spyPort = {
    canStartOrder: fulfillment.canStartOrder.bind(fulfillment),
    ProcessCompletedBag(
      reportedOrder: typeof order,
      finalWeight: number,
      wasOverfilled: boolean
    ): FulfillmentSettlementResult {
      callCount += 1;
      return fulfillment.ProcessCompletedBag(reportedOrder, finalWeight, wasOverfilled);
    },
  };

  const controller = new SaltBaggingController(
    createDefaultSaltPool(),
    {},
    order,
    spyPort
  );

  // Minigame interaction does NOT mutate fulfillment before manual submit
  controller.selectPoolPiece('chunk-1'); // 25g
  controller.addSelectedPieceToBag();
  controller.selectPoolPiece('cube-3'); // 6g -> 31g (WithinTolerance)
  controller.addSelectedPieceToBag();

  assert.equal(callCount, 0);
  assert.equal(fulfillment.getInventory('coarse_sea_salt'), 120);
  assert.equal(fulfillment.getRevenue(), 100);

  // Explicit manual submit
  const submitRes = controller.submitBag();
  assert.equal(submitRes.ok, true);
  assert.equal(callCount, 1);
  assert.equal(fulfillment.getInventory('coarse_sea_salt'), 89); // 120 - 31
  assert.equal(fulfillment.getRevenue(), 124); // 100 + 24

  const receipt = fulfillment.getReceipts()[0];
  assert.equal(receipt.trustSettlementStatus, 'deferred');
  assert.equal(receipt.excessIngredientConsumed, 1); // 31 - 30 = 1 unit

  // Second submit blocked by controller AND FulfillmentManager idempotency guard
  assert.equal(controller.submitBag().ok, false);
  assert.equal(callCount, 1);

  const dupDirect = fulfillment.ProcessCompletedBag(order, 31, false);
  assert.equal(dupDirect.ok, false);
  if (!dupDirect.ok) {
    assert.equal(dupDirect.alreadyProcessed, true);
  }
});

test('Overfill deducts excess ingredient scaled to finalWeight while revenue stays fixed at order price', () => {
  const order = createSampleOrders()[1]; // brining_salt, target 45g ±8% [41.4..48.6], price 38, 1.2/g
  const fulfillment = new FulfillmentManager({
    inventoryByGoodId: { brining_salt: 200 },
  });

  const controller = new SaltBaggingController(
    createDefaultSaltPool(),
    {},
    order,
    fulfillment
  );

  controller.addPieceToBag('chunk-1'); // 25
  controller.addPieceToBag('chunk-2'); // 18 -> 43
  controller.addPieceToBag('cube-1');  // 10 -> 53g (Overweight: > 48.6g)
  assert.equal(controller.getBagStatus(), BagWeightStatus.Overweight);

  const submitRes = controller.submitBag();
  assert.equal(submitRes.ok, true);
  if (submitRes.ok) {
    assert.equal(submitRes.result.finalWeight, 53);
    assert.equal(submitRes.result.wasOverfilled, true);
  }

  // 53 * 1.2 = 63.6 units consumed (45*1.2=54 target + 9.6 excess); revenue fixed at 38
  assert.equal(fulfillment.getInventory('brining_salt'), 136.4);
  assert.equal(fulfillment.getRevenue(), 38);
  const receipt = fulfillment.getReceipts()[0];
  assert.equal(receipt.targetIngredientAmount, 54);
  assert.equal(receipt.ingredientConsumed, 63.6);
  assert.equal(receipt.excessIngredientConsumed, 9.6);
  assert.equal(receipt.fixedSalePrice, 38);
  assert.equal(receipt.revenueEarned, 38);
  assert.equal(receipt.trustSettlementStatus, 'deferred');
});

test('Pre-start inventory validation blocks ghost states before minigame interaction begins', () => {
  const fulfillment = new FulfillmentManager({
    inventoryByGoodId: { custom_smoked_salt: 25 },
  });

  const orderInsufficient = createCustomerOrder({
    id: 'ord-insufficient',
    customerId: 'cust-1',
    customerName: 'Aria',
    goodId: 'custom_smoked_salt',
    goodName: 'Smoked Salt',
    targetWeight: 30,
    tolerancePercent: 10,
    fixedSalePrice: 40,
    ingredientPerGram: 1,
  });

  // Direct canStartOrder fails
  const canStart = fulfillment.canStartOrder(orderInsufficient);
  assert.equal(canStart.ok, false);

  // Controller initialized with insufficient inventory enters blocked state before bagging starts
  const blockedController = new SaltBaggingController(
    createDefaultSaltPool(),
    {},
    orderInsufficient,
    fulfillment
  );

  assert.ok(blockedController.getSessionBlockedReason());
  assert.equal(blockedController.selectPoolPiece('chunk-1'), false);
  assert.equal(blockedController.addPieceToBag('chunk-1').ok, false);
  assert.equal(blockedController.submitBag().ok, false);
  assert.equal(fulfillment.getInventory('custom_smoked_salt'), 25);
  assert.equal(fulfillment.getRevenue(), 0);

  // Pool larger than available inventory is also blocked unless inventory-backed
  const orderSmall = createCustomerOrder({
    id: 'ord-small',
    customerId: 'cust-1',
    customerName: 'Aria',
    goodId: 'custom_smoked_salt',
    goodName: 'Smoked Salt',
    targetWeight: 20,
    tolerancePercent: 10,
    fixedSalePrice: 30,
    ingredientPerGram: 1,
  });

  // Unbacked 73g pool > 25 inventory -> blocked before start
  const unbacked = fulfillment.canStartOrder(orderSmall, createDefaultSaltPool());
  assert.equal(unbacked.ok, false);

  // Inventory-backed pool <= 25g -> valid and safe from ghost state
  const backedPool = fulfillment.buildInventoryBackedPool(
    orderSmall,
    createDefaultSaltPool()
  );
  const backedCheck = fulfillment.canStartOrder(orderSmall, backedPool);
  assert.equal(backedCheck.ok, true);
});
