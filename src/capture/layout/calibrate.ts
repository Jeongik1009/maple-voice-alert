import type { Img, Rect } from "../../core/image";
import { findMinimapFrame, findStatusBars, type MinimapFrame, type StatusBars } from "./anchors";
import { lineStat, trimContent } from "./trim";
import { ROI_SIZE } from "./roi";

/**
 * 앵커와 게임 영역 모서리 사이의 거리(px).
 * 사용자 PC의 실제 창 공유 프레임(진단 리포트, 1368×800 창모드와 1920×1080)에서 측정했다.
 * fixture 04: 위 테두리 1px + 제목 표시줄 30px 아래로 게임 1366×768(x 1~1366, y 31~798).
 * 두 해상도에서 미니맵 테두리 폭이 같아(210px) UI 크기는 해상도와 무관하다는 가정(§11 #1)도 맞았다.
 */
export const ANCHOR = {
  /** 게임 왼쪽 끝 → 미니맵 테두리 왼쪽 */
  mmLeft: 7,
  /** 게임 위쪽 끝 → 미니맵 테두리 위쪽 */
  mmTop: 68,
  /** HP 채움 왼쪽 끝 → 게임 가로 중앙 */
  hpToCenterX: 94,
  /**
   * MP 채움 위쪽 끝 → 게임 아래쪽 끝.
   * HP 위쪽 끝은 둥근 모서리 때문에 프레임마다 1px씩 흔들려(745/746) 더 안정적인 MP 쪽을 쓴다.
   */
  mpTopToBottom: 34,
} as const;

/**
 * 창 공유 프레임의 테두리: 위 1px + 제목 표시줄 30px, 좌우·아래 1px.
 * fixture 04(1366×768), 사용자 진단 1282×752(1280×720)·1026×800(1024×768, fixture 06)에서 같았다.
 */
const TITLE = { min: 18, max: 60, uniform: 0.7 } as const;
/** 제목 표시줄 색과 이만큼(채널별) 가까우면 같은 띠. 맨 아래 경계선 1줄은 색이 조금 다르다(fixture 04: 227,252,241). */
const NEAR = 24;

/**
 * 창 공유 프레임이면 테두리 안쪽을 게임 영역으로 돌려준다.
 * 조건: MP 바로 계산한 게임 아래 끝이 프레임 아래 끝 - 1px(±2)이고, 맨 위에 한 가지 색이 대부분인 제목 표시줄 띠가 있다.
 * 미니맵 창이 모서리에서 떨어져 있거나(1024×768, fixture 06) HP 바가 가운데에서 벗어나 있어도(1280×720) 정확하다.
 */
function windowGame(img: Img, bottomFromBars: number): Rect | null {
  if (Math.abs(bottomFromBars - (img.height - 1)) > 2) return null;
  const step = Math.max(1, Math.floor(img.width / 600));
  const first = lineStat(img, true, 1, 0, img.width, step);
  if (first.modeFrac < TITLE.uniform) return null;
  // 제목 표시줄 색(양자화 값의 대표색)과 비슷한 픽셀 비율. 아래쪽 몇 줄은 색이 아주 조금 달라진다(fixture 04).
  const tr = ((first.mode >> 10) & 31) * 8 + 4;
  const tg = ((first.mode >> 5) & 31) * 8 + 4;
  const tb = (first.mode & 31) * 8 + 4;
  const near = (y: number) => {
    let n = 0;
    let k = 0;
    for (let x = 0; x < img.width; x += step, n++) {
      const i = (y * img.width + x) * 4;
      if (Math.abs(img.data[i] - tr) <= NEAR && Math.abs(img.data[i + 1] - tg) <= NEAR && Math.abs(img.data[i + 2] - tb) <= NEAR) k++;
    }
    return k / n;
  };
  let y = 2;
  while (y < TITLE.max + 2 && near(y) >= TITLE.uniform) y++;
  const title = y - 1;
  if (title < TITLE.min || title > TITLE.max) return null;
  return { left: 1, top: y, right: img.width - 1, bottom: img.height - 1 };
}

/** 미니맵을 못 찾은 창 공유 프레임에서 쓰는 어림 자리(게임 왼쪽 위 기준, fixture 04 측정: 위 68·아래 144·오른쪽 222) */
const MISSING_MINIMAP = { top: 60, bottom: 160, left: 4, right: 230 } as const;

