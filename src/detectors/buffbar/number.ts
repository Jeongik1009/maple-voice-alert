import type { Img } from "../../core/image";
import { GLYPHS } from "./glyphs";

/**
 * NumberRecognizer(FR-2.3): 칸 안쪽(30×30, parser.cellInner) 하나에서 남은 시간을 읽는다.
 *
 * 메이플 버프 시간 표시(사용자 확인):
 * - 1분 미만 `SS`, 10분 미만 `M:SS` → 가운데 노란 글씨(검은 외곽선). 칸 안쪽 10~19줄.
 * - 10분 이상 → 왼쪽 아래 작은 흰 숫자(분). 칸 안쪽 20~27줄, 0~15열.
 * - 오른쪽 아래 작은 숫자(중첩 수)와 오른쪽 위 표식(III, x3)은 남은 시간이 아니므로 **읽는 구역에 넣지 않는다**.
 *
 * 글꼴은 고정 비트맵이라 범용 OCR 대신 글자 견본(glyphs.ts, fixture에서 뽑음)을 쓴다.
 * 글자를 열로 자르는 대신, 구역 전체를 "글자 견본 + 빈 열"로 설명하는 가장 싼 배치를 동적 계획법으로 찾는다.
 * 이웃 글자가 붙거나 실제 창 공유처럼 글자가 흐려도(fixture 04) 읽힌다.
 */

export type FontKind = "yellow" | "white";

export interface Band {
  top: number;
  height: number;
  left: number;
  width: number;
}

export const BANDS: Record<FontKind, Band> = {
  yellow: { top: 10, height: 10, left: 0, width: 30 },
  white: { top: 20, height: 8, left: 0, width: 16 },
};

/**
 * 세 자리 분(100~120)의 흰 숫자 구역. 100~109는 셋째 숫자가 16열을 넘어가 "104"가 "10"으로 잘려 읽혔다
 * (2026-12-26 진단: 2시간 비약). 오른쪽 아래 중첩 수와 섞이지 않게 세 자리로 읽힐 때만 쓴다.
 */
const WIDE_WHITE: Band = { ...BANDS.white, width: 21 };

/** 글자 하나의 견본: 채움 확률(0~1)과 "여기는 검은 외곽선/구멍" 확률. h×w, 줄 우선. */
export interface Glyph {
  w: number;
  fill: number[];
  dark: number[];
}

export type Font = Record<string, Glyph>;

export interface BandMaps {
  w: number;
  h: number;
  /** 글자색 세기, 구역 안 최댓값으로 나눠 0~1 */
  fill: Float32Array;
  /** 검은 외곽선이면 1 */
  dark: Float32Array;
  /** 나누기 전 최댓값(글자색이 거의 없으면 작다) */
  peak: number;
}

/** 노란 글씨: 파랑이 낮고 빨강·초록이 함께 높다(fcec0f, 반투명 가장자리 7f850f). */
function yellowOf(r: number, g: number, b: number) {
  return r > b + 40 && g > b + 40 ? Math.min(r, g) - b : 0;
}

/** 흰 글씨: 무채색이고 밝다(위에서 아래로 255→153 그라데이션). */
function whiteOf(r: number, g: number, b: number) {
  const mx = Math.max(r, g, b);
  const mn = Math.min(r, g, b);
  return mx - mn <= 50 ? mn : 0;
}

const isDark = (img: Img, x: number, y: number) => {
  if (x < 0 || y < 0 || x >= img.width || y >= img.height) return false;
  const i = (y * img.width + x) * 4;
  return img.data[i + 3] !== 0 && Math.max(img.data[i], img.data[i + 1], img.data[i + 2]) <= 80;
};

export function bandMaps(inner: Img, kind: FontKind, B: Band = BANDS[kind]): BandMaps {
  const f = new Float32Array(B.width * B.height);
  const d = new Float32Array(B.width * B.height);
  let peak = 0;
  for (let y = 0; y < B.height; y++) {
    for (let x = 0; x < B.width; x++) {
      const px = B.left + x;
      const py = B.top + y;
      const i = (py * inner.width + px) * 4;
      const k = y * B.width + x;
      if (inner.data[i + 3] === 0) continue; // 프레임 밖
      const r = inner.data[i];
      const g = inner.data[i + 1];
      const b = inner.data[i + 2];
      let v = kind === "yellow" ? yellowOf(r, g, b) : whiteOf(r, g, b);
      // 흰 글씨 획은 1px 두께에 양옆이 검은 외곽선이다. 밝은 아이콘 그림(외곽선 없음)과 구분하려고
      // 상하좌우 중 검은 이웃이 있는 밝은 점만 센다.
      if (kind === "white" && v > 0 && !(isDark(inner, px - 1, py) || isDark(inner, px + 1, py) || isDark(inner, px, py - 1) || isDark(inner, px, py + 1)))
        v = 0;
      f[k] = v;
      if (v > peak) peak = v;
      d[k] = Math.max(r, g, b) <= 80 ? 1 : 0;
    }
  }
  if (peak > 0) for (let k = 0; k < f.length; k++) f[k] = Math.min(1, f[k] / peak);
  return { w: B.width, h: B.height, fill: f, dark: d, peak };
}

/** 글자색이 이보다 약하면 글자가 없는 것으로 본다(fixture 04 실제 공유의 노란 글씨 최댓값 ≈ 177). */
const MIN_PEAK: Record<FontKind, number> = { yellow: 90, white: 150 };
const OUTLINE_WEIGHT = 0.5;
/** 글자 하나의 평균 오차 상한(픽셀당) */
const MAX_GLYPH_ERR = 0.24;
/** 전부 빈 칸으로 볼 때보다 이만큼은 줄어야 글자로 인정 */
const MIN_GAIN = 0.55;
const MAX_CHARS = 4;

