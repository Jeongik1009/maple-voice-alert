import { clipRect, imgRect, luma, type Img, type Rect } from "../../core/image";

/**
 * 미니맵 룬 판정(FR-5.2).
 * fixture `minimap/rune.png` 측정: 룬은 #dd66ff 한 색으로 채운 반지름 3 마름모(줄마다 1·3·5·7·5·3·1px = 25픽셀)이고,
 * 바로 바깥이 1px 검정 외곽선, 그 바깥이 연회색 테두리다. 미니맵 아이콘은 원래 픽셀 크기로 그려진다.
 * 커서(흰 장갑)가 덮은 `rune_occluded_by_cursor.png`에서는 25픽셀 중 17픽셀이 보인다.
 *
 * 1) #dd66ff에 가까운 픽셀을 연결 요소로 묶는다.
 * 2) 덩어리마다 마름모 틀을 가능한 중심에 대 보고 틀 안에 들어온 비율이 가장 큰 곳을 고른다.
 * 3) 틀 안 비율 ≥ 60%, 틀 밖 보라 픽셀 ≤ 2개, 틀 바로 바깥 고리(|dx|+|dy| = R+1)의 커서 아닌 칸 대부분이 검정이면 룬.
 *    자홍색 발판 줄·분홍 점·보라 풍선 그림(04 마을)은 색, 모양, 검정 외곽선 가운데 하나 이상이 맞지 않는다.
 */
export const RUNE_COLOR = [221, 102, 255] as const;
const COLOR_TOL = 36;
export const RUNE_RADIUS = 3;
/** 틀 안 픽셀 수(반지름 3이면 25) */
export const RUNE_AREA = 2 * RUNE_RADIUS * (RUNE_RADIUS + 1) + 1;
/** 보이는 비율 하한(커서 가림 허용, SPEC 예시 60%) */
export const MIN_VISIBLE = 0.6;
const MAX_OUTSIDE = 2;
/** 고리에서 커서가 아닌 칸 중 검정 비율 하한 */
const MIN_RING_DARK = 0.75;
const MIN_RING_DARK_COUNT = 4;
/** 진단용: 이 이상 보라 픽셀이 모인 덩어리는 떨어져도 후보로 알려 준다 */
const NEAR_MISS_PIXELS = 6;

export interface RuneHit {
  /** 마름모 중심(이미지 좌표) */
  cx: number;
  cy: number;
  /** 틀 안에 보인 비율(0~1) */
  visible: number;
  /** 틀 밖 보라 픽셀 수 */
  outside: number;
  /** 고리에서 커서 아닌 칸 중 검정 비율(0~1) */
  ringDark: number;
  ok: boolean;
  /** ok가 아니면 떨어진 이유 */
  reason?: "visible" | "outside" | "outline";
}

const isRune = (d: Img["data"], i: number) =>
  Math.abs(d[i] - RUNE_COLOR[0]) <= COLOR_TOL &&
  Math.abs(d[i + 1] - RUNE_COLOR[1]) <= COLOR_TOL &&
  Math.abs(d[i + 2] - RUNE_COLOR[2]) <= COLOR_TOL;

/** 검정 외곽선 */
const isDark = (r: number, g: number, b: number) => Math.max(r, g, b) <= 60;
/** 커서(흰 장갑·연회색 그림자·노란 소매)로 볼 칸 */
const isCursorish = (r: number, g: number, b: number) => luma(r, g, b) >= 150 || (r >= 150 && g >= 150 && b <= 80);

