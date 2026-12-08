import { SaltPieceType } from '../saltBagging/SaltPiece';

interface SaltPieceIconProps {
  type: SaltPieceType;
  pieceId?: string;
  className?: string;
  highlighted?: boolean;
}

function hashSeed(str: string, salt: number): number {
  let h = 2166136261 ^ salt;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967296;
}

function buildIrregularPolygon(
  pieceId: string,
  baseAngles: readonly number[],
  baseRadii: readonly number[],
  jitterAmp: number
): Array<{ x: number; y: number }> {
  return baseAngles.map((deg, idx) => {
    const rad = (deg * Math.PI) / 180;
    const j = (hashSeed(pieceId, idx * 17 + 3) - 0.5) * jitterAmp;
    const r = baseRadii[idx] + j;
    return {
      x: Number((32 + Math.cos(rad) * r).toFixed(1)),
      y: Number((32 + Math.sin(rad) * r).toFixed(1)),
    };
  });
}

/**
 * Irregular pale crystalline salt chunk SVG guided by Baked's muted warm palette,
 * 3-4 mineral shading tones, and crisp dark brown-black (#2C1B12) outlines.
 */
export function SaltPieceIcon({
  type,
  pieceId = 'default',
  className = 'w-12 h-12',
  highlighted = false,
}: SaltPieceIconProps) {
  const strokeColor = highlighted ? '#F6DFA8' : '#2C1B12';
  const outlineWidth = highlighted ? 2.6 : 2.2;

  if (type === SaltPieceType.Chunk) {
    const pts = buildIrregularPolygon(
      pieceId,
      [-145, -95, -40, 8, 52, 108, 162],
      [23, 25, 24, 26, 23, 25, 22],
      4.5
    );
    const poly = pts.map((p) => `${p.x},${p.y}`).join(' ');
    const cx = 31 + (hashSeed(pieceId, 88) - 0.5) * 4;
    const cy = 30 + (hashSeed(pieceId, 99) - 0.5) * 4;

    return (
      <svg
        viewBox="0 0 64 64"
        fill="none"
        aria-hidden="true"
        className={className}
      >
        <polygon
          points={poly}
          fill="#E9DEC9"
          stroke={strokeColor}
          strokeWidth={outlineWidth}
          strokeLinejoin="round"
        />
        {/* Lit top-left mineral facet */}
        <polygon
          points={`${pts[0].x},${pts[0].y} ${pts[1].x},${pts[1].y} ${pts[2].x},${pts[2].y} ${cx},${cy} ${pts[6].x},${pts[6].y}`}
          fill="#FBF4E7"
        />
        {/* Warm mid-shadow right facet */}
        <polygon
          points={`${pts[2].x},${pts[2].y} ${pts[3].x},${pts[3].y} ${pts[4].x},${pts[4].y} ${cx},${cy}`}
          fill="#D4C4AE"
        />
        {/* Deep underside facet */}
        <polygon
          points={`${pts[4].x},${pts[4].y} ${pts[5].x},${pts[5].y} ${pts[6].x},${pts[6].y} ${cx},${cy}`}
          fill="#B6A38C"
        />
        {/* Interior facet ridge lines */}
        <path
          d={`M${pts[1].x} ${pts[1].y} L${cx} ${cy} M${pts[3].x} ${pts[3].y} L${cx} ${cy} M${pts[5].x} ${pts[5].y} L${cx} ${cy} M${pts[6].x} ${pts[6].y} L${cx} ${cy}`}
          stroke="#6C523E"
          strokeWidth="1.25"
          strokeLinejoin="round"
          opacity="0.7"
        />
        {/* Subtle overhead mineral catchlight */}
        <path
          d={`M${((pts[0].x + pts[1].x) / 2).toFixed(1)} ${((pts[0].y + pts[1].y) / 2 + 2.2).toFixed(1)} L${((pts[1].x + cx) / 2).toFixed(1)} ${((pts[1].y + cy) / 2).toFixed(1)}`}
          stroke="#FFFDF7"
          strokeWidth="1.5"
          strokeLinecap="round"
          opacity="0.82"
        />
        {highlighted && (
          <polygon
            points={poly}
            fill="none"
            stroke="#2C1B12"
            strokeWidth="1"
            strokeLinejoin="round"
          />
        )}
      </svg>
    );
  }

  if (type === SaltPieceType.Cube) {
    const pts = buildIrregularPolygon(
      pieceId,
      [-125, -62, -4, 54, 118, 174],
      [22, 23, 22, 23, 22, 21],
      2.6
    );
    const poly = pts.map((p) => `${p.x},${p.y}`).join(' ');
    const cx = 32 + (hashSeed(pieceId, 44) - 0.5) * 2.5;
    const cy = 32 + (hashSeed(pieceId, 55) - 0.5) * 2.5;

    return (
      <svg
        viewBox="0 0 64 64"
        fill="none"
        aria-hidden="true"
        className={className}
      >
        <polygon
          points={poly}
          fill="#E5D8C4"
          stroke={strokeColor}
          strokeWidth={outlineWidth}
          strokeLinejoin="round"
        />
        {/* Top bright face */}
        <polygon
          points={`${pts[0].x},${pts[0].y} ${pts[1].x},${pts[1].y} ${pts[2].x},${pts[2].y} ${cx},${cy}`}
          fill="#FCF6EA"
        />
        {/* Left warm face */}
        <polygon
          points={`${pts[0].x},${pts[0].y} ${cx},${cy} ${pts[4].x},${pts[4].y} ${pts[5].x},${pts[5].y}`}
          fill="#D3C3AD"
        />
        {/* Right shaded face */}
        <polygon
          points={`${pts[2].x},${pts[2].y} ${pts[3].x},${pts[3].y} ${pts[4].x},${pts[4].y} ${cx},${cy}`}
          fill="#B3A088"
        />
        <path
          d={`M${pts[0].x} ${pts[0].y} L${cx} ${cy} L${pts[2].x} ${pts[2].y} M${cx} ${cy} L${pts[4].x} ${pts[4].y}`}
          stroke="#6C523E"
          strokeWidth="1.25"
          strokeLinejoin="round"
          opacity="0.72"
        />
        <path
          d={`M${((pts[0].x + pts[1].x) / 2).toFixed(1)} ${((pts[0].y + pts[1].y) / 2 + 1.8).toFixed(1)} L${((pts[1].x + pts[2].x) / 2 - 1).toFixed(1)} ${((pts[1].y + pts[2].y) / 2 + 1.4).toFixed(1)}`}
          stroke="#FFFDF7"
          strokeWidth="1.35"
          strokeLinecap="round"
          opacity="0.82"
        />
      </svg>
    );
  }

  // Crystal: sharp elongated shard with bright edge highlight
  const pts = buildIrregularPolygon(
    pieceId,
    [-92, -28, 32, 92, 152],
    [26, 17, 19, 25, 16],
    2.5
  );
  const poly = pts.map((p) => `${p.x},${p.y}`).join(' ');

  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <polygon
        points={poly}
        fill="#EFE6D7"
        stroke={strokeColor}
        strokeWidth={outlineWidth}
        strokeLinejoin="round"
      />
      <polygon
        points={`${pts[0].x},${pts[0].y} 32,31 ${pts[3].x},${pts[3].y} ${pts[4].x},${pts[4].y}`}
        fill="#FFF9EF"
      />
      <polygon
        points={`${pts[0].x},${pts[0].y} ${pts[1].x},${pts[1].y} ${pts[2].x},${pts[2].y} ${pts[3].x},${pts[3].y} 32,31`}
        fill="#C6B59E"
      />
      <path
        d={`M${pts[0].x} ${pts[0].y} L32 31 L${pts[3].x} ${pts[3].y} M${pts[4].x} ${pts[4].y} L32 31 L${pts[1].x} ${pts[1].y}`}
        stroke="#6C523E"
        strokeWidth="1.15"
        strokeLinejoin="round"
        opacity="0.68"
      />
      <path
        d={`M${((pts[0].x + pts[4].x) / 2 + 1.2).toFixed(1)} ${((pts[0].y + pts[4].y) / 2 + 1.2).toFixed(1)} L31 28`}
        stroke="#FFFFFF"
        strokeWidth="1.3"
        strokeLinecap="round"
        opacity="0.8"
      />
    </svg>
  );
}
