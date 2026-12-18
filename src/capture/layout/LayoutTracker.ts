import type { Img } from "../../core/image";
import { findMinimapFrame, findStatusBars } from "./anchors";
import { calibrate, type Layout } from "./calibrate";
import { computeRois, type Rois } from "./roi";

export interface LayoutUpdate {
  layout: Layout | null;
  rois: Rois | null;
  /** 이번 호출에서 게임 영역을 새로 계산했는지 */
  recalibrated: boolean;
  /** 연속 실패로 게임 영역을 잃었는지(HealthMonitor P1 대상) */
  lost: boolean;
}

/** 이 횟수만큼 검증·재보정이 연속으로 실패하면 lost. 0.5Hz로 부르면 약 6초. */
export const LOST_AFTER = 3;
const TOL = 4;

/**
 * 게임 영역을 유지한다. 프레임 크기가 바뀌면 즉시 다시 보정하고,
 * 같은 크기에서는 앵커가 제자리에 있는지 가볍게 검증한다.
 * HP가 바닥이라 HP 바가 안 보이는 순간이 있으므로 검증은 앵커 둘 중 하나만 맞아도 통과.
 */
export class LayoutTracker {
  layout: Layout | null = null;
  rois: Rois | null = null;
  private fails = 0;

  reset() {
    this.layout = null;
    this.rois = null;
    this.fails = 0;
  }

  update(img: Img): LayoutUpdate {
    const L = this.layout;
    const sizeChanged = !L || L.frameWidth !== img.width || L.frameHeight !== img.height;
    if (!sizeChanged && L && this.validate(img, L)) {
      this.fails = 0;
      return this.result(false);
    }
    const next = calibrate(img);
    if (next) {
      const changed = !L || sizeChanged || JSON.stringify(next.game) !== JSON.stringify(L.game);
      this.layout = next;
      this.rois = computeRois(next);
      this.fails = 0;
      return this.result(changed);
    }
    this.fails++;
    if (sizeChanged) {
      // 크기가 바뀌었는데 못 찾으면 예전 좌표는 의미가 없다.
      this.layout = null;
      this.rois = null;
    }
    return this.result(false);
  }

  private validate(img: Img, L: Layout): boolean {
    const rois = this.rois ?? computeRois(L);
    const sb = findStatusBars(img, rois.statusBars);
    const a = L.anchors.statusBars;
    if (sb && Math.abs(sb.left - a.left) <= TOL && Math.abs(sb.hpTop - a.hpTop) <= TOL) return true;
    const mm = findMinimapFrame(img, rois.minimapSearch);
    // 맵이 바뀌면 미니맵 크기는 달라져도 위쪽 테두리 위치는 같다.
    return !!mm && Math.abs(mm.top - L.anchors.minimap.top) <= TOL;
  }

  private result(recalibrated: boolean): LayoutUpdate {
    return { layout: this.layout, rois: this.rois, recalibrated, lost: this.fails >= LOST_AFTER };
  }
}
