import type { Img } from "../../core/image";
import { INNER } from "./parser";

/**
 * 버프 아이콘 분류(FR-2.2).
 *
 * 비교 구역: 칸 안쪽 30×30 중 위쪽 1~9줄.
 * - 가운데 띠(10~19줄)와 아래쪽(20~29줄)에는 남은 시간·중첩 수가 그려져 매번 바뀌므로 뺀다.
 * - 위쪽에는 오른쪽 위 x3·x4 표식이 있어 3배/4배 쿠폰을 가를 수 있다.
 *
 * 점수: 휘도 기울기(가로·세로 미분)의 정규화 상관(NCC), ±1px 어긋남 허용.
 * - [권장 변경] 계획에서는 RGB NCC였으나, fixture에서 VIP·EXP+ 아이콘이 3배 쿠폰과 RGB NCC 0.81까지 올라가고
 *   진짜 쿠폰(01, 다른 밝기)은 0.91에 그쳐 간격이 좁았다. 기울기 NCC는 진짜 ≥0.87, 가짜 ≤0.63으로 간격이 넓고,
 *   실제 창 공유의 밝기·색 변환에도 덜 흔들린다.
 * - 같은 모양에 색만 다른 아이콘을 거르려고 색(RGB) NCC가 MIN_COLOR 이상인지도 본다.
 * - 1위가 MIN_SCORE 미만이거나 2위와 차이가 MIN_MARGIN 미만이면 UNKNOWN.
 */
export const BUFF_CLASSES = [
  "SOL_JANUS",
  "ERDA_FOUNTAIN",
  "EXP_COUPON_3X",
  "EXP_COUPON_4X",
  "WEALTH_POTION",
  "SMALL_WEALTH_POTION",
] as const;
export type BuffClass = (typeof BUFF_CLASSES)[number];
export type MatchClass = BuffClass | "UNKNOWN";

export const CLASS_NAME: Record<BuffClass, string> = {
  SOL_JANUS: "솔 야누스",
  ERDA_FOUNTAIN: "에르다 파운틴",
  EXP_COUPON_3X: "경험치 3배 쿠폰",
  EXP_COUPON_4X: "경험치 4배 쿠폰",
  WEALTH_POTION: "재물 획득의 비약",
  SMALL_WEALTH_POTION: "소형 재물 획득의 비약",
};

export const isBuffClass = (s: unknown): s is BuffClass => (BUFF_CLASSES as readonly unknown[]).includes(s);

export const MIN_SCORE = 0.75;
export const MIN_MARGIN = 0.15;
export const MIN_COLOR = 0.5;

const W = INNER.w;
/** 기울기를 구하는 범위(이웃 1px 필요) */
const GY0 = 1;
const GY1 = 9;
const GX0 = 1;
const GX1 = W - 1;
/** 칸 쪽 비교 범위(견본을 ±1 옮겨도 GY0~GY1 안) */
const CY0 = GY0 + 1;
const CY1 = GY1 - 1;
const CX0 = GX0 + 1;
const CX1 = GX1 - 1;

/** 기울기 맵: 픽셀마다 [gx, gy], 쓸 수 없는(투명 이웃) 픽셀은 NaN. */
export interface Features {
  g: Float32Array;
  rgba: ArrayLike<number>;
}

function features(rgba: ArrayLike<number>): Features {
  const g = new Float32Array(W * W * 2).fill(NaN);
  const lum = (x: number, y: number) => {
    const i = (y * W + x) * 4;
    return rgba[i + 3] === 0 ? NaN : 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2];
  };
  for (let y = GY0; y < GY1; y++)
    for (let x = GX0; x < GX1; x++) {
      const gx = lum(x + 1, y) - lum(x - 1, y);
      const gy = lum(x, y + 1) - lum(x, y - 1);
      const c = lum(x, y);
      if (c !== c || gx !== gx || gy !== gy) continue;
      g[(y * W + x) * 2] = gx;
      g[(y * W + x) * 2 + 1] = gy;
    }
  return { g, rgba };
}

