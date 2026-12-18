import { clipRect, imgRect, type Img, type Rect } from "../../core/image";

/**
 * 미니맵 지도 테두리: 메이플 미니맵의 지도 그림은 (228,228,228) 회색 2px 둥근 사각형으로 둘러싸여 있다.
 * fixture 01~03 모두 같은 색. 맵마다 크기가 달라서 네 변을 따로 찾는다.
 * left/right는 화면 밖으로 잘렸으면 null(손으로 자른 fixture 01).
 * 좌표는 exclusive(right = 마지막 테두리 열 + 1).
 */
export interface MinimapFrame {
  top: number;
  bottom: number;
  left: number | null;
  right: number | null;
  /** 미니맵을 못 찾아 보통 자리로 어림한 값(창 공유 프레임에서만) */
  missing?: true;
}

const FRAME_GRAY = 228;
const FRAME_TOL = 10;
const MIN_LINE = 40;

const isFrameGray = (d: Img["data"], i: number) =>
  Math.abs(d[i] - FRAME_GRAY) <= FRAME_TOL &&
  Math.abs(d[i + 1] - FRAME_GRAY) <= FRAME_TOL &&
  Math.abs(d[i + 2] - FRAME_GRAY) <= FRAME_TOL;

interface Run {
  y: number;
  x0: number;
  x1: number; // exclusive
}

/** 선 위에 미니맵 아이콘(발판, 캐릭터 점 등)이 겹쳐 생긴 끊김은 이 길이까지 이어 본다. */
const MAX_GAP = 16;
/** 이어 붙인 구간에서 실제 회색 픽셀이 차지해야 하는 비율 */
const MIN_COVER = 0.7;

/**
 * 한 줄(행 또는 열)에서 회색 선 구간을 찾는다. 짧은 끊김은 이어 붙이고,
 * 회색 비율이 MIN_COVER 이상인 가장 긴 구간을 돌려준다. [시작, 끝) 또는 null.
 */
function longestLine(len: number, at: (k: number) => boolean, minLen: number): [number, number] | null {
  let best: [number, number] | null = null;
  let segStart = -1;
  let segEnd = -1;
  let covered = 0;
  let runStart = -1;
  const close = () => {
    if (segStart >= 0 && segEnd - segStart >= minLen && covered / (segEnd - segStart) >= MIN_COVER)
      if (!best || segEnd - segStart > best[1] - best[0]) best = [segStart, segEnd];
  };
  for (let k = 0; k <= len; k++) {
    const on = k < len && at(k);
    if (on && runStart < 0) runStart = k;
    if (!on && runStart >= 0) {
      const runEnd = k;
      if (segStart >= 0 && runStart - segEnd <= MAX_GAP) {
        segEnd = runEnd;
        covered += runEnd - runStart;
      } else {
        close();
        segStart = runStart;
        segEnd = runEnd;
        covered = runEnd - runStart;
      }
      runStart = -1;
    }
  }
  close();
  return best;
}

/** 행마다 가장 긴 회색 가로 선을 찾는다. */
function grayRows(img: Img, r: Rect): Run[] {
  const out: Run[] = [];
  const d = img.data;
  for (let y = r.top; y < r.bottom; y++) {
    const base = (y * img.width + r.left) * 4;
    const line = longestLine(r.right - r.left, (k) => isFrameGray(d, base + k * 4), MIN_LINE);
    if (line) out.push({ y, x0: r.left + line[0], x1: r.left + line[1] });
  }
  return out;
}

/** x열에서 y0~y1 사이 회색 세로 선의 길이(끊김 이어 붙임). */
function grayColRun(img: Img, x: number, y0: number, y1: number): number {
  if (x < 0 || x >= img.width) return 0;
  const top = Math.max(0, y0);
  const line = longestLine(Math.min(img.height, y1) - top, (k) => isFrameGray(img.data, ((top + k) * img.width + x) * 4), 1);
  return line ? line[1] - line[0] : 0;
}

/** 연속한 행을 하나의 선(두께 2px 내외)으로 묶는다. */
function groupLines(rows: Run[]): { top: number; bottom: number; x0: number; x1: number }[] {
  const lines: { top: number; bottom: number; x0: number; x1: number }[] = [];
  for (const r of rows) {
    const last = lines[lines.length - 1];
    if (last && r.y === last.bottom && Math.abs(r.x0 - last.x0) <= 6 && Math.abs(r.x1 - last.x1) <= 6) {
      last.bottom = r.y + 1;
      last.x0 = Math.min(last.x0, r.x0);
      last.x1 = Math.max(last.x1, r.x1);
    } else lines.push({ top: r.y, bottom: r.y + 1, x0: r.x0, x1: r.x1 });
  }
  return lines.filter((l) => l.bottom - l.top <= 4);
}

