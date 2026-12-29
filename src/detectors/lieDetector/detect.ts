import type { Img, Rect } from "../../core/image";

/**
 * 거짓말 탐지기 "발견"(FR-7). 풀지 않는다. 화면에 떴는지만 본다.
 *
 * 원칙(SPEC FR-7):
 * - 게임 화면 전체를 1/2로 줄여서 초당 1회 검사한다.
 * - 범용 "이상한 화면" 추측은 하지 않는다. 알려진 유형마다 그 유형의 특징만 본다.
 * - 유형마다 **단서 2개 이상**이 함께 맞아야 후보가 된다(ok). 3초 연속 판정은 상태 기계가 맡는다.
 *
 * 알려진 유형과 단서(fixture `lie_detector/`, 사용자 제공 그림 포함):
 * - COUNTDOWN_TEXT(2회·5회 클릭): 가운데 정렬된 노란 글줄 3줄 이상 + 그 위 가운데 노란 카운트다운(둘레에 다른 노란 것 없음)
 * - TEXT_CAPTCHA(한글 입력): 반듯한 하늘색 글자 상자(가로로 긴 직사각형) + 상자 전체에 흩어진 빨간 글자
 * - BLUE_CAPTCHA(한글 입력, 파란 판. 2026-12 실제 게임): 진한 빨강 또는 하늘색으로 꽉 찬 글자 그림 띠 + 띠 둘레·위가 고른 파란 판
 *   (+ 판 위 가운데 노란 초 숫자). 판이 반투명이라 뒤 스킬 효과에 노란 글줄은 자주 흐려지지만 판과 띠는 그대로다.
 * - SENTENCE(올바른 문장 고르기): 큰 파란 판 + 같은 폭의 밝은 상자 3개 이상이 세로로 쌓임
 * - MUSHROOM(비올레타 찾기): 짙은 청록 머리띠(가로 막대) + 그 아래 같은 크기 회색 버튼 4개가 한 줄
 * - LD_WINDOW(LIE DETECTOR 창):
 *   - 투명 도형 찾기: 베이지 돌 무늬 판 + 네 변의 어두운 무채색 창 테두리
 *   - 숫자 듣기: 밝은 회색 판 + 어두운 창 테두리 + 파란 재생 버튼(단서 3개 모두)
 *   - 시작 안내("N초 후 거짓말 탐지 미니게임이 시작됩니다"): 같은 폭 청록 띠 2개 + (첫 띠 왼쪽 노란 초 숫자 또는 어두운 판)
 *
 * 입력 크기는 그림마다 다르므로(위키·영상 캡처) 절대 크기 대신 비율로 본다.
 */

/** 카운트다운 숫자 모양 요약 칸 수 */
export const THUMB_W = 10;
export const THUMB_H = 5;

/** 검사 해상도: 원래 화면의 1/2 */
export const LD_SCALE = 2;

export type LieType = "COUNTDOWN_TEXT" | "TEXT_CAPTCHA" | "BLUE_CAPTCHA" | "SENTENCE" | "MUSHROOM" | "LD_WINDOW";

export interface LieCandidate {
  type: LieType;
  /** 원래 해상도 좌표 */
  box: Rect;
  /** 맞은 단서 */
  clues: string[];
  /** 단서 2개 이상 맞음 */
  ok: boolean;
  /** 탈락 이유(근소 탈락 진단용) */
  reason?: string;
  /**
   * COUNTDOWN_TEXT: 카운트다운 숫자 모양 요약(숫자 상자를 가로 THUMB_W × 세로 THUMB_H칸으로 나눈 칸별 평균 밝기).
   * 상태 기계가 직전 검사와 상관계수로 비교한다: 초가 바뀌면 낮아지고, 밝기가 조금 흔들리는 정도로는 그대로다.
   */
  digitThumb?: number[];
  /** COUNTDOWN_TEXT: 카운트다운 숫자 상자(입력 그림 좌표) */
  digits?: Rect;
}

// ---------- 축소 + HSV ----------
interface Small {
  w: number;
  h: number;
  H: Uint16Array; // 0~359
  S: Uint8Array; // 0~255
  V: Uint8Array; // 0~255
}

function shrink(img: Img, area: Rect, f: 1 | 2): Small {
  const w = Math.max(0, Math.floor((area.right - area.left) / f));
  const h = Math.max(0, Math.floor((area.bottom - area.top) / f));
  const H = new Uint16Array(w * h);
  const S = new Uint8Array(w * h);
  const V = new Uint8Array(w * h);
  const d = img.data;
  const W4 = img.width * 4;
  const step = f * 4;
  for (let y = 0; y < h; y++) {
    let a = ((area.top + y * f) * img.width + area.left) * 4;
    let i = y * w;
    for (let x = 0; x < w; x++, a += step, i++) {
      let r: number, g: number, bl: number;
      if (f === 2) {
        const b = a + W4;
        r = (d[a] + d[a + 4] + d[b] + d[b + 4]) >> 2;
        g = (d[a + 1] + d[a + 5] + d[b + 1] + d[b + 5]) >> 2;
        bl = (d[a + 2] + d[a + 6] + d[b + 2] + d[b + 6]) >> 2;
      } else {
        r = d[a];
        g = d[a + 1];
        bl = d[a + 2];
      }
      let mx = r > g ? r : g;
      if (bl > mx) mx = bl;
      let mn = r < g ? r : g;
      if (bl < mn) mn = bl;
      const c = mx - mn;
      let hue = 0;
      if (c > 0) {
        if (mx === r) hue = ((60 * (g - bl)) / c) | 0;
        else if (mx === g) hue = ((60 * (bl - r)) / c + 120) | 0;
        else hue = ((60 * (r - g)) / c + 240) | 0;
        if (hue < 0) hue += 360;
      }
      H[i] = hue;
      S[i] = mx === 0 ? 0 : ((c * 255) / mx) | 0;
      V[i] = mx;
    }
  }
  return { w, h, H, S, V };
}

