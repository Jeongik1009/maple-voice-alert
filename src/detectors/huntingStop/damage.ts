import type { Img, Rect } from "../../core/image";

/**
 * 데미지 스킨 판정(FR-6.3).
 * 사용자의 데미지 스킨은 두꺼운 파스텔색 획(흰·하늘·연보라·분홍) + 진한 외곽선으로 그려진다(fixture 03).
 * 한 줄씩 가로로 훑어 "밝은 획 구간의 양쪽 가까이에 어두운 외곽선이 있는" 픽셀을 찾는다.
 * 마법진 고리·빛 효과(외곽선 없음), 이름표(1px 획), 피격 데미지(진한 보라·주황)는 걸리지 않는다(fixture 02).
 */
export interface DamageModel {
  /** 획 안쪽 최소 밝기 */
  minLuma: number;
  /** 획 안쪽 최대 채도((max-min)/max) */
  maxSat: number;
  /** 외곽선 최대 밝기 */
  outlineLuma: number;
  /** 획 가로 폭 범위(px) */
  minRun: number;
  maxRun: number;
  /** 판정당 "새로 생긴 획 픽셀" 수가 이 값 이상이면 데미지 있음 */
  threshold: number;
  /** 보정으로 만든 값이면 보정 시각(ms) */
  calibratedAt?: number;
  /** 보정 때 허용한 색상 구간(12칸, 30°씩). 없으면 모든 색상 허용 */
  hues?: boolean[];
}

export const DEFAULT_MODEL: DamageModel = {
  minLuma: 165,
  maxSat: 0.5,
  outlineLuma: 80,
  minRun: 3,
  maxRun: 16,
  // 실제 게임(2026-12-18 진단, 1368×800 창): 공격을 멈춘 락 상태에서도 캐릭터·스킬 효과의 움직임 때문에
  // 판정마다 약 450~1400이 나왔고, 데미지가 뜨면 5000~27000이 나왔다. 그 사이에서 잡음 쪽 최대값의 약 1.8배로 잡는다.
  // (fixture: 02 같은 프레임 밝기만 ±2% 흔들면 약 150, 03 데미지가 8px 떠오르면 약 11900)
  threshold: 2500,
};

/** 보정·저장값이 내려갈 수 있는 가장 낮은 임계값. 실제 락 잡음 최대(약 1400)보다 충분히 높게. */
export const MIN_THRESHOLD = 2000;
/** 보정이 올릴 수 있는 가장 높은 임계값. 높이면 데미지가 드문 순간을 놓쳐 잘못 울릴 수 있다. */
export const MAX_THRESHOLD = 4000;

/** 몇 줄마다 한 줄씩 볼지. 획 높이가 6px 이상이라 2줄 간격이면 충분하다. */
export const ROW_STEP = 2;
/** 외곽선을 찾는 거리(px) */
const FLANK = 3;
/**
 * 직전 판정과 비교할 때 쓰는 느슨한 기준(히스테리시스). 밝기가 조금 흔들려 기준 경계의 획이
 * 생겼다 사라졌다 하는 것을 "새로 생긴 획"으로 세지 않으려고, 직전 판정은 이 기준으로 본다.
 */
const LOOSE = { luma: 20, sat: 0.1, dark: 20, run: 4 } as const;

export interface StrokeMask {
  /** 검사한 영역(이미지 좌표) */
  area: Rect;
  /** (area.top + k*ROW_STEP) 줄의 픽셀 표시(2 기준 통과, 1 느슨한 기준만 통과), 줄마다 area 폭만큼 */
  bits: Uint8Array;
  width: number;
  rows: number;
  /** 기준을 통과한(2) 픽셀 수 */
  count: number;
}

