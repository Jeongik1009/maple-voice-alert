import type { Img, Rect } from "../../core/image";
import { findMinimapFrame, findStatusBars, type MinimapFrame, type StatusBars } from "./anchors";
import { trimContent } from "./trim";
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
  const minimap =
    findMinimapFrame(img, mmBox(ROI_SIZE.minimapMaxWidth + 20, ROI_SIZE.minimapMaxHeight + 40)) ??
    findMinimapFrame(img, mmBox(700, 520));
  if (!minimap) return null;
  const statusBars = findStatusBars(img, {
    left: content.left + Math.floor(cw * 0.2),
    top: content.top + Math.floor(ch * 0.55),
    right: content.left + Math.ceil(cw * 0.8),
    bottom: content.bottom,
  });
  if (!statusBars) return null;

  const top = minimap.top - ANCHOR.mmTop;
  const left = minimap.left !== null ? minimap.left - ANCHOR.mmLeft : content.left;
  const centerX = statusBars.left + ANCHOR.hpToCenterX;
  const right = 2 * centerX - left;
  const bottom = statusBars.mpTop + ANCHOR.mpTopToBottom;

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
