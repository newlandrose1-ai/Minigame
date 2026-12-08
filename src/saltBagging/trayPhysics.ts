import { SaltPiece, SaltPieceType } from './SaltPiece.ts';

export interface TrayBounds {
  readonly width: number;
  readonly height: number;
  readonly padding: number;
}

export interface TrayPhysicsBody {
  id: string;
  type: SaltPieceType;
  weight: number;
  radius: number;
  mass: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  vAngle: number;
  sleeping: boolean;
}

const PIECE_GAP_PX = 5;
const SLEEP_LINEAR_THRESHOLD = 0.08;
const SLEEP_ANGULAR_THRESHOLD = 0.15;

/**
 * Deterministic visual radius from authoritative piece weight.
 * Ensures larger pieces clearly communicate greater weight while staying
 * comfortably selectable inside the tray.
 */
export function computePieceVisualRadius(
  weight: number,
  type: SaltPieceType
): number {
  const safeWeight = Math.max(1, weight);
  const typeOffset =
    type === SaltPieceType.Chunk
      ? 2
      : type === SaltPieceType.Cube
      ? 0
      : -1;
  const raw = 14 + Math.sqrt(safeWeight) * 4.4 + typeOffset;
  return Math.round(Math.max(17, Math.min(40, raw)));
}

function hashIdToUnit(id: string, salt: number): number {
  let hash = 2166136261 ^ salt;
  for (let i = 0; i < id.length; i++) {
    hash ^= id.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) / 4294967296;
}

function clampBodyToTray(body: TrayPhysicsBody, bounds: TrayBounds): void {
  const minX = bounds.padding + body.radius;
  const maxX = Math.max(minX, bounds.width - bounds.padding - body.radius);
  const minY = bounds.padding + body.radius;
  const maxY = Math.max(minY, bounds.height - bounds.padding - body.radius);

  if (body.x < minX) {
    body.x = minX;
    if (body.vx < 0) body.vx = -body.vx * 0.2;
  } else if (body.x > maxX) {
    body.x = maxX;
    if (body.vx > 0) body.vx = -body.vx * 0.2;
  }

  if (body.y < minY) {
    body.y = minY;
    if (body.vy < 0) body.vy = -body.vy * 0.2;
  } else if (body.y > maxY) {
    body.y = maxY;
    if (body.vy > 0) body.vy = -body.vy * 0.2;
  }
}

export function createTrayBody(
  piece: SaltPiece,
  bounds: TrayBounds,
  index: number,
  totalCount: number
): TrayPhysicsBody {
  const radius = computePieceVisualRadius(piece.weight, piece.type);
  const cx = bounds.width / 2;
  const cy = bounds.height / 2;
  const usableW = Math.max(20, bounds.width - (bounds.padding + radius) * 2);
  const usableH = Math.max(20, bounds.height - (bounds.padding + radius) * 2);

  // Golden-angle scattered distribution across the tray (non-grid organic scatter)
  const goldenAngle = 2.399963229728653;
  const t = (index + 0.5) / Math.max(1, totalCount);
  const radial = Math.sqrt(t) * 0.44;
  const theta = index * goldenAngle + hashIdToUnit(piece.id, 17) * 0.9;
  const jitterX = (hashIdToUnit(piece.id, 31) - 0.5) * 18;
  const jitterY = (hashIdToUnit(piece.id, 53) - 0.5) * 18;

  const body: TrayPhysicsBody = {
    id: piece.id,
    type: piece.type,
    weight: piece.weight,
    radius,
    mass: radius * radius,
    x: cx + Math.cos(theta) * usableW * radial + jitterX,
    y: cy + Math.sin(theta) * usableH * radial + jitterY,
    vx: 0,
    vy: 0,
    angle: (hashIdToUnit(piece.id, 79) - 0.5) * 44,
    vAngle: 0,
    sleeping: false,
  };

  clampBodyToTray(body, bounds);
  return body;
}

export function createInitialTrayBodies(
  pieces: ReadonlyArray<SaltPiece>,
  bounds: TrayBounds
): TrayPhysicsBody[] {
  const bodies = pieces.map((piece, idx) =>
    createTrayBody(piece, bounds, idx, pieces.length)
  );
  settleTrayBodiesSync(bodies, bounds, 70);
  return bodies;
}