type Pred = (h: number, s: number, v: number) => boolean;

const maskCache = new WeakMap<Small, Map<Pred, Uint8Array>>();
/** 같은 그림·같은 색 갈래는 한 번만 만든다 */
function makeMask(sm: Small, p: Pred): Uint8Array {
  let c = maskCache.get(sm);
  if (!c) maskCache.set(sm, (c = new Map()));
  const hit = c.get(p);
  if (hit) return hit;
  const m = new Uint8Array(sm.w * sm.h);
  const { H, S, V } = sm;
  for (let i = 0; i < m.length; i++) if (p(H[i], S[i], V[i])) m[i] = 1;
  c.set(p, m);
  return m;
}

// 색 갈래(채도 S는 0~255: 0.45 → 115)
const YELLOW: Pred = (h, s, v) => h >= 32 && h <= 65 && s >= 115 && v >= 150;
const CYAN: Pred = (h, s, v) => h >= 183 && h <= 206 && s >= 115 && v >= 150;
const RED: Pred = (h, s, v) => (h <= 20 || h >= 320) && s >= 76 && v >= 60;
const PANEL_BLUE: Pred = (h, s, v) => h >= 203 && h <= 228 && s >= 128 && v >= 95 && v <= 215;
const BOX_LIGHT: Pred = (_h, s, v) => v >= 150 && s <= 82;
const DEEP_TEAL: Pred = (h, s, v) => h >= 185 && h <= 212 && s >= 153 && v >= 45 && v <= 200;
const BUTTON_GREY: Pred = (_h, s, v) => s <= 31 && v >= 112 && v <= 180;
/** LIE DETECTOR 창 테두리: 무채색에 가까운 어두운 회색 */
const FRAME_DARK: Pred = (_h, s, v) => v >= 22 && v <= 115 && s <= 102;
const BEIGE: Pred = (h, s, v) => h >= 22 && h <= 52 && s >= 76 && s <= 235 && v >= 40 && v <= 215;
const PANEL_LIGHT: Pred = (_h, s, v) => s <= 31 && v >= 165;
const BUTTON_BLUE: Pred = (h, s, v) => h >= 185 && h <= 205 && s >= 153 && v >= 140;
const BAND_TEAL: Pred = (h, s, v) => h >= 180 && h <= 210 && s >= 140 && v >= 55 && v <= 230;
/** 파란 판 한글 입력형의 글자 그림: 진한 빨강(바탕이나 글자) 또는 하늘색. 판의 파랑(색상 205~225)은 들지 않는다. */
const CAPTCHA_INK: Pred = (h, s, v) => (s >= 50 && v >= 80 && (h <= 25 || h >= 325)) || (s >= 60 && v >= 170 && h >= 165 && h <= 205);
/** 파란 판 한글 입력형의 판: 반투명이라 뒤 화면이 비쳐 색이 흔들리므로 PANEL_BLUE보다 넓게 본다(실측 색상 205~225, 채도 150~200) */
const LD_BLUE: Pred = (h, s, v) => h >= 198 && h <= 235 && s >= 90 && v >= 70 && v <= 215;
/** 파란 판 한글 입력형 띠 안의 하늘색·파랑(하늘색 바탕이거나, 빨간 바탕 위의 글자) */
const STRIP_TEAL: Pred = (h, s, v) => h >= 150 && h <= 225 && s >= 60 && v >= 90;
/** 파란 판 위의 옅은 노란 글씨(초 숫자). 판 색이 비쳐 채도가 낮다. */
const SOFT_YELLOW: Pred = (h, s, v) => h >= 35 && h <= 70 && s >= 60 && v >= 140;

// ---------- 연결 요소 ----------
interface Comp {
  left: number;
  top: number;
  right: number; // 제외
  bottom: number; // 제외
  n: number;
}
const cw = (c: Comp) => c.right - c.left;
const ch = (c: Comp) => c.bottom - c.top;
const fill = (c: Comp) => c.n / Math.max(1, cw(c) * ch(c));

/** 8방향 연결 요소. minN 미만은 버린다. */
let stackBuf = new Int32Array(0);
function components(m: Uint8Array, w: number, h: number, minN: number): Comp[] {
  const seen = new Uint8Array(m.length);
  if (stackBuf.length < m.length) stackBuf = new Int32Array(m.length);
  const stack = stackBuf;
  const out: Comp[] = [];
  for (let i = 0; i < m.length; i++) {
    if (!m[i] || seen[i]) continue;
    seen[i] = 1;
    let sp = 0;
    stack[sp++] = i;
    let n = 0;
    let l = w;
    let t = h;
    let r = -1;
    let b = -1;
    while (sp > 0) {
      const j = stack[--sp];
      const x = j % w;
      const y = (j - x) / w;
      n++;
      if (x < l) l = x;
      if (x > r) r = x;
      if (y < t) t = y;
      if (y > b) b = y;
      const y0 = y > 0 ? -1 : 0;
      const y1 = y < h - 1 ? 1 : 0;
      const x0 = x > 0 ? -1 : 0;
      const x1 = x < w - 1 ? 1 : 0;
      for (let dy = y0; dy <= y1; dy++) {
        const base = j + dy * w;
        for (let dx = x0; dx <= x1; dx++) {
          const k = base + dx;
          if (m[k] && !seen[k]) {
            seen[k] = 1;
            stack[sp++] = k;
          }
        }
      }
    }
    if (n >= minN) out.push({ left: l, top: t, right: r + 1, bottom: b + 1, n });
  }
  return out;
}