/** rect 안의 룬 후보. ok인 것이 룬이고, 나머지는 진단용 근소 탈락. */
export function findRunes(img: Img, rect: Rect): RuneHit[] {
  const r = clipRect(rect, imgRect(img));
  const w = r.right - r.left;
  const h = r.bottom - r.top;
  if (w <= 0 || h <= 0) return [];
  const d = img.data;
  const mask = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    let i = ((r.top + y) * img.width + r.left) * 4;
    for (let x = 0; x < w; x++, i += 4) if (isRune(d, i)) mask[y * w + x] = 1;
  }
  const seen = new Uint8Array(w * h);
  const hits: RuneHit[] = [];
  const stack: number[] = [];
  for (let s = 0; s < mask.length; s++) {
    if (!mask[s] || seen[s]) continue;
    // 8방향 연결 요소
    const pts: number[] = [];
    stack.push(s);
    seen[s] = 1;
    while (stack.length) {
      const p = stack.pop()!;
      pts.push(p);
      const px = p % w;
      const py = (p - px) / w;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const nx = px + dx;
          const ny = py + dy;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          const q = ny * w + nx;
          if (mask[q] && !seen[q]) {
            seen[q] = 1;
            stack.push(q);
          }
        }
    }
    // 아주 큰 덩어리(보라 그림·막대)는 틀을 대 볼 필요가 없다
    if (pts.length > RUNE_AREA * 3) continue;
    const hit = fitDiamond(img, r, w, pts);
    if (hit && (hit.ok || pts.length >= NEAR_MISS_PIXELS)) hits.push(hit);
  }
  return hits;
}

function fitDiamond(img: Img, r: Rect, w: number, pts: number[]): RuneHit | null {
  const R = RUNE_RADIUS;
  let x0 = Infinity;
  let x1 = -Infinity;
  let y0 = Infinity;
  let y1 = -Infinity;
  for (const p of pts) {
    const x = p % w;
    const y = (p - x) / w;
    x0 = Math.min(x0, x);
    x1 = Math.max(x1, x);
    y0 = Math.min(y0, y);
    y1 = Math.max(y1, y);
  }
  let best: { cx: number; cy: number; inside: number } | null = null;
  for (let cy = y1 - R; cy <= y0 + R; cy++)
    for (let cx = x1 - R; cx <= x0 + R; cx++) {
      let inside = 0;
      for (const p of pts) {
        const x = p % w;
        const y = (p - x) / w;
        if (Math.abs(x - cx) + Math.abs(y - cy) <= R) inside++;
      }
      if (!best || inside > best.inside) best = { cx, cy, inside };
    }
  // 틀보다 넓게 퍼진 덩어리: 중심 후보가 없다
  if (!best) {
    const cx = Math.round((x0 + x1) / 2);
    const cy = Math.round((y0 + y1) / 2);
    return { cx: r.left + cx, cy: r.top + cy, visible: 0, outside: pts.length, ringDark: 0, ok: false, reason: "outside" };
  }
  const visible = best.inside / RUNE_AREA;
  const outside = pts.length - best.inside;
  // 고리 검사
  let dark = 0;
  let counted = 0;
  const d = img.data;
  for (let dy = -(R + 1); dy <= R + 1; dy++) {
    const dx = R + 1 - Math.abs(dy);
    for (const sx of dx === 0 ? [0] : [-dx, dx]) {
      const ix = r.left + best.cx + sx;
      const iy = r.top + best.cy + dy;
      if (ix < 0 || iy < 0 || ix >= img.width || iy >= img.height) continue;
      const i = (iy * img.width + ix) * 4;
      if (isCursorish(d[i], d[i + 1], d[i + 2])) continue;
      counted++;
      if (isDark(d[i], d[i + 1], d[i + 2])) dark++;
    }
  }
  const ringDark = counted > 0 ? dark / counted : 0;
  const hit: RuneHit = {
    cx: r.left + best.cx,
    cy: r.top + best.cy,
    visible: Math.round(visible * 100) / 100,
    outside,
    ringDark: Math.round(ringDark * 100) / 100,
    ok: false,
  };
  if (visible < MIN_VISIBLE) hit.reason = "visible";
  else if (outside > MAX_OUTSIDE) hit.reason = "outside";
  else if (ringDark < MIN_RING_DARK || dark < MIN_RING_DARK_COUNT) hit.reason = "outline";
  else hit.ok = true;
  return hit;
}
