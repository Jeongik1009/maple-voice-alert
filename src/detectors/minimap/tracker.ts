import type { Clock } from "../../core/clock";
import type { Img, Rect } from "../../core/image";
import { findMinimapFrame } from "../../capture/layout/anchors";

/**
 * 미니맵 위치 추적(FR-5.1). 맵마다 미니맵 크기가 달라서, 판정할 때마다(2Hz) 탐색 영역에서 테두리를 다시 찾는다.
 * - 크기·위치가 바뀐 테두리가 2번 연속 보이면 바꾼다(한 번 잘못 찾은 것에 흔들리지 않게).
 * - 못 찾으면 마지막 위치를 잠시 그대로 쓴다(맵 이동 로딩 화면 2~5초). LOST_AFTER_MS 넘게 못 찾으면 lost.
 * - 사용자가 직접 지정한 영역이 있으면, 자동으로 찾은 위치가 없을 때 그 영역을 쓴다. 자동이 우선이다.
 */
export const LOST_AFTER_MS = 10_000;
/** 테두리 두께 + 둥근 모서리 여유: 이만큼 안쪽을 룬 검색 영역으로 쓴다 */
const INSET = 2;
const SAME_TOL = 2;

export type MinimapSource = "auto" | "manual" | "none";

export type MinimapEvent =
  | { type: "found"; rect: Rect }
  | { type: "changed"; from: Rect; to: Rect }
  | { type: "lost" }
  | { type: "manual"; rect: Rect };

export interface MinimapResult {
  /** 룬을 찾을 미니맵 안쪽 영역(프레임 좌표). 없으면 null */
  inner: Rect | null;
  source: MinimapSource;
  /** 자동 탐지가 LOST_AFTER_MS 넘게 실패했는지 */
  lost: boolean;
  events: MinimapEvent[];
}

const same = (a: Rect, b: Rect) =>
  Math.abs(a.left - b.left) <= SAME_TOL &&
  Math.abs(a.top - b.top) <= SAME_TOL &&
  Math.abs(a.right - b.right) <= SAME_TOL &&
  Math.abs(a.bottom - b.bottom) <= SAME_TOL;

/** img에서 search 안의 미니맵 안쪽 영역. 화면 밖으로 잘린 변은 search 끝으로 대신한다. */
export function findMinimapInner(img: Img, search: Rect): Rect | null {
  const mm = findMinimapFrame(img, search);
  if (!mm) return null;
  return {
    left: (mm.left ?? search.left - INSET) + INSET,
    top: mm.top + INSET,
    right: (mm.right ?? search.right + INSET) - INSET,
    bottom: mm.bottom - INSET,
  };
}

export class MinimapTracker {
  private auto: Rect | null = null;
  private pending: Rect | null = null;
  private missingSince: number | null = null;
  private lost = false;
  private usingManual = false;

  constructor(private clock: Clock) {}

  reset() {
    this.auto = null;
    this.pending = null;
    this.missingSince = null;
    this.lost = false;
    this.usingManual = false;
  }

  /** found: 이번 판정에서 찾은 안쪽 영역(findMinimapInner 결과). manual: 사용자가 지정한 영역(프레임 좌표) */
  update(found: Rect | null, manual: Rect | null = null): MinimapResult {
    const t = this.clock.now();
    const events: MinimapEvent[] = [];
    if (found) {
      this.missingSince = null;
      if (!this.auto) {
        this.auto = found;
        events.push({ type: "found", rect: found });
      } else if (!same(found, this.auto)) {
        if (this.pending && same(found, this.pending)) {
          events.push({ type: "changed", from: this.auto, to: found });
          this.auto = found;
          this.pending = null;
        } else this.pending = found;
      } else this.pending = null;
      this.lost = false;
    } else {
      this.pending = null;
      this.missingSince ??= t;
      if (!this.lost && t - this.missingSince >= LOST_AFTER_MS) {
        this.lost = true;
        this.auto = null;
        events.push({ type: "lost" });
      }
    }
    let inner = this.auto;
    let source: MinimapSource = inner ? "auto" : "none";
    if (!inner && manual) {
      inner = manual;
      source = "manual";
    }
    if (source === "manual" && !this.usingManual) events.push({ type: "manual", rect: manual! });
    this.usingManual = source === "manual";
    return { inner, source, lost: this.lost, events };
  }
}

/** 직접 지정 영역(게임 영역 왼쪽 위 기준 오프셋, FR-5.1 예비 수단) */
export interface ManualMinimap {
  dx: number;
  dy: number;
  w: number;
  h: number;
}

export function manualRect(m: ManualMinimap | null, game: Rect): Rect | null {
  if (!m) return null;
  return { left: game.left + m.dx, top: game.top + m.dy, right: game.left + m.dx + m.w, bottom: game.top + m.dy + m.h };
}