/** 사각형 안 마스크 비율 */
function ratioIn(m: Uint8Array, w: number, r: Rect): number {
  const l = Math.max(0, Math.round(r.left));
  const t = Math.max(0, Math.round(r.top));
  const rr = Math.min(w, Math.round(r.right));
  const hh = m.length / w;
  const bb = Math.min(hh, Math.round(r.bottom));
  let n = 0;
  let tot = 0;
  for (let y = t; y < bb; y++)
    for (let x = l; x < rr; x++) {
      tot++;
      n += m[y * w + x];
    }
  return tot ? n / tot : 0;
}

// ---------- 유형별 ----------
type SmallCand = { type: LieType; box: Rect; clues: string[]; ok: boolean; reason?: string; digits?: Rect };

/** 가로로만 k칸 번진 마스크(글자들을 한 줄 덩어리로 잇는다) */
function dilateX(m: Uint8Array, w: number, h: number, k: number): Uint8Array {
  const out = new Uint8Array(m.length);
  for (let y = 0; y < h; y++) {
    let last = -1e9;
    const row = y * w;
    for (let x = 0; x < w; x++) {
      if (m[row + x]) last = x;
      if (x - last <= k) out[row + x] = 1;
    }
    last = 1e9;
    for (let x = w - 1; x >= 0; x--) {
      if (m[row + x]) last = x;
      if (last - x <= k) out[row + x] = 1;
    }
  }
  return out;
}

/** 세로로만 k칸 번진 마스크 */
function dilateY(m: Uint8Array, w: number, h: number, k: number): Uint8Array {
  const out = new Uint8Array(m.length);
  for (let x = 0; x < w; x++) {
    let last = -1e9;
    for (let y = 0; y < h; y++) {
      if (m[y * w + x]) last = y;
      if (y - last <= k) out[y * w + x] = 1;
    }
    last = 1e9;
    for (let y = h - 1; y >= 0; y--) {
      if (m[y * w + x]) last = y;
      if (last - y <= k) out[y * w + x] = 1;
    }
  }
  return out;
}

/** 열 방향 잉크 덩어리 수(사각형 안) */
function runsIn(m: Uint8Array, w: number, r: Rect): number {
  let runs = 0;
  let prev = false;
  for (let x = r.left; x < r.right; x++) {
    let any = false;
    for (let y = r.top; y < r.bottom && !any; y++) any = m[y * w + x] === 1;
    if (any && !prev) runs++;
    prev = any;
  }
  return runs;
}

/**
 * 탐지기 글줄 한 줄의 길이 ÷ 높이 상한. 탐지기 안내는 한 줄이 짧다("거짓말 탐지기가"): 클릭형 5.8~11.4, 파란 판 안내 글 14.6 이하.
 * 화면 위쪽 이벤트 진행 글("레벨 범위 몬스터 (챌린저스 …) 2066 / 40000")은 29~38(2026-12-24 오탐).
 */
const MAX_LINE_ASPECT = 20;