export function findMinimapFrame(img: Img, search?: Rect): MinimapFrame | null {
  const r = clipRect(
    search ?? { left: 0, top: 0, right: Math.min(img.width, 700), bottom: Math.min(img.height, 520) },
    imgRect(img),
  );
  const lines = groupLines(grayRows(img, r));
  for (let a = 0; a < lines.length; a++) {
    const top = lines[a];
    for (let b = a + 1; b < lines.length; b++) {
      const bot = lines[b];
      const h = bot.bottom - top.top;
      if (h < 24) continue;
      const ov = Math.min(top.x1, bot.x1) - Math.max(top.x0, bot.x0);
      const longer = Math.max(top.x1 - top.x0, bot.x1 - bot.x0);
      if (ov < 0.85 * longer) continue;
      // 세로 변: 가로 선 끝 바깥쪽 몇 px 안에서 찾는다(둥근 모서리 때문에 선 끝보다 바깥).
      const need = Math.floor(0.6 * h);
      const x0 = Math.min(top.x0, bot.x0);
      const x1 = Math.max(top.x1, bot.x1);
      let left: number | null = null;
      for (let x = x0 - 6; x <= x0 + 3; x++) {
        if (grayColRun(img, x, top.top, bot.bottom) >= need) {
          left = x;
          break;
        }
      }
      let right: number | null = null;
      for (let x = x1 + 5; x >= x1 - 4; x--) {
        if (grayColRun(img, x, top.top, bot.bottom) >= need) {
          right = x + 1;
          break;
        }
      }
      if (left === null && right === null) continue;
      return { top: top.top, bottom: bot.bottom, left, right };
    }
  }
  return null;
}

/**
 * 아래 가운데 상태바의 HP 바(분홍-빨강)와 그 아래 MP 바(하늘색).
 * 채움 막대의 왼쪽 끝은 HP·MP가 같고, MP 바는 HP 바보다 20px 아래(fixture 01~03 공통).
 * 채움 길이는 HP/MP 양에 따라 바뀌므로 왼쪽 끝과 위쪽 끝만 앵커로 쓴다.
 */
export interface StatusBars {
  left: number;
  hpTop: number;
  mpTop: number;
  mpBottom: number;
}

const isHP = (r: number, g: number, b: number) => r >= 180 && r - g >= 90 && r - b >= 40;
// 03처럼 하얀 효과가 덮이면 MP 바가 옅은 하늘색이 된다.
const isMP = (r: number, g: number, b: number) => b >= 150 && g >= 140 && b - r >= 50;
const MIN_FILL = 20;

interface Bar {
  top: number;
  bottom: number;
  left: number;
}

function findBars(img: Img, r: Rect, test: (r: number, g: number, b: number) => boolean): Bar[] {
  const d = img.data;
  const starts: { y: number; x0: number }[] = [];
  for (let y = r.top; y < r.bottom; y++) {
    let run = 0;
    let i = (y * img.width + r.left) * 4;
    for (let x = r.left; x < r.right; x++, i += 4) {
      if (test(d[i], d[i + 1], d[i + 2])) run++;
      else {
        if (run >= MIN_FILL) starts.push({ y, x0: x - run });
        run = 0;
      }
    }
    if (run >= MIN_FILL) starts.push({ y, x0: r.right - run });
  }
  // 같은 왼쪽 끝(±3)으로 이어지는 행을 막대로 묶는다.
  const bars: Bar[] = [];
  for (const s of starts) {
    const bar = bars.find((b) => b.bottom === s.y && Math.abs(b.left - s.x0) <= 3);
    if (bar) {
      bar.bottom = s.y + 1;
      bar.left = Math.min(bar.left, s.x0);
    } else bars.push({ top: s.y, bottom: s.y + 1, left: s.x0 });
  }
  return bars.filter((b) => b.bottom - b.top >= 10 && b.bottom - b.top <= 22);
}

export function findStatusBars(img: Img, search?: Rect): StatusBars | null {
  const r = clipRect(
    search ?? {
      left: Math.floor(img.width * 0.2),
      top: Math.floor(img.height * 0.55),
      right: Math.ceil(img.width * 0.8),
      bottom: img.height,
    },
    imgRect(img),
  );
  const hp = findBars(img, r, isHP);
  if (hp.length === 0) return null;
  const mp = findBars(img, r, isMP);
  for (const h of hp) {
    const m = mp.find((m) => Math.abs(m.left - h.left) <= 3 && m.top - h.top >= 16 && m.top - h.top <= 26);
    if (m) return { left: h.left, hpTop: h.top, mpTop: m.top, mpBottom: m.bottom };
  }
  return null;
}