export const hueBin = (r: number, g: number, b: number, mx: number, mn: number) => {
  if (mx === mn) return -1;
  let h: number;
  const d = mx - mn;
  if (mx === r) h = ((g - b) / d + 6) % 6;
  else if (mx === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return Math.floor(h * 2) % 12;
};

/**
 * 영역 안에서 "외곽선 있는 밝은 획" 픽셀을 표시한다. excludes 안의 픽셀은 보지 않는다.
 */
export function strokeMask(img: Img, area: Rect, model: DamageModel = DEFAULT_MODEL, excludes: Rect[] = []): StrokeMask {
  const d = img.data;
  const W = img.width;
  const left = Math.max(0, area.left);
  const right = Math.min(W, area.right);
  const top = Math.max(0, area.top);
  const bottom = Math.min(img.height, area.bottom);
  const width = Math.max(0, right - left);
  const rows = Math.max(0, Math.ceil((bottom - top) / ROW_STEP));
  const bits = new Uint8Array(width * rows);
  // 픽셀 등급: 0 아님, 1 느슨한 기준만 통과, 2 기준 통과
  const fill = new Uint8Array(width);
  const dark = new Uint8Array(width);
  const { minLuma, maxSat, outlineLuma, minRun, maxRun, hues } = model;
  const looseLuma = minLuma - LOOSE.luma;
  const looseSat = maxSat + LOOSE.sat;
  const looseDark = outlineLuma + LOOSE.dark;
  let count = 0;
  for (let k = 0; k < rows; k++) {
    const y = top + k * ROW_STEP;
    let i = (y * W + left) * 4;
    for (let x = 0; x < width; x++, i += 4) {
      const r = d[i];
      const g = d[i + 1];
      const b = d[i + 2];
      const l = (r * 77 + g * 150 + b * 29) >> 8;
      dark[x] = l <= outlineLuma ? 2 : l <= looseDark ? 1 : 0;
      fill[x] = 0;
      if (l >= looseLuma) {
        const mx = r > g ? (r > b ? r : b) : g > b ? g : b;
        const mn = r < g ? (r < b ? r : b) : g < b ? g : b;
        const c = mx - mn;
        if (c <= looseSat * mx && (!hues || c < 24 || hues[hueBin(r, g, b, mx, mn)]))
          fill[x] = l >= minLuma && c <= maxSat * mx ? 2 : 1;
      }
    }
    for (const c of excludes) {
      if (y < c.top || y >= c.bottom) continue;
      for (let x = Math.max(0, c.left - left); x < Math.min(width, c.right - left); x++) {
        fill[x] = 0;
        dark[x] = 0;
      }
    }
    const row = k * width;
    // 느슨한 기준의 획(1)을 먼저 표시하고, 그 안에서 기준을 통과한 획(2)을 덮어쓴다.
    for (let level = 1; level <= 2; level++) {
      const lo = level === 2 ? minRun : Math.max(1, minRun - 1);
      const hi = level === 2 ? maxRun : maxRun + LOOSE.run;
      let x = 0;
      while (x < width) {
        if (fill[x] < level) {
          x++;
          continue;
        }
        let e = x;
        while (e < width && fill[e] >= level) e++;
        const len = e - x;
        if (len >= lo && len <= hi) {
          let dl = false;
          let dr = false;
          for (let j = 1; j <= FLANK; j++) {
            if (x - j >= 0 && dark[x - j] >= level) dl = true;
            if (e - 1 + j < width && dark[e - 1 + j] >= level) dr = true;
          }
          if (dl && dr) {
            bits.fill(level, row + x, row + e);
            if (level === 2) count += len;
          }
        }
        x = e;
      }
    }
  }
  return { area: { left, top, right, bottom }, bits, width, rows, count };
}

/**
 * cur에서 기준을 통과했고 prev의 같은 줄 ±1px에는 느슨한 기준으로도 없는 픽셀 수. 움직이지 않는 글씨·장식은 빠진다.
 * prev가 없거나 영역이 다르면 cur 전체 수.
 */
export function newStrokeCount(cur: StrokeMask, prev: StrokeMask | null): number {
  if (!prev || prev.width !== cur.width || prev.rows !== cur.rows || prev.area.left !== cur.area.left || prev.area.top !== cur.area.top)
    return cur.count;
  const w = cur.width;
  const a = cur.bits;
  const b = prev.bits;
  let n = 0;
  for (let k = 0; k < cur.rows; k++) {
    const row = k * w;
    for (let x = 0; x < w; x++) {
      if (a[row + x] !== 2) continue;
      if (b[row + x] || (x > 0 && b[row + x - 1]) || (x + 1 < w && b[row + x + 1])) continue;
      n++;
    }
  }
  return n;
}

/** 색상 히스토그램 칸: 0~11 = 30°씩, 12 = 무채색(흰·회색) */
export const HUE_BINS = 13;

/**
 * 새로 생긴 획 픽셀의 색 분포를 hist(길이 13)에 더한다(보정용). 더한 픽셀 수를 돌려준다.
 */
export function addNewStrokeColors(img: Img, cur: StrokeMask, prev: StrokeMask | null, hist: number[]): number {
  const same = prev && prev.width === cur.width && prev.rows === cur.rows && prev.area.left === cur.area.left && prev.area.top === cur.area.top;
  const w = cur.width;
  let n = 0;
  for (let k = 0; k < cur.rows; k++) {
    const row = k * w;
    const y = cur.area.top + k * ROW_STEP;
    for (let x = 0; x < w; x++) {
      if (cur.bits[row + x] !== 2) continue;
      if (same) {
        const b = prev!.bits;
        if (b[row + x] || (x > 0 && b[row + x - 1]) || (x + 1 < w && b[row + x + 1])) continue;
      }
      const i = (y * img.width + cur.area.left + x) * 4;
      const r = img.data[i];
      const g = img.data[i + 1];
      const bl = img.data[i + 2];
      const mx = Math.max(r, g, bl);
      const mn = Math.min(r, g, bl);
      hist[mx - mn < 24 ? 12 : hueBin(r, g, bl, mx, mn)]++;
      n++;
    }
  }
  return n;
}

/** 새로 생긴 획 픽셀 중 최대 limit개의 위치(이미지 좌표, 디버그 오버레이용) */
export function newStrokePoints(cur: StrokeMask, prev: StrokeMask | null, limit = 600): number[] {
  const same = prev && prev.width === cur.width && prev.rows === cur.rows && prev.area.left === cur.area.left && prev.area.top === cur.area.top;
  const out: number[] = [];
  const w = cur.width;
  // 고르게 뽑으려고 가로 4px마다 하나만
  for (let k = 0; k < cur.rows && out.length < limit * 2; k++) {
    const row = k * w;
    for (let x = 0; x < w; x += 4) {
      if (cur.bits[row + x] !== 2) continue;
      if (same) {
        const b = prev!.bits;
        if (b[row + x] || (x > 0 && b[row + x - 1]) || (x + 1 < w && b[row + x + 1])) continue;
      }
      out.push(cur.area.left + x, cur.area.top + k * ROW_STEP);
      if (out.length >= limit * 2) break;
    }
  }
  return out;
}