/** 2회·5회 클릭: 가운데 정렬된 노란 글줄 3줄 이상 + 그 위 가운데 노란 카운트다운(작은 덩어리, 둘레에 다른 노란 것 없음) */
function countdownText(sm: Small): SmallCand[] {
  const { w, h } = sm;
  const Y = makeMask(sm, YELLOW);
  const D = dilateX(Y, w, h, 8);
  const lineBlobs = components(D, w, h, 40)
    .filter((c) => ch(c) >= 4 && ch(c) <= 32 && cw(c) >= 4 * ch(c) && cw(c) <= MAX_LINE_ASPECT * ch(c))
    .map((c) => ({ c, ink: ratioIn(Y, w, c), runs: runsIn(Y, w, c) }))
    .filter((x) => x.ink >= 0.12 && x.ink <= 0.65 && x.runs >= 5)
    .map((x) => x.c)
    .sort((a, b) => a.top - b.top);
  const out: SmallCand[] = [];
  const used = new Set<Comp>();
  // 7획 숫자처럼 획이 끊긴 숫자도 한 덩어리로: 가로 3칸·세로 2칸 번짐
  const cdComps = lineBlobs.length >= 3 ? components(dilateY(dilateX(Y, w, h, 3), w, h, 2), w, h, 6) : [];
  for (const first of lineBlobs) {
    if (used.has(first)) continue;
    const lines = [first];
    for (const c of lineBlobs) {
      const prev = lines[lines.length - 1];
      if (c === prev || c.top < prev.bottom) continue;
      if (c.top - prev.bottom > 1.6 * ch(prev)) break;
      const maxW = Math.max(cw(c), cw(first));
      if (Math.abs((c.left + c.right) / 2 - (first.left + first.right) / 2) > 0.15 * maxW) continue;
      if (Math.abs(ch(c) - ch(first)) > 0.4 * Math.max(ch(c), ch(first))) continue;
      lines.push(c);
    }
    if (lines.length < 2) continue;
    lines.forEach((l) => used.add(l));
    const bl = Math.min(...lines.map((l) => l.left));
    const br = Math.max(...lines.map((l) => l.right));
    const bw = br - bl;
    const mid = (bl + br) / 2;
    const lh = lines.reduce((a, l) => a + ch(l), 0) / lines.length;
    // 카운트다운: 첫 줄 위, 가운데에 있는 노란 덩어리
    const win = { left: mid - 0.3 * bw, right: mid + 0.3 * bw, top: first.top - 3.5 * lh, bottom: first.top };
    let cd: Rect | null = null;
    let cdWhy = "카운트다운 없음";
    const near = cdComps
      .filter((c) => c.bottom <= win.bottom && c.bottom > win.top && Math.abs((c.left + c.right) / 2 - mid) <= 0.12 * bw && c.right > win.left && c.left < win.right)
      .sort((a, b) => b.bottom - a.bottom);
    for (const pick of near) {
      const box = { left: pick.left, top: pick.top, right: pick.right, bottom: pick.bottom };
      const bh = box.bottom - box.top;
      const bwd = box.right - box.left;
      const n = Math.round(ratioIn(Y, w, box) * bwd * bh);
      const m = Math.max(2, Math.round(0.5 * bh));
      const outer = { left: box.left - m, right: box.right + m, top: box.top - m, bottom: box.bottom };
      const area = (q: Rect) => Math.max(0, Math.min(w, q.right) - Math.max(0, q.left)) * Math.max(0, Math.min(h, q.bottom) - Math.max(0, q.top));
      const ringInk = (ratioIn(Y, w, outer) * area(outer) - n) / Math.max(1, area(outer) - area(box));
      const f = n / Math.max(1, bwd * bh);
      if (bh < 0.5 * lh || bh > 3 * lh) cdWhy = `카운트다운 높이 ${bh}`;
      else if (bwd > 0.35 * bw || bwd / bh < 0.6 || bwd / bh > 3) cdWhy = `카운트다운 모양 ${bwd}×${bh}`;
      else if (f < 0.1 || f > 0.75) cdWhy = `카운트다운 채움 ${f.toFixed(2)}`;
      else if (ringInk > 0.06) cdWhy = `카운트다운 둘레 노란 것 ${Math.round(ringInk * 100)}%`;
      else {
        cd = box;
        break;
      }
    }
    const clues: string[] = [];
    if (lines.length >= 3) clues.push(`노란 글줄 ${lines.length}줄`);
    if (cd) clues.push("카운트다운 숫자");
    const ok = clues.length >= 2;
    out.push({
      type: "COUNTDOWN_TEXT",
      box: { left: Math.min(bl, cd?.left ?? bl), right: Math.max(br, cd?.right ?? br), top: cd?.top ?? first.top, bottom: lines[lines.length - 1].bottom },
      clues,
      ok,
      reason: ok ? undefined : lines.length < 3 ? `노란 글줄 ${lines.length}줄(3줄 필요)` : cdWhy,
      digits: cd ?? undefined,
    });
  }
  return out;
}

/** 덩어리 c 안에서 마스크가 절반 이상 찬 행·열의 가장 긴 연속 구간(붙어 있는 다른 것을 떼어 낸 본체) */
function solidCore(m: Uint8Array, w: number, c: Comp, min = 0.5): Rect | null {
  /** need 이상인 칸의 가장 긴 연속 구간(gap칸 이하 빈틈은 잇는다) */
  const longest = (vals: number[], need: number, gap: number) => {
    let best = [0, -1];
    let s0 = -1;
    let last = -1;
    for (let i = 0; i <= vals.length; i++) {
      const on = i < vals.length && vals[i] >= need;
      if (on) {
        if (s0 < 0 || i - last - 1 > gap) {
          if (s0 >= 0 && last - s0 > best[1] - best[0]) best = [s0, last];
          s0 = i;
        }
        last = i;
      }
    }
    if (s0 >= 0 && last - s0 > best[1] - best[0]) best = [s0, last];
    return best[1] >= best[0] ? best : null;
  };
  const rows: number[] = [];
  for (let y = c.top; y < c.bottom; y++) {
    let n = 0;
    for (let x = c.left; x < c.right; x++) n += m[y * w + x];
    rows.push(n);
  }
  const ry = longest(rows, min * cw(c), 1);
  if (!ry) return null;
  const top = c.top + ry[0];
  const bottom = c.top + ry[1] + 1;
  const cols: number[] = [];
  for (let x = c.left; x < c.right; x++) {
    let n = 0;
    for (let y = top; y < bottom; y++) n += m[y * w + x];
    cols.push(n);
  }
  const rx = longest(cols, min * (bottom - top), 4);
  if (!rx) return null;
  return { left: c.left + rx[0], right: c.left + rx[1] + 1, top, bottom };
}