/** 표본 모음의 정규화 상관 */
class Corr {
  n = 0;
  sa = 0;
  sb = 0;
  saa = 0;
  sbb = 0;
  sab = 0;
  add(a: number, b: number) {
    this.n++;
    this.sa += a;
    this.sb += b;
    this.saa += a * a;
    this.sbb += b * b;
    this.sab += a * b;
  }
  value(minN: number) {
    if (this.n < minN) return -1;
    const cov = this.sab - (this.sa * this.sb) / this.n;
    const va = this.saa - (this.sa * this.sa) / this.n;
    const vb = this.sbb - (this.sb * this.sb) / this.n;
    if (va <= 1 || vb <= 1) return -1;
    return cov / Math.sqrt(va * vb);
  }
}

/** a(칸)와 b(견본, dx·dy만큼 옮김)의 [기울기 NCC, 색 NCC] */
function compare(a: Features, b: Features, dx: number, dy: number): [number, number] {
  const grad = new Corr();
  const color = new Corr();
  for (let y = CY0; y < CY1; y++)
    for (let x = CX0; x < CX1; x++) {
      const ia = y * W + x;
      const ib = (y + dy) * W + x + dx;
      const ax = a.g[ia * 2];
      const bx = b.g[ib * 2];
      if (ax !== ax || bx !== bx) continue;
      grad.add(ax, bx);
      grad.add(a.g[ia * 2 + 1], b.g[ib * 2 + 1]);
      for (let ch = 0; ch < 3; ch++) color.add(a.rgba[ia * 4 + ch], b.rgba[ib * 4 + ch]);
    }
  // 비교 구역(6줄×26칸=156픽셀)의 절반 이상이 보여야 한다
  return [grad.value(156), color.value(234)];
}

/** 견본: 칸 안쪽 30×30 RGBA(parser.cellInner와 같은 모양). */
export interface Template {
  cls: BuffClass;
  rgba: ArrayLike<number>;
  /** 사용자가 등록한 견본인지 */
  user?: boolean;
}

export interface PreparedTemplate extends Template {
  f: Features;
}

export function prepare(t: Template): PreparedTemplate {
  if (t.rgba.length !== W * W * 4) throw new Error(`견본 크기가 ${W}×${W}가 아님`);
  return { ...t, f: features(t.rgba) };
}

/** 칸과 견본의 유사도: 어긋남 9가지 중 기울기 NCC가 가장 큰 것 */
export function similarity(inner: Img, t: PreparedTemplate, f: Features = features(inner.data)) {
  let best: [number, number] = [-1, -1];
  for (let dy = -1; dy <= 1; dy++)
    for (let dx = -1; dx <= 1; dx++) {
      const r = compare(f, t.f, dx, dy);
      if (r[0] > best[0]) best = r;
    }
  return { score: best[0], color: best[1] };
}

export interface Match {
  cls: MatchClass;
  /** 가장 비슷한 분류(UNKNOWN이어도 남긴다: 등록 화면의 추천) */
  best: BuffClass | null;
  score: number;
  margin: number;
}

export function classify(inner: Img, templates: readonly PreparedTemplate[]): Match {
  const f = features(inner.data);
  const per = new Map<BuffClass, { score: number; color: number }>();
  for (const t of templates) {
    const s = similarity(inner, t, f);
    const prev = per.get(t.cls);
    if (!prev || s.score > prev.score) per.set(t.cls, s);
  }
  const ranked = [...per.entries()].sort((a, b) => b[1].score - a[1].score);
  if (ranked.length === 0) return { cls: "UNKNOWN", best: null, score: -1, margin: 0 };
  const [cls, top] = ranked[0];
  const margin = top.score - Math.max(0, ranked[1]?.[1].score ?? 0);
  const ok = top.score >= MIN_SCORE && margin >= MIN_MARGIN && top.color >= MIN_COLOR;
  return { cls: ok ? cls : "UNKNOWN", best: cls, score: top.score, margin };
}
