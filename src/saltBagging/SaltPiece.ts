export enum SaltPieceType {
  Chunk = 'Chunk',
  Cube = 'Cube',
  Crystal = 'Crystal',
}

export interface SaltPiece {
  readonly id: string;
  readonly type: SaltPieceType;
  readonly weight: number;
  inPool: boolean;
}

export interface CreateSaltPieceInput {
  id: string;
  type: SaltPieceType;
  weight: number;
  inPool?: boolean;
}

const VALID_PIECE_TYPES = new Set<SaltPieceType>([
  SaltPieceType.Chunk,
  SaltPieceType.Cube,
  SaltPieceType.Crystal,
]);

export function assertWholeDiscreteWeight(weight: number): number {
  if (typeof weight !== 'number' || !Number.isFinite(weight) || !Number.isInteger(weight) || weight <= 0) {
    throw new Error(
      `Invalid salt piece weight "${String(weight)}": only positive whole-gram discrete pieces are allowed.`
    );
  }
  return weight;
}

export function createSaltPiece(input: CreateSaltPieceInput): SaltPiece {
  const id = input.id.trim();
  if (!id) {
    throw new Error('SaltPiece id must be a non-empty string.');
  }
  if (!VALID_PIECE_TYPES.has(input.type)) {
    throw new Error(`Invalid SaltPiece type "${String(input.type)}".`);
  }
  const weight = assertWholeDiscreteWeight(input.weight);

  return {
    id,
    type: input.type,
    weight,
    inPool: input.inPool ?? true,
  };
}

export function createDefaultSaltPool(): SaltPiece[] {
  return [
    createSaltPiece({ id: 'chunk-1', type: SaltPieceType.Chunk, weight: 25 }),
    createSaltPiece({ id: 'chunk-2', type: SaltPieceType.Chunk, weight: 18 }),
    createSaltPiece({ id: 'cube-1', type: SaltPieceType.Cube, weight: 10 }),
    createSaltPiece({ id: 'cube-2', type: SaltPieceType.Cube, weight: 8 }),
    createSaltPiece({ id: 'cube-3', type: SaltPieceType.Cube, weight: 6 }),
    createSaltPiece({ id: 'crystal-1', type: SaltPieceType.Crystal, weight: 3 }),
    createSaltPiece({ id: 'crystal-2', type: SaltPieceType.Crystal, weight: 2 }),
    createSaltPiece({ id: 'crystal-3', type: SaltPieceType.Crystal, weight: 1 }),
  ];
}