/** 한글 입력: 반듯한 하늘색 글자 상자 + 상자 전체에 흩어진 빨간 글자 */
function textCaptcha(sm: Small): SmallCand[] {
  const { w, h } = sm;
  const C = makeMask(sm, CYAN);
  const R = makeMask(sm, RED);
  const out: SmallCand[] = [];
  for (const c of components(C, w, h, 150)) {
    const b = solidCore(C, w, c, 0.3);
    if (!b) continue;
    const bw = b.right - b.left;
    const bh = b.bottom - b.top;
    // 진짜 상자 높이는 22칸(0.75배 화면 16칸). 버프 두 줄 사이로 보인 하늘(높이 10)을 뺀다(2026-12-27 진단).
    if (bw < 60 || bh < 13 || bw / bh < 2.5 || bw / bh > 9) continue;
    const clues: string[] = [];
    // 반듯한 상자: 안쪽은 하늘색(+빨간 글자)으로 차 있고, 바깥 둘레는 하늘색이 거의 없다
    const inside = ratioIn(C, w, b) + ratioIn(R, w, b);
    const t = Math.max(2, Math.round(bh * 0.25));
    // 네 바깥 둘레 중 둘째로 큰 값(한 변은 흐림·가장자리 잘림을 봐준다)
    const sides = [
      ratioIn(C, w, { left: b.left, right: b.right, top: b.top - t, bottom: b.top }),
      ratioIn(C, w, { left: b.left, right: b.right, top: b.bottom, bottom: b.bottom + t }),
      ratioIn(C, w, { left: b.left - t, right: b.left, top: b.top, bottom: b.bottom }),
      ratioIn(C, w, { left: b.right, right: b.right + t, top: b.top, bottom: b.bottom }),
    ].sort((p, q) => q - p);
    const ring = sides[1];
    // 네 변의 맨 가장자리 2칸이 또렷하게 차 있는 변의 수. 진짜 상자는 네 변 모두 0.66~0.95,
    // 발판·나무 사이로 보이는 하늘은 가장자리가 들쭉날쭉해 0.6을 넘는 변이 많아야 하나다(2026-12-24 진단).
    const edges = [
      { ...b, bottom: b.top + 2 },
      { ...b, top: b.bottom - 2 },
      { ...b, right: b.left + 2 },
      { ...b, left: b.right - 2 },
    ].filter((q) => ratioIn(C, w, q) + ratioIn(R, w, q) >= 0.6).length;
    if (inside >= 0.5 && ring <= 0.25 && edges >= 3) clues.push("반듯한 하늘색 글자 상자");
    // 빨간 글자: 상자를 다섯 칸으로 나눠 네 칸 이상에 있음
    let parts = 0;
    for (let k = 0; k < 5; k++) {
      const r = ratioIn(R, w, { left: b.left + (k * bw) / 5, right: b.left + ((k + 1) * bw) / 5, top: b.top, bottom: b.bottom });
      if (r >= 0.02) parts++;
    }
    if (parts >= 4) clues.push(`빨간 글자(${parts}/5칸)`);
    const ok = clues.length >= 2;
    out.push({
      type: "TEXT_CAPTCHA",
      box: b,
      clues,
      ok,
      reason: ok ? undefined : `상자 안 ${Math.round(inside * 100)}% 둘레 ${Math.round(ring * 100)}% 또렷한 변 ${edges} 빨간 칸 ${parts}`,
    });
  }
  return out;
}

/**
 * 파란 판 한글 입력형: 빨강·하늘색으로 꽉 찬 가로 띠(글자 그림)를 먼저 찾고, 그 둘레가 고른 파란 판인지 본다.
 * 실제 화면(1366×768 게임)에서 판 약 238×220, 띠 약 196×45, 띠는 판 아래쪽, 판 위 가운데에 노란 초 숫자.
 */