export interface Layout {
  frameWidth: number;
  frameHeight: number;
  /** 게임 화면 영역(프레임 좌표). 손으로 자른 이미지에서는 프레임 밖으로 조금 나갈 수 있다. */
  game: Rect;
  /** 테두리·제목 표시줄을 걷어낸 내용 영역 */
  content: Rect;
  anchors: { minimap: MinimapFrame; statusBars: StatusBars };
}

function meanLumaAndSpread(img: Img): { mean: number; spread: number } {
  const d = img.data;
  const step = Math.max(4, Math.floor((img.width * img.height) / 20000)) * 4;
  let n = 0;
  let s = 0;
  let s2 = 0;
  for (let i = 0; i < d.length; i += step) {
    const l = (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8;
    s += l;
    s2 += l * l;
    n++;
  }
  const mean = s / n;
  return { mean, spread: Math.sqrt(Math.max(0, s2 / n - mean * mean)) };
}

/** 프레임에서 게임 영역을 찾는다. 미니맵 테두리와 HP/MP 바가 모두 보여야 성공. */
export function calibrate(img: Img): Layout | null {
  if (img.width < 400 || img.height < 300) return null;
  const { mean, spread } = meanLumaAndSpread(img);
  if (mean < 10 || spread < 4) return null;

  const content = trimContent(img);
  const cw = content.right - content.left;
  const ch = content.bottom - content.top;
  if (cw < 400 || ch < 300) return null;

  // 평소 크기의 미니맵은 왼쪽 위 작은 범위에서 찾고, "+"로 크게 키운 경우에만 넓혀 다시 찾는다.
  const mmBox = (w: number, h: number) => ({
    left: content.left,
    top: content.top,
    right: content.left + Math.min(w, Math.floor(cw * 0.55)),
    bottom: content.top + Math.min(h, Math.floor(ch * 0.7)),
  });
  const found =
    findMinimapFrame(img, mmBox(ROI_SIZE.minimapMaxWidth + 20, ROI_SIZE.minimapMaxHeight + 40)) ??
    findMinimapFrame(img, mmBox(700, 520));
  const statusBars = findStatusBars(img, {
    left: content.left + Math.floor(cw * 0.2),
    top: content.top + Math.floor(ch * 0.55),
    right: content.left + Math.ceil(cw * 0.8),
    bottom: content.bottom,
  });
  if (!statusBars) return null;

  const barsBottom = statusBars.mpTop + ANCHOR.mpTopToBottom;
  // 창 공유면 창 테두리로 정한다. 아니면(손으로 자른 스크린샷 등) 앵커로 정한다.
  const win = windowGame(img, barsBottom);
  // (v0.7) 창 공유 프레임은 미니맵 없이도 게임 영역을 정할 수 있다. 미니맵을 접어 둔 채 시작해도
  // 다른 알림은 동작하고, 룬 판정이 "미니맵을 찾지 못했습니다"를 알린다. 미니맵 앵커는 보통 자리로 어림한다.
  if (!found && !win) return null;
  const minimap: MinimapFrame = found ?? {
    top: win!.top + MISSING_MINIMAP.top,
    bottom: win!.top + MISSING_MINIMAP.bottom,
    left: win!.left + MISSING_MINIMAP.left,
    right: win!.left + MISSING_MINIMAP.right,
    missing: true,
  };
  const top = win ? win.top : minimap.top - ANCHOR.mmTop;
  const left = win ? win.left : minimap.left !== null ? minimap.left - ANCHOR.mmLeft : content.left;
  const right = win ? win.right : 2 * (statusBars.left + ANCHOR.hpToCenterX) - left;
  const bottom = win ? win.bottom : barsBottom;

  // 앵커끼리 말이 안 되면(미니맵이 HP 바보다 아래 등) 실패
  if (bottom - top < 300 || right - left < 400) return null;
  if (statusBars.hpTop <= minimap.bottom) return null;

  return {
    frameWidth: img.width,
    frameHeight: img.height,
    game: { left, top, right, bottom },
    content,
    anchors: { minimap, statusBars },
  };
}
