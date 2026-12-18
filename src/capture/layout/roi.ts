import { clipRect, type Rect } from "../../core/image";
import type { Layout } from "./calibrate";

/**
 * 분석 영역. 모두 게임 영역 모서리 기준 오프셋이고, 프레임 안으로 잘린다.
 * 크기 상수는 fixture 01~03 기준(버프 아이콘 4줄 ≈ 위에서 175px, 폭 ≈ 420px)에 여유를 둔 값.
 */
export interface Rois {
  /** 오른쪽 위 버프창 */
  buffBar: Rect;
  /** 왼쪽 위 미니맵 탐색 범위 */
  minimapSearch: Rect;
  /** 아래 가운데 EXP 텍스트(마우스 오버 시 오른쪽으로 길어짐) */
  expText: Rect;
  /** HP/MP 바 주변(앵커 검증용) */
  statusBars: Rect;
}

export const ROI_SIZE = {
  buffBarWidth: 460,
  buffBarHeight: 240,
  /** 실제 화면의 미니맵 테두리는 폭 ~220px, 높이 ~140px. "+"로 키운 경우를 위해 여유를 둔다. */
  minimapMaxWidth: 400,
  minimapMaxHeight: 300,
  expHalfLeft: 300,
} as const;

export function computeRois(L: Layout, frameWidth = L.frameWidth, frameHeight = L.frameHeight): Rois {
  const g = L.game;
  const frame = { left: 0, top: 0, right: frameWidth, bottom: frameHeight };
  const gw = g.right - g.left;
  const gh = g.bottom - g.top;
  const cx = Math.round((g.left + g.right) / 2);
  const hpTop = L.anchors.statusBars.hpTop;
  const mpBottom = L.anchors.statusBars.mpBottom;
  return {
    buffBar: clipRect(
      { left: g.right - ROI_SIZE.buffBarWidth, top: g.top, right: g.right, bottom: g.top + ROI_SIZE.buffBarHeight },
      frame,
    ),
    minimapSearch: clipRect(
      {
        left: g.left,
        top: g.top,
        right: g.left + Math.min(ROI_SIZE.minimapMaxWidth, Math.floor(gw * 0.55)),
        bottom: g.top + Math.min(ROI_SIZE.minimapMaxHeight, Math.floor(gh * 0.7)),
      },
      frame,
    ),
    expText: clipRect({ left: cx - ROI_SIZE.expHalfLeft, top: mpBottom, right: g.right, bottom: g.bottom }, frame),
    statusBars: clipRect({ left: cx - 160, top: hpTop - 12, right: cx + 160, bottom: mpBottom + 12 }, frame),
  };
}