function blueCaptcha(sm: Small): SmallCand[] {
  const { w, h } = sm;
  const K = makeMask(sm, CAPTCHA_INK);
  const P = makeMask(sm, LD_BLUE);
  const out: SmallCand[] = [];
  for (const c of components(dilateX(K, w, h, 2), w, h, 120)) {
    if (cw(c) < 40) continue;
    const b = solidCore(K, w, c, 0.4);
    if (!b) continue;
    const sw = b.right - b.left;
    const sh = b.bottom - b.top;
    // 진짜 띠는 196×44(가로:세로 4.3~4.5, 1/2 그림에서 98×22). 0.75배 화면까지만 보고, 그보다 작은 칭호·이름표 띠(높이 약 18)는 뺀다.
    if (sw < 60 || sh < 13 || sw / sh < 3 || sw / sh > 6.5) continue;
    const ink = ratioIn(K, w, b);
    if (ink < 0.55) continue;
    // 진짜 글자 그림 띠는 반듯한 사각형이라 맨 위·아래 두 줄이 꽉 찬다(실측 0.82~0.98).
    // 벽의 하늘색 빛 무늬(오디움 실험실 로봇 머리)는 위아래가 둥글어 0.5 안팎. 왼·오른 끝은 1/2 축소 위상에 따라 흔들려 보지 않는다.
    const rowTop = ratioIn(K, w, { ...b, bottom: b.top + 1 });
    const rowBottom = ratioIn(K, w, { ...b, top: b.bottom - 1 });
    if (Math.min(rowTop, rowBottom) < 0.6) continue;
    // 판 전체(띠 위 안내 글줄·초 숫자 자리)가 화면 안에 있어야 한다. 화면 위 끝에 걸린 무늬는 판이 잘려 보이지 않으므로 판정하지 않는다.
    if (b.top - Math.round(0.55 * sw) < 0) continue;
    const m = Math.max(3, Math.round(0.08 * sw));
    // 띠 양옆 여백과 띠 위쪽(안내 글줄이 있는 곳)이 파란 판.
    const left = ratioIn(P, w, { left: b.left - m, right: b.left - 1, top: b.top, bottom: b.bottom });
    const right = ratioIn(P, w, { left: b.right + 1, right: b.right + m, top: b.top, bottom: b.bottom });
    const above = ratioIn(P, w, { left: b.left - m, right: b.right + m, top: b.top - Math.round(0.55 * sw), bottom: b.top - 2 });
    // 띠 아래에도 판이 이어진다(진짜 판은 띠 높이만큼 더 있음).
    const below = ratioIn(P, w, { left: b.left - m, right: b.right + m, top: b.bottom + 1, bottom: b.bottom + Math.round(0.2 * sw) });
    // 띠는 하늘색 바탕에 빨간 글자이거나 빨간 바탕이라, 어느 쪽이든 빨강이 있다(실측 5% 이상).
    const red = ratioIn(makeMask(sm, RED), w, b);
    // 빨간 바탕이어도 글자는 하늘색·파랑이다(실측 8% 이상). 빨간 칭호 띠("MVP 레드" 등)는 글자가 흰색이라 0%.
    const teal = ratioIn(makeMask(sm, STRIP_TEAL), w, b);
    const clues = ["빨강·하늘색 글자 그림"];
    // 파란 맵 + 하늘색 스킬 효과(2026-12-26 '최하층 통로 6' 오탐)와의 실측 차이:
    //   진짜(배경 15% 비침 포함) 옆 85%↑ 위 73%↑ 아래 91%↑ 빨강 5%↑ / 오탐 옆 66~99% 위 41~90% 아래 11~59% 빨강 0%
    const panel = Math.min(left, right) >= 0.45 && above >= 0.4 && below >= 0.65 && red >= 0.02 && teal >= 0.04;
    if (panel) clues.push("파란 판");
    // 초 숫자: 띠 위 판의 위쪽, 가운데 옅은 노란 덩어리
    let digits: Rect | undefined;
    const mid = (b.left + b.right) / 2;
    const win = { left: mid - 0.2 * sw, right: mid + 0.2 * sw, top: b.top - Math.round(0.95 * sw), bottom: b.top - Math.round(0.4 * sw) };
    const Y = makeMask(sm, SOFT_YELLOW);
    const wl = Math.max(0, Math.floor(win.left));
    const wt = Math.max(0, Math.floor(win.top));
    const wr = Math.min(w, Math.ceil(win.right));
    const wb = Math.min(h, Math.ceil(win.bottom));
    if (panel && wr > wl && wb > wt) {
      // 창 안의 노란 칸을 감싸는 상자
      let l = wr, t = wb, r = -1, bt = -1, n = 0;
      for (let y = wt; y < wb; y++)
        for (let x = wl; x < wr; x++)
          if (Y[y * w + x]) {
            n++;
            if (x < l) l = x;
            if (x > r) r = x;
            if (y < t) t = y;
            if (y > bt) bt = y;
          }
      const dh = bt - t + 1;
      const dw = r - l + 1;
      if (n >= 12 && dh >= 0.04 * sw && dh <= 0.2 * sw && dw <= 0.3 * sw && Math.abs((l + r) / 2 - mid) <= 0.1 * sw) {
        clues.push("노란 초 숫자");
        digits = { left: l, top: t, right: r + 1, bottom: bt + 1 };
      }
    }
    const ok = panel;
    out.push({
      type: "BLUE_CAPTCHA",
      box: { left: b.left - m, right: b.right + m, top: digits?.top ?? b.top - Math.round(0.55 * sw), bottom: b.bottom },
      clues,
      ok,
      reason: ok ? undefined : `띠 옆 파랑 ${Math.round(Math.min(left, right) * 100)}% 위 ${Math.round(above * 100)}% 아래 ${Math.round(below * 100)}% 빨강 ${Math.round(red * 100)}% 하늘 ${Math.round(teal * 100)}%`,
    });
  }
  return out;
}

/** 문장 고르기: 같은 폭 밝은 상자 3개 이상이 세로로 쌓임 + 상자들 둘레(좌우 여백·상자 사이)가 파란 판 */
function sentence(sm: Small): SmallCand[] {
  const { w, h } = sm;
  const Lm = makeMask(sm, BOX_LIGHT);
  const boxes = components(Lm, w, h, 30).filter((c) => cw(c) >= 50 && cw(c) / ch(c) >= 4 && fill(c) >= 0.55);
  if (boxes.length < 3) return [];
  const B = makeMask(sm, PANEL_BLUE);
  const out: SmallCand[] = [];
  const used = new Set<Comp>();
  boxes.sort((a, b) => a.top - b.top);
  for (const a of boxes) {
    if (used.has(a)) continue;
    const stack = [a];
    for (const c of boxes) {
      const prev = stack[stack.length - 1];
      if (c === a || c.top < prev.bottom) continue;
      if (c.top - prev.bottom > 2 * ch(prev)) break;
      if (Math.abs(cw(c) - cw(a)) <= 0.12 * cw(a) && Math.abs(c.left - a.left) <= 0.06 * cw(a)) stack.push(c);
    }
    if (stack.length < 3) continue;
    stack.forEach((c) => used.add(c));
    const r = { left: a.left, right: Math.max(...stack.map((c) => c.right)), top: a.top, bottom: stack[stack.length - 1].bottom };
    const m = Math.max(3, Math.round(0.06 * (r.right - r.left)));
    // 좌우 여백과 상자 사이 틈의 파랑 비율
    let blueN = 0;
    let tot = 0;
    const add = (q: Rect) => {
      const area = Math.max(0, q.right - q.left) * Math.max(0, q.bottom - q.top);
      blueN += ratioIn(B, w, q) * area;
      tot += area;
    };
    add({ left: r.left - m, right: r.left, top: r.top, bottom: r.bottom });
    add({ left: r.right, right: r.right + m, top: r.top, bottom: r.bottom });
    for (let i = 1; i < stack.length; i++) add({ left: r.left, right: r.right, top: stack[i - 1].bottom, bottom: stack[i].top });
    const blue = tot ? blueN / tot : 0;
    const clues = [`밝은 상자 ${stack.length}개`];
    if (blue >= 0.5) clues.push("파란 판");
    const ok = clues.length >= 2;
    out.push({ type: "SENTENCE", box: { left: r.left - m, right: r.right + m, top: r.top, bottom: r.bottom }, clues, ok, reason: ok ? undefined : `둘레 파랑 ${Math.round(blue * 100)}%` });
  }
  return out;
}