export function stepTrayPhysics(
  bodies: TrayPhysicsBody[],
  bounds: TrayBounds
): boolean {
  if (bodies.length === 0) {
    return false;
  }

  let anyAwake = false;
  const cx = bounds.width / 2;
  const cy = bounds.height / 2;

  for (const body of bodies) {
    if (body.sleeping) {
      continue;
    }
    anyAwake = true;

    // Gentle tray dish pull toward center + damped surface friction
    body.vx += (cx - body.x) * 0.0018;
    body.vy += (cy - body.y) * 0.0018;

    body.vx *= 0.8;
    body.vy *= 0.8;
    body.vAngle *= 0.76;

    body.x += body.vx;
    body.y += body.vy;
    body.angle += body.vAngle;

    clampBodyToTray(body, bounds);
  }

  // Pairwise non-overlapping solid piece resolution
  let hadCollisionResolution = false;
  for (let i = 0; i < bodies.length; i++) {
    for (let j = i + 1; j < bodies.length; j++) {
      const a = bodies[i];
      const b = bodies[j];
      if (a.sleeping && b.sleeping) {
        continue;
      }

      let dx = b.x - a.x;
      let dy = b.y - a.y;
      let dist = Math.hypot(dx, dy);
      const minDist = a.radius + b.radius + PIECE_GAP_PX;

      if (dist < minDist) {
        hadCollisionResolution = true;
        if (dist < 0.001) {
          const fallbackAngle = (i * 1.7 + j * 2.3) % (Math.PI * 2);
          dx = Math.cos(fallbackAngle);
          dy = Math.sin(fallbackAngle);
          dist = 1;
        }

        const nx = dx / dist;
        const ny = dy / dist;
        const overlap = minDist - dist;
        const totalMass = a.mass + b.mass;
        const shareA = b.mass / totalMass;
        const shareB = a.mass / totalMass;

        a.x -= nx * overlap * shareA;
        a.y -= ny * overlap * shareA;
        b.x += nx * overlap * shareB;
        b.y += ny * overlap * shareB;

        const rvx = b.vx - a.vx;
        const rvy = b.vy - a.vy;
        const relAlongNormal = rvx * nx + rvy * ny;

        if (relAlongNormal < 0) {
          const restitution = 0.14;
          const impulse = (-(1 + restitution) * relAlongNormal) / (1 / a.mass + 1 / b.mass);
          a.vx -= (impulse / a.mass) * nx;
          a.vy -= (impulse / a.mass) * ny;
          b.vx += (impulse / b.mass) * nx;
          b.vy += (impulse / b.mass) * ny;
        }

        if (overlap > 0.6) {
          a.sleeping = false;
          b.sleeping = false;
          anyAwake = true;
        }

        clampBodyToTray(a, bounds);
        clampBodyToTray(b, bounds);
      }
    }
  }

  // Sleep transition once movement and collisions settle
  for (const body of bodies) {
    if (body.sleeping) {
      continue;
    }
    const speed = Math.hypot(body.vx, body.vy);
    if (
      speed < SLEEP_LINEAR_THRESHOLD &&
      Math.abs(body.vAngle) < SLEEP_ANGULAR_THRESHOLD &&
      !hadCollisionResolution
    ) {
      body.vx = 0;
      body.vy = 0;
      body.vAngle = 0;
      body.sleeping = true;
    }
  }

  return anyAwake && bodies.some((b) => !b.sleeping);
}

export function settleTrayBodiesSync(
  bodies: TrayPhysicsBody[],
  bounds: TrayBounds,
  maxSteps = 80
): void {
  for (let step = 0; step < maxSteps; step++) {
    const stillMoving = stepTrayPhysics(bodies, bounds);
    if (!stillMoving) {
      break;
    }
  }
  for (const body of bodies) {
    clampBodyToTray(body, bounds);
    body.vx = 0;
    body.vy = 0;
    body.vAngle = 0;
    body.sleeping = true;
  }
}

