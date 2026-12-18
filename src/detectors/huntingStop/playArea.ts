import { clipRect, type Rect } from "../../core/image";
import type { Layout } from "../../capture/layout/calibrate";
import type { Rois } from "../../capture/layout/roi";

/**
 * 사냥 판정 영역(FR-6.3): 게임 영역에서 화면 UI를 뺀 곳.
 * 모두 앵커(미니맵 테두리, HP/MP 바) 기준 오프셋이다(fixture 01~05에서 측정).
 */
export const PLAY = {
  /** HP 바 위쪽 → 아래 UI(퀵슬롯·채팅·상태바) 위쪽까지 거리. 02·03·04에서 퀵슬롯 위쪽이 HP 바보다 약 25px 위 */
  bottomAboveHp: 30,
  /** 미니맵 아래 막대·버튼(빠른 이동 등)까지 */
  belowMinimap: 40,
  /** 미니맵 오른쪽 여유 */
  rightOfMinimap: 8,
  /** 미니맵 왼쪽 끝이 잘린 경우의 기본 폭 */
  minimapFallbackWidth: 230,
} as const;

export interface PlayArea {
  area: Rect;
  /** 판정에서 빼는 영역: 버프창(타이머가 매초 바뀜), 미니맵(점이 움직임) */
  excludes: Rect[];
}

/**
 * liveMinimap: 룬 판정이 지금 쓰는 미니맵 안쪽 영역(M3). 맵이 바뀌어 미니맵이 처음보다 커졌으면 그만큼 더 뺀다.
 * (게임 영역을 처음 정할 때의 미니맵만 빼면, 커진 미니맵 안에서 움직이는 점이 데미지로 잡힐 수 있다)
 */
export function playArea(L: Layout, rois: Rois, liveMinimap: Rect | null = null): PlayArea {
  const g = L.game;
  const frame = { left: 0, top: 0, right: L.frameWidth, bottom: L.frameHeight };
  const mm = L.anchors.minimap;
  const area = clipRect({ left: g.left, top: g.top, right: g.right, bottom: L.anchors.statusBars.hpTop - PLAY.bottomAboveHp }, frame);
  let mmRight = mm.right ?? (mm.left ?? g.left) + PLAY.minimapFallbackWidth;
  let mmBottom = mm.bottom;
  if (liveMinimap) {
    // 안쪽 영역 → 테두리 바깥(2px)
    mmRight = Math.max(mmRight, liveMinimap.right + 2);
    mmBottom = Math.max(mmBottom, liveMinimap.bottom + 2);
  }
  const minimap = clipRect({ left: g.left, top: g.top, right: mmRight + PLAY.rightOfMinimap, bottom: mmBottom + PLAY.belowMinimap }, frame);
  return { area, excludes: [rois.buffBar, minimap] };
}