/** 비올레타 찾기: 짙은 청록 머리띠 + 아래 회색 버튼 4개 한 줄 */
function mushroom(sm: Small): SmallCand[] {
  const { w, h } = sm;
  const T = makeMask(sm, DEEP_TEAL);
  const bars = components(T, w, h, 300).filter((c) => cw(c) >= 110 && cw(c) / ch(c) >= 6 && fill(c) >= 0.45);
  if (!bars.length) return [];
  const G = makeMask(sm, BUTTON_GREY);
  const grey = components(G, w, h, 20);
  const out: SmallCand[] = [];
  for (const bar of bars) {
    const bw = cw(bar);
    const btn = grey.filter(
      (c) =>
        c.top >= bar.bottom &&
        c.top <= bar.bottom + 1.2 * bw &&
        c.left >= bar.left - 0.1 * bw &&
        c.right <= bar.right + 0.1 * bw &&
        cw(c) >= 0.12 * bw &&
        cw(c) <= 0.35 * bw &&
        cw(c) / ch(c) >= 1.6 &&
        cw(c) / ch(c) <= 6 &&
        fill(c) >= 0.5,
    );
    // 같은 줄(가운데 높이 비슷) + 비슷한 폭인 것 4개
    let row: Comp[] = [];
    for (const a of btn) {
      const same = btn.filter((c) => Math.abs((c.top + c.bottom) / 2 - (a.top + a.bottom) / 2) <= 0.5 * ch(a) && Math.abs(cw(c) - cw(a)) <= 0.2 * cw(a));
      if (same.length > row.length) row = same;
    }
    const span = row.length ? Math.max(...row.map((c) => c.right)) - Math.min(...row.map((c) => c.left)) : 0;
    const clues = ["청록 머리띠"];
    const okRow = row.length >= 4 && row.length <= 5 && span >= 0.7 * bw;
    if (okRow) clues.push("회색 버튼 4개");
    out.push({
      type: "MUSHROOM",
      box: { left: bar.left, top: bar.top, right: bar.right, bottom: okRow ? Math.max(...row.map((c) => c.bottom)) : bar.bottom },
      clues,
      ok: okRow,
      reason: okRow ? undefined : `회색 버튼 ${row.length}개`,
    });
  }
  return out;
}

/** LIE DETECTOR 창: 어두운 무채색 테두리로 둘러싼 판 + 판 내용 */
function ldWindow(sm: Small): SmallCand[] {
  const { w, h } = sm;
  const out: SmallCand[] = [];
  /**
   * 판 네 변마다 바깥쪽(0~8칸)으로 훑어, 그 변 길이의 70% 이상이 어두운 무채색인 줄이 2줄 연달아 있으면 "테두리 있음".
   * 돌려주는 값 = 테두리가 있는 변의 비율(0~1). 판 가장자리 몇 칸이 덜 잡혀도(흐림) 바깥쪽에서 찾는다.
   */
  const framed = (r: Rect) => {
    const F = makeMask(sm, FRAME_DARK);
    const line = (q: Rect) => ratioIn(F, w, q);
    const sides = [
      (d: number) => line({ left: r.left, right: r.right, top: r.top - 1 - d, bottom: r.top - d }),
      (d: number) => line({ left: r.left, right: r.right, top: r.bottom + d, bottom: r.bottom + d + 1 }),
      (d: number) => line({ left: r.left - 1 - d, right: r.left - d, top: r.top, bottom: r.bottom }),
      (d: number) => line({ left: r.right + d, right: r.right + d + 1, top: r.top, bottom: r.bottom }),
    ];
    let n = 0;
    for (const at of sides) {
      let run = 0;
      for (let d = -2; d <= 8; d++) {
        run = at(d) >= 0.7 ? run + 1 : 0;
        if (run >= 2) break;
      }
      if (run >= 2) n++;
    }
    return n / 4;
  };
  // 1) 베이지 돌 무늬(투명 도형 찾기)
  const K = makeMask(sm, BEIGE);
  for (const comp of components(K, w, h, 3000)) {
    // 바깥 배경의 베이지(사막 맵 등)와 이어져도 판 본체(행·열의 절반 이상이 베이지)만 떼어 본다
    const c = solidCore(K, w, comp, 0.5);
    if (!c || c.right - c.left < 90 || c.bottom - c.top < 60 || ratioIn(K, w, c) < 0.55) continue;
    const ring = framed(c);
    const clues = ["베이지 돌 무늬 판"];
    if (ring >= 0.75) clues.push("어두운 창 테두리");
    out.push({ type: "LD_WINDOW", box: c, clues, ok: clues.length >= 2, reason: clues.length >= 2 ? undefined : `테두리 ${ring * 4}/4변` });
  }
  // 2) 밝은 회색 판 + 파란 버튼(숫자 듣기)
  const P = makeMask(sm, PANEL_LIGHT);
  const BB = makeMask(sm, BUTTON_BLUE);
  let blueComps: Comp[] | null = null;
  for (const c of components(P, w, h, 3000)) {
    if (cw(c) < 90 || ch(c) < 70 || fill(c) < 0.35) continue;
    const ring = framed(c);
    blueComps ??= components(BB, w, h, 40);
    const blue = blueComps.filter(
      (b) => b.left >= c.left && b.right <= c.right && b.top >= c.top && b.bottom <= c.bottom && cw(b) >= 0.15 * cw(c) && cw(b) / ch(b) >= 0.8 && cw(b) / ch(b) <= 3 && fill(b) >= 0.5,
    );
    const clues = ["밝은 회색 판"];
    if (ring >= 0.75) clues.push("어두운 창 테두리");
    if (blue.length) clues.push("파란 재생 버튼");
    const ok = clues.length >= 3;
    out.push({ type: "LD_WINDOW", box: c, clues, ok, reason: ok ? undefined : `테두리 ${ring * 4}/4변, 파란 버튼 ${blue.length}` });
  }
  // 3) 청록 띠 2개가 같은 폭으로 위아래(시작 안내): 첫 띠 왼쪽에 큰 노란 숫자("N초 후") 또는 띠 둘레가 어두운 판
  // 진짜 띠 폭은 126칸(0.75배 화면 94칸). 장비 설명창 옆으로 보인 청록 벽(폭 63)을 뺀다(2026-12-27 진단).
  const T = makeMask(sm, BAND_TEAL);
  const Y = makeMask(sm, YELLOW);
  const bands = components(T, w, h, 200).filter((c) => cw(c) >= 80 && cw(c) / ch(c) >= 2 && cw(c) / ch(c) <= 12 && fill(c) >= 0.55);
  let yComps: Comp[] | null = null;
  for (const a of bands) {
    const b = bands.find(
      (x) => x !== a && x.top >= a.bottom && x.top - a.bottom <= 1.5 * ch(a) && Math.abs(x.left - a.left) <= 0.06 * cw(a) && Math.abs(x.right - a.right) <= 0.06 * cw(a),
    );
    if (!b) continue;
    const r = { left: Math.min(a.left, b.left), right: Math.max(a.right, b.right), top: a.top, bottom: b.bottom };
    const clues = ["청록 띠 2개"];
    const F = makeMask(sm, FRAME_DARK);
    const side = Math.min(
      ratioIn(F, w, { left: r.left - 4, right: r.left, top: r.top, bottom: r.bottom }),
      ratioIn(F, w, { left: r.right, right: r.right + 4, top: r.top, bottom: r.bottom }),
    );
    if (side >= 0.6) clues.push("어두운 창 판");
    // 첫 띠 왼쪽 1/6 안의 노란 숫자: 띠 높이의 절반 이상, 세로로 긴 덩어리
    yComps ??= components(Y, w, h, 8);
    const digit = yComps.find(
      (d) => d.left >= a.left && d.right <= a.left + cw(a) / 6 && d.top >= a.top - 2 && d.bottom <= a.bottom + 2 && ch(d) >= 0.5 * ch(a) && ch(d) >= cw(d),
    );
    if (digit) clues.push("노란 초 숫자");
    const ok = clues.length >= 2;
    out.push({ type: "LD_WINDOW", box: r, clues, ok, reason: ok ? undefined : `둘레 어두움 ${Math.round(side * 100)}%, 노란 숫자 없음` });
  }
  return out;
}

