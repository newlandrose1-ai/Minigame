import assert from 'node:assert/strict';
import test from 'node:test';
import { SaltBaggingController } from './SaltBaggingController.ts';
import {
  createDefaultSaltPool,
  createSaltPiece,
  SaltPieceType,
} from './SaltPiece.ts';

test('SaltPiece validates discrete whole-gram weights and types', () => {
  const chunk = createSaltPiece({ id: 'c1', type: SaltPieceType.Chunk, weight: 20 });
  assert.equal(chunk.id, 'c1');
  assert.equal(chunk.type, SaltPieceType.Chunk);
  assert.equal(chunk.weight, 20);
  assert.equal(chunk.inPool, true);

  assert.throws(() =>
    createSaltPiece({ id: 'bad-frac', type: SaltPieceType.Crystal, weight: 2.5 })
  );
  assert.throws(() =>
    createSaltPiece({ id: 'bad-zero', type: SaltPieceType.Cube, weight: 0 })
  );
  assert.throws(() =>
    createSaltPiece({ id: 'bad-neg', type: SaltPieceType.Chunk, weight: -4 })
  );
});

test('Adding a piece increases running weight by exact piece weight and updates inPool', () => {
  const controller = new SaltBaggingController(createDefaultSaltPool());
  assert.equal(controller.getRunningWeight(), 0);

  const res1 = controller.addPieceToBag('chunk-1');
  assert.equal(res1.ok, true);
  assert.equal(controller.getRunningWeight(), 25);
  assert.equal(controller.getBag().length, 1);
  assert.equal(controller.getBag()[0].inPool, false);
  assert.equal(controller.getPool().some((p) => p.id === 'chunk-1'), false);

  const res2 = controller.addPieceToBag('crystal-2');
  assert.equal(res2.ok, true);
  assert.equal(controller.getRunningWeight(), 27);
  assert.equal(controller.getBag().length, 2);
});

test('Removing a piece restores running weight exactly with zero ghost grams', () => {
  const controller = new SaltBaggingController(createDefaultSaltPool());

  controller.addPieceToBag('chunk-2'); // 18g
  controller.addPieceToBag('cube-1');  // 10g
  controller.addPieceToBag('crystal-1'); // 3g
  assert.equal(controller.getRunningWeight(), 31);

  const remCube = controller.removePieceFromBag('cube-1');
  assert.equal(remCube.ok, true);
  assert.equal(controller.getRunningWeight(), 21);

  const remChunk = controller.removePieceFromBag('chunk-2');
  assert.equal(remChunk.ok, true);
  assert.equal(controller.getRunningWeight(), 3);

  const remCrystal = controller.removePieceFromBag('crystal-1');
  assert.equal(remCrystal.ok, true);
  assert.equal(controller.getRunningWeight(), 0);
  assert.equal(controller.getBag().length, 0);
  assert.equal(controller.getPool().length, 8);
  assert.ok(controller.getPool().every((p) => p.inPool === true));
});

test('Repeated add/remove cycles keep pool, bag, and running weight consistent', () => {
  const pieces = createDefaultSaltPool();
  const controller = new SaltBaggingController(pieces);

  for (let i = 0; i < 20; i++) {
    for (const p of pieces) {
      const addRes = controller.addPieceToBag(p.id);
      assert.equal(addRes.ok, true);
    }
    assert.equal(controller.getRunningWeight(), 73);
    assert.equal(controller.getPool().length, 0);
    assert.equal(controller.getBag().length, pieces.length);

    for (const p of [...pieces].reverse()) {
      const remRes = controller.removePieceFromBag(p.id);
      assert.equal(remRes.ok, true);
    }
    assert.equal(controller.getRunningWeight(), 0);
    assert.equal(controller.getBag().length, 0);
    assert.equal(controller.getPool().length, pieces.length);
  }
});

test('Prevents duplicate adds, invalid removals, fractional additions, and pours', () => {
  const controller = new SaltBaggingController(createDefaultSaltPool());

  assert.equal(controller.addPieceToBag('cube-2').ok, true);
  const dupAdd = controller.addPieceToBag('cube-2');
  assert.equal(dupAdd.ok, false);
  assert.equal(controller.getRunningWeight(), 8);

  const invalidRemove = controller.removePieceFromBag('cube-1');
  assert.equal(invalidRemove.ok, false);
  assert.equal(controller.getRunningWeight(), 8);

  const pourAttempt = controller.rejectPourOrFractionalAction(0.5);
  assert.equal(pourAttempt.ok, false);
  assert.equal(controller.getRunningWeight(), 8);
});

test('Manual submit path returns final weight and locks further bag changes', () => {
  const controller = new SaltBaggingController(createDefaultSaltPool());
  controller.addPieceToBag('chunk-1'); // 25g
  controller.addPieceToBag('cube-3');  // 6g

  assert.equal(controller.getHasSubmitted(), false);

  const submitRes = controller.submitBag();
  assert.equal(submitRes.ok, true);
  if (submitRes.ok) {
    assert.equal(submitRes.result.finalWeight, 31);
    assert.equal(submitRes.result.pieceCount, 2);
    assert.deepEqual(submitRes.result.pieceIds, ['chunk-1', 'cube-3']);
  }

  assert.equal(controller.getHasSubmitted(), true);
  assert.equal(controller.addPieceToBag('crystal-3').ok, false);
  assert.equal(controller.removePieceFromBag('chunk-1').ok, false);
  assert.equal(controller.submitBag().ok, false);

  controller.reset();
  assert.equal(controller.getHasSubmitted(), false);
  assert.equal(controller.getRunningWeight(), 0);
  assert.equal(controller.getPool().length, 8);
});

test('Modifier state defaults to inactive booleans and preserves exact discrete weights', () => {
  const controller = new SaltBaggingController(
    createDefaultSaltPool(),
    {},
    null,
    null,
    () => 0.99
  );
  assert.deepEqual(controller.getModifierState(), {
    shakyHands: false,
    cheapScale: false,
  });

  controller.setModifierState({ shakyHands: true, cheapScale: true });
  assert.deepEqual(controller.getModifierState(), {
    shakyHands: true,
    cheapScale: true,
  });

  controller.addPieceToBag('chunk-1');
  assert.equal(controller.getRunningWeight(), 25);
});