export function syncTrayBodiesWithPool(
  existingBodies: TrayPhysicsBody[],
  poolPieces: ReadonlyArray<SaltPiece>,
  bounds: TrayBounds
): { bodies: TrayPhysicsBody[]; wokeUp: boolean } {
  const existingById = new Map(existingBodies.map((b) => [b.id, { ...b }]));
  const nextBodies: TrayPhysicsBody[] = [];
  let wokeUp = false;

  // Keep surviving tray pieces in place
  for (const piece of poolPieces) {
    const existing = existingById.get(piece.id);
    if (existing) {
      clampBodyToTray(existing, bounds);
      nextBodies.push(existing);
    }
  }

  // Insert newly returned pieces gently into an open spot and wake nearby neighbors
  const addedPieces = poolPieces.filter((p) => !existingById.has(p.id));
  for (const piece of addedPieces) {
    const radius = computePieceVisualRadius(piece.weight, piece.type);
    const spot = findOpenTraySpot(nextBodies, radius, bounds, piece.id);
    const dropped: TrayPhysicsBody = {
      id: piece.id,
      type: piece.type,
      weight: piece.weight,
      radius,
      mass: radius * radius,
      x: spot.x,
      y: spot.y,
      vx: (hashIdToUnit(piece.id, 91) - 0.5) * 2.2,
      vy: 2.1,
      angle: (hashIdToUnit(piece.id, 107) - 0.5) * 42,
      vAngle: (hashIdToUnit(piece.id, 123) - 0.5) * 4.5,
      sleeping: false,
    };
    clampBodyToTray(dropped, bounds);

    // Wake close neighbors gently so returned piece settles naturally against them
    for (const neighbor of nextBodies) {
      const dist = Math.hypot(neighbor.x - dropped.x, neighbor.y - dropped.y);
      if (dist < neighbor.radius + dropped.radius + 26) {
        neighbor.sleeping = false;
      }
    }

    nextBodies.push(dropped);
    wokeUp = true;
  }

  return { bodies: nextBodies, wokeUp };
}

export function rescaleTrayBodiesToBounds(
  bodies: TrayPhysicsBody[],
  prevBounds: TrayBounds,
  nextBounds: TrayBounds
): TrayPhysicsBody[] {
  const scaleX = prevBounds.width > 0 ? nextBounds.width / prevBounds.width : 1;
  const scaleY = prevBounds.height > 0 ? nextBounds.height / prevBounds.height : 1;

  const updated = bodies.map((b) => ({
    ...b,
    x: b.x * scaleX,
    y: b.y * scaleY,
    sleeping: false,
  }));

  settleTrayBodiesSync(updated, nextBounds, 40);
  return updated;
}

function findOpenTraySpot(
  bodies: ReadonlyArray<TrayPhysicsBody>,
  radius: number,
  bounds: TrayBounds,
  pieceId: string
): { x: number; y: number } {
  const minX = bounds.padding + radius;
  const maxX = Math.max(minX, bounds.width - bounds.padding - radius);
  const minY = bounds.padding + radius;
  const maxY = Math.max(minY, bounds.height - bounds.padding - radius);

  let bestX = (minX + maxX) / 2;
  let bestY = (minY + maxY) / 2;
  let bestScore = -Infinity;

  const candidates = 18;
  for (let i = 0; i < candidates; i++) {
    const rx = hashIdToUnit(pieceId, i * 13 + 7);
    const ry = hashIdToUnit(pieceId, i * 19 + 11);
    const cx = minX + rx * (maxX - minX);
    const cy = minY + ry * (maxY - minY);

    let minClearance = Infinity;
    for (const other of bodies) {
      const clearance =
        Math.hypot(cx - other.x, cy - other.y) - (radius + other.radius + PIECE_GAP_PX);
      if (clearance < minClearance) {
        minClearance = clearance;
      }
    }
    if (bodies.length === 0) {
      minClearance = 100;
    }

    if (minClearance > bestScore) {
      bestScore = minClearance;
      bestX = cx;
      bestY = cy;
    }
  }

  return { x: bestX, y: bestY };
}