/**
 * area 안에서 거짓말 탐지기 후보를 찾는다. ok가 하나라도 있으면 "이번 검사에서 보임".
 * 근소 탈락(단서 1개)도 함께 돌려준다(진단 기록용).
 * - scale: 2면 원래 해상도 그림을 여기서 1/2로 줄인다. 1이면 이미 1/2로 줄인 그림(Worker가 drawImage로 줄여 넘김).
 *   돌려주는 상자는 입력 그림 좌표다.
 */
export function findLieDetector(img: Img, area: Rect, scale: 1 | 2 = LD_SCALE): LieCandidate[] {
  const sm = shrink(img, area, scale);
  if (sm.w < 40 || sm.h < 40) return [];
  const all = [...countdownText(sm), ...textCaptcha(sm), ...blueCaptcha(sm), ...sentence(sm), ...mushroom(sm), ...ldWindow(sm)];
  const f = scale;
  return all.map((c) => {
    const out: LieCandidate = {
      type: c.type,
      clues: c.clues,
      ok: c.ok,
      box: { left: area.left + c.box.left * f, top: area.top + c.box.top * f, right: area.left + c.box.right * f, bottom: area.top + c.box.bottom * f },
    };
    if (c.reason) out.reason = c.reason;
    // 카운트다운 숫자 모양 요약: 1초마다 바뀌는지 상태 기계가 본다(밝기 V의 칸별 평균, 상자 둘레 2칸 포함)
    if (c.digits) {
      const d = { left: c.digits.left - 2, top: c.digits.top - 2, right: c.digits.right + 2, bottom: c.digits.bottom + 2 };
      const thumb: number[] = [];
      for (let gy = 0; gy < THUMB_H; gy++)
        for (let gx = 0; gx < THUMB_W; gx++) {
          const x0 = Math.max(0, Math.floor(d.left + ((d.right - d.left) * gx) / THUMB_W));
          const x1 = Math.min(sm.w, Math.max(x0 + 1, Math.floor(d.left + ((d.right - d.left) * (gx + 1)) / THUMB_W)));
          const y0 = Math.max(0, Math.floor(d.top + ((d.bottom - d.top) * gy) / THUMB_H));
          const y1 = Math.min(sm.h, Math.max(y0 + 1, Math.floor(d.top + ((d.bottom - d.top) * (gy + 1)) / THUMB_H)));
          let sum = 0;
          let n = 0;
          for (let y = y0; y < y1; y++)
            for (let x = x0; x < x1; x++) {
              sum += sm.V[y * sm.w + x];
              n++;
            }
          thumb.push(n ? Math.round(sum / n) : 0);
        }
      out.digitThumb = thumb;
      out.digits = { left: area.left + c.digits.left * f, top: area.top + c.digits.top * f, right: area.left + c.digits.right * f, bottom: area.top + c.digits.bottom * f };
    }
    return out;
  });
}
