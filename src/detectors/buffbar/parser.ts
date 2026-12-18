import { clipRect, type Img, type Rect } from "../../core/image";

/**
 * 버프창 Parser(FR-2.1): 버프창 ROI에서 아이콘 칸을 모두 찾는다.
 *
 * 칸 모양(fixture 01~04 실측):
 * - 바깥 상자 34×32px. 위·아래 외곽선은 1px, 좌우는 2px 두께, 모서리는 둥글다.
 * - 외곽선 바로 안쪽에 1px 밝은 테두리가 있다. 가로 간격 32px(이웃 칸과 좌우 외곽선이 붙음).
 * - PNG 스크린샷에서는 외곽선이 순검정이지만 실제 창 공유(fixture 04)에서는 색 변환으로 휘도 30~40까지 뜬다.
 *   어두운 맵 배경(남색, 휘도 ~28)과 어둡기만으로는 구분되지 않으므로,
 *   "어두운 선 + 바로 안쪽이 40 이상 밝음"을 변마다 세어 상자 모양으로 판정한다.
 * - 네 변 중 보이는 변이 3개 이상이어야 하고(ROI 가장자리에 잘린 칸은 3변), 3변 이상이 절반 넘게 맞아야 한다.
 *   커서·데미지 숫자에 한 변이 가려져도 찾는다.
 */
export const CELL_W = 34;
export const CELL_H = 32;

export interface Cell {
  /** 바깥 상자(프레임 좌표). ROI 가장자리에 잘렸으면 프레임 밖으로 나갈 수 있다. */
  x: number;
  y: number;
  w: number;
  h: number;
  /** 0~1, 보이는 변의 평균 일치율 */
  score: number;
}

const DARK = 75;
const CONTRAST = 40;
/** 변 길이 중 확인하는 구간(모서리 둥근 부분 제외) */
const H_FROM = 4;
const H_TO = 30;
const V_FROM = 5;
const V_TO = 27;
const MIN_SIDE = 0.5;
const MIN_MEAN = 0.6;

/** 변 하나의 일치율. 보이는 길이가 10px 미만이면 null(그 변은 판정에서 뺀다). */
function coverage(prefix: Int32Array, stride: number, line: number, from: number, to: number, lineCount: number, len: number) {
  if (line < 0 || line >= lineCount) return null;
  const a = Math.max(0, from);
  const b = Math.min(len, to);
  if (b - a < 10) return null;
  const base = line * (stride + 1);
  return (prefix[base + b] - prefix[base + a]) / (b - a);
}

/** 0/1 지도를 줄마다 누적합으로(줄 길이+1 간격). */
function rowPrefix(m: Uint8Array, rows: number, cols: number) {
  const p = new Int32Array(rows * (cols + 1));
  for (let r = 0; r < rows; r++) {
    let acc = 0;
    const o = r * (cols + 1);
    for (let c = 0; c < cols; c++) {
      acc += m[r * cols + c];
      p[o + c + 1] = acc;
    }
  }
  return p;
}

export function findCells(img: Img, roi: Rect): Cell[] {
  const r = clipRect(roi, { left: 0, top: 0, right: img.width, bottom: img.height });
  const w = r.right - r.left;
  const h = r.bottom - r.top;
  if (w < 20 || h < 20) return [];
  const { data, width } = img;
  const l = new Int16Array(w * h);
  for (let y = 0; y < h; y++) {
    let i = ((r.top + y) * width + r.left) * 4;
    for (let x = 0; x < w; x++, i += 4) l[y * w + x] = (data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29) >> 8;
  }
  const at = (x: number, y: number) => l[Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))];
  // 변 종류별 0/1 지도. top: 안쪽이 아래, bottom: 안쪽이 위, left: 안쪽이 오른쪽, right: 안쪽이 왼쪽.
  const top = new Uint8Array(w * h);
  const bot = new Uint8Array(w * h);
  const lef = new Uint8Array(w * h); // 전치(열 우선): lef[x*h+y]
  const rig = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const v = l[y * w + x];
      if (v > DARK) continue;
      const need = v + CONTRAST;
      if (at(x, y + 1) >= need) top[y * w + x] = 1;
      if (at(x, y - 1) >= need) bot[y * w + x] = 1;
      if (at(x + 1, y) >= need) lef[x * h + y] = 1;
      if (at(x - 1, y) >= need) rig[x * h + y] = 1;
    }
  }
  const pt = rowPrefix(top, h, w);
  const pb = rowPrefix(bot, h, w);
  const pl = rowPrefix(lef, w, h);
  const pr = rowPrefix(rig, w, h);

  const found: Cell[] = [];
  for (let y = -6; y < h - 20; y++) {
    for (let x = -4; x < w - 24; x++) {
      const sides = [
        coverage(pt, w, y, x + H_FROM, x + H_TO, h, w),
        coverage(pb, w, y + CELL_H - 1, x + H_FROM, x + H_TO, h, w),
        // 좌우 2px 외곽선 중 안쪽 열(x+1, x+32)에서 잰다.
        coverage(pl, h, x + 1, y + V_FROM, y + V_TO, w, h),
        coverage(pr, h, x + CELL_W - 2, y + V_FROM, y + V_TO, w, h),
      ];
      let n = 0;
      let good = 0;
      let sum = 0;
      for (const s of sides) {
        if (s === null) continue;
        n++;
        sum += s;
        if (s >= MIN_SIDE) good++;
      }
      if (n < 3 || good < 3 || sum / n < MIN_MEAN) continue;
      found.push({ x: r.left + x, y: r.top + y, w: CELL_W, h: CELL_H, score: sum / n });
    }
  }
  // 점수 높은 순으로 겹치는 후보를 지운다(칸 간격 32px의 절반 기준).
  found.sort((a, b) => b.score - a.score);
  const cells: Cell[] = [];
  for (const c of found) if (cells.every((d) => Math.abs(c.x - d.x) >= 16 || Math.abs(c.y - d.y) >= 16)) cells.push(c);
  // 위에서 아래 줄, 줄 안에서는 왼쪽부터
  return cells.sort((a, b) => (Math.abs(a.y - b.y) <= 8 ? a.x - b.x : a.y - b.y));
}

/** 칸 내용(외곽선 안쪽 30×30)을 잘라 낸다. 프레임 밖 부분은 투명(알파 0)으로 둔다. */
export const INNER = { dx: 2, dy: 1, w: 30, h: 30 } as const;

export function cellInner(img: Img, c: Cell): Img {
  const out = new Uint8ClampedArray(INNER.w * INNER.h * 4);
  for (let y = 0; y < INNER.h; y++) {
    const sy = c.y + INNER.dy + y;
    if (sy < 0 || sy >= img.height) continue;
    for (let x = 0; x < INNER.w; x++) {
      const sx = c.x + INNER.dx + x;
      if (sx < 0 || sx >= img.width) continue;
      const si = (sy * img.width + sx) * 4;
      const di = (y * INNER.w + x) * 4;
      out[di] = img.data[si];
      out[di + 1] = img.data[si + 1];
      out[di + 2] = img.data[si + 2];
      out[di + 3] = 255;
    }
  }
  return { data: out, width: INNER.w, height: INNER.h };
}