function glyphCost(m: BandMaps, g: Glyph, x0: number) {
  let c = 0;
  for (let y = 0; y < m.h; y++) {
    for (let x = 0; x < g.w; x++) {
      const k = y * m.w + x0 + x;
      const t = y * g.w + x;
      c += Math.abs(g.fill[t] - m.fill[k]) + OUTLINE_WEIGHT * g.dark[t] * (1 - m.dark[k]);
    }
  }
  return c;
}

export interface Decoded {
  text: string;
  /** 빈 칸으로만 설명할 때 대비 줄어든 비율(0~1) */
  gain: number;
  /** 글자별 픽셀당 오차 중 가장 큰 값 */
  worst: number;
}

/** 구역을 "빈 열 / 글자 견본" 나열로 설명하는 가장 싼 문자열. */
export function decode(m: BandMaps, font: Font): Decoded | null {
  const W = m.w;
  const colInk = new Float32Array(W);
  for (let x = 0; x < W; x++) for (let y = 0; y < m.h; y++) colInk[x] += m.fill[y * W + x];
  const blankAll = colInk.reduce((a, b) => a + b, 0);
  if (blankAll < 1) return null;
  const chars = Object.keys(font);
  // cost[n][x]: x열까지 n글자를 쓴 최소 비용
  const INF = 1e9;
  const cost = Array.from({ length: MAX_CHARS + 1 }, () => new Float64Array(W + 1).fill(INF));
  const back: { px: number; pn: number; ch: string; err: number }[][] = Array.from({ length: MAX_CHARS + 1 }, () =>
    new Array(W + 1),
  );
  cost[0][0] = 0;
  for (let x = 0; x < W; x++) {
    for (let n = 0; n <= MAX_CHARS; n++) {
      const c0 = cost[n][x];
      if (c0 >= INF) continue;
      // 빈 열
      if (c0 + colInk[x] < cost[n][x + 1]) {
        cost[n][x + 1] = c0 + colInk[x];
        back[n][x + 1] = { px: x, pn: n, ch: "", err: 0 };
      }
      if (n === MAX_CHARS) continue;
      for (const ch of chars) {
        const g = font[ch];
        if (x + g.w > W) continue;
        const gc = glyphCost(m, g, x);
        const c1 = c0 + gc;
        if (c1 < cost[n + 1][x + g.w]) {
          cost[n + 1][x + g.w] = c1;
          back[n + 1][x + g.w] = { px: x, pn: n, ch, err: gc / (g.w * m.h) };
        }
      }
    }
  }
  let best = INF;
  let bn = 0;
  for (let n = 1; n <= MAX_CHARS; n++) if (cost[n][W] < best) [best, bn] = [cost[n][W], n];
  if (best >= INF) return null;
  let text = "";
  let worst = 0;
  for (let x = W, n = bn; x > 0; ) {
    const b = back[n][x];
    if (b.ch) {
      text = b.ch + text;
      worst = Math.max(worst, b.err);
    }
    x = b.px;
    n = b.pn;
  }
  return { text, gain: (blankAll - best) / blankAll, worst };
}

export type Reading = { sec: number; precision: "second"; text: string } | { min: number; precision: "minute"; text: string };

function accept(m: BandMaps, kind: FontKind): string | null {
  if (m.peak < MIN_PEAK[kind]) return null;
  const d = decode(m, GLYPHS[kind]);
  if (!d || d.gain < MIN_GAIN || d.worst > MAX_GLYPH_ERR) return null;
  return d.text;
}

/** 가운데 노란 글씨(초 단위) */
export function readCenter(inner: Img): Reading | null {
  const t = accept(bandMaps(inner, "yellow"), "yellow");
  if (!t) return null;
  let m = /^(\d):([0-5]\d)$/.exec(t);
  if (m) return { sec: Number(m[1]) * 60 + Number(m[2]), precision: "second", text: t };
  m = /^([1-5]?\d)$/.exec(t);
  if (m) return { sec: Number(m[1]), precision: "second", text: t };
  // 가운데 표시는 SS 또는 M:SS뿐이라 세 자리는 ':'을 놓친 것이다(실제 창 공유에서 ':'이 흐린 경우, fixture 05의 7:23).
  m = /^(\d)([0-5]\d)$/.exec(t);
  if (m) return { sec: Number(m[1]) * 60 + Number(m[2]), precision: "second", text: `${m[1]}:${m[2]}` };
  return null;
}

/** 왼쪽 아래 흰 숫자(분). 10분 이상에서만 나오므로 10 미만은 버린다. 세 자리(100 이상)를 먼저 본다. */
export function readMinutes(inner: Img): Reading | null {
  const wide = accept(bandMaps(inner, "white", WIDE_WHITE), "white");
  const t = wide && /^1\d{2}$/.test(wide) ? wide : accept(bandMaps(inner, "white"), "white");
  if (!t || !/^\d{2,3}$/.test(t)) return null;
  const min = Number(t);
  return min >= 10 ? { min, precision: "minute", text: t } : null;
}

/** 칸 하나의 남은 시간. 가운데 초 표시가 있으면 그것이 우선이다. */
export function readCell(inner: Img): Reading | null {
  return readCenter(inner) ?? readMinutes(inner);
}

/** 남은 초(분 정밀도면 그 분의 끝 = 가장 늦은 값이 아니라 시작값 min*60). */
export function readingSec(r: Reading) {
  return r.precision === "second" ? r.sec : r.min * 60;
}
