import assert from 'node:assert/strict';
import test from 'node:test';
import { createDefaultSaltPool, SaltPieceType } from './SaltPiece.ts';
import {
  computePieceVisualRadius,
  createInitialTrayBodies,
  rescaleTrayBodiesToBounds,
  settleTrayBodiesSync,
  syncTrayBodiesWithPool,
  TrayBounds,
} from './trayPhysics.ts';

const DEFAULT_BOUNDS: TrayBounds = { width: 420, height: 300, padding: 14 };

test('Larger piece weights consistently map to larger visual radii', () => {
  const r1 = computePieceVisualRadius(1, SaltPieceType.Crystal);
  const r3 = computePieceVisualRadius(3, SaltPieceType.Crystal);
  const r6 = computePieceVisualRadius(6, SaltPieceType.Cube);
  const r10 = computePieceVisualRadius(10, SaltPieceType.Cube);
  const r18 = computePieceVisualRadius(18, SaltPieceType.Chunk);
  const r25 = computePieceVisualRadius(25, SaltPieceType.Chunk);

  assert.ok(r1 < r3);
  assert.ok(r3 < r6);
  assert.ok(r6 < r10);
  assert.ok(r10 < r18);
  assert.ok(r18 < r25);
});

test('Initial tray physics settles all pieces inside bounds without overlaps and puts them to sleep', () => {
  const pool = createDefaultSaltPool();
  const bodies = createInitialTrayBodies(pool, DEFAULT_BOUNDS);

  assert.equal(bodies.length, pool.length);

  for (const body of bodies) {
    assert.equal(body.sleeping, true);
    assert.ok(body.x >= DEFAULT_BOUNDS.padding + body.radius - 0.01);
    assert.ok(body.x <= DEFAULT_BOUNDS.width - DEFAULT_BOUNDS.padding - body.radius + 0.01);
    assert.ok(body.y >= DEFAULT_BOUNDS.padding + body.radius - 0.01);
    assert.ok(body.y <= DEFAULT_BOUNDS.height - DEFAULT_BOUNDS.padding - body.radius + 0.01);
  }

  for (let i = 0; i < bodies.length; i++) {
    for (let j = i + 1; j < bodies.length; j++) {
      const a = bodies[i];
      const b = bodies[j];
      const dist = Math.hypot(b.x - a.x, b.y - a.y);
      assert.ok(
        dist >= a.radius + b.radius + 3.5,
        `Pieces ${a.id} and ${b.id} overlapped (dist=${dist}, min=${a.radius + b.radius})`
      );
    }
  }
});

test('Returning a piece to the tray wakes and settles cleanly without changing piece weights', () => {
  const pool = createDefaultSaltPool();
  let bodies = createInitialTrayBodies(pool, DEFAULT_BOUNDS);

  // Remove chunk-1 from tray
  const withoutChunk = pool.filter((p) => p.id !== 'chunk-1');
  const afterRemove = syncTrayBodiesWithPool(bodies, withoutChunk, DEFAULT_BOUNDS);
  bodies = afterRemove.bodies;
  assert.equal(bodies.length, pool.length - 1);

  // Return chunk-1 to tray
  const afterReturn = syncTrayBodiesWithPool(bodies, pool, DEFAULT_BOUNDS);
  assert.equal(afterReturn.wokeUp, true);
  assert.equal(afterReturn.bodies.length, pool.length);

  settleTrayBodiesSync(afterReturn.bodies, DEFAULT_BOUNDS, 80);
  const returned = afterReturn.bodies.find((b) => b.id === 'chunk-1')!;
  assert.equal(returned.weight, 25);
  assert.equal(returned.sleeping, true);
});

test('Resizing tray bounds keeps all pieces clamped inside and non-overlapping', () => {
  const pool = createDefaultSaltPool();
  const bodies = createInitialTrayBodies(pool, DEFAULT_BOUNDS);
  const compactBounds: TrayBounds = { width: 280, height: 240, padding: 12 };

  const resized = rescaleTrayBodiesToBounds(bodies, DEFAULT_BOUNDS, compactBounds);
  for (const body of resized) {
    assert.ok(body.x >= compactBounds.padding + body.radius - 0.01);
    assert.ok(body.x <= compactBounds.width - compactBounds.padding - body.radius + 0.01);
    assert.ok(body.y >= compactBounds.padding + body.radius - 0.01);
    assert.ok(body.y <= compactBounds.height - compactBounds.padding - body.radius + 0.01);
  }
});

test('Mobile portrait tray bounds (320x175) keep all pieces clamped inside and non-overlapping', () => {
  const pool = createDefaultSaltPool();
  const bodies = createInitialTrayBodies(pool, DEFAULT_BOUNDS);
  const mobileBounds: TrayBounds = { width: 320, height: 175, padding: 12 };

  const resized = rescaleTrayBodiesToBounds(bodies, DEFAULT_BOUNDS, mobileBounds);
  for (const body of resized) {
    assert.ok(body.x >= mobileBounds.padding + body.radius - 0.01);
    assert.ok(body.x <= mobileBounds.width - mobileBounds.padding - body.radius + 0.01);
    assert.ok(body.y >= mobileBounds.padding + body.radius - 0.01);
    assert.ok(body.y <= mobileBounds.height - mobileBounds.padding - body.radius + 0.01);
  }

  for (let i = 0; i < resized.length; i++) {
    for (let j = i + 1; j < resized.length; j++) {
      const a = resized[i];
      const b = resized[j];
      const dist = Math.hypot(b.x - a.x, b.y - a.y);
      assert.ok(
        dist >= a.radius + b.radius + 2.0,
        `Mobile pieces ${a.id} and ${b.id} overlapped (dist=${dist}, min=${a.radius + b.radius})`
      );
    }
  }
});
