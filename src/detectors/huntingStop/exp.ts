import { clipRect, type Img, type Rect } from "../../core/image";
import type { Layout } from "../../capture/layout/calibrate";

/**
 * EXP 변화(FR-6.2). MP 바 아래 줄의 EXP 글자(`1,316,204,110,627 [24.318%]`)가 바뀌었는지만 본다. 글자는 읽지 않는다.
 * - 줄: MP 바 아래 끝 + 6px ~ 게임 아래 끝. 그 위의 HP/MP 숫자와 퀵슬롯(쿨타임 숫자)은 들어오지 않는다(fixture 04에서 측정).
 * - 폭: 게임 가로 중앙 ±130px. 글자는 가운데 정렬이고 퀵슬롯 줄은 중앙 +120px부터 시작한다.
 * - 마우스를 올리면 글자가 오른쪽 아래로 옮겨 가는데(fixture 03), 그 변화도 "활동"으로 본다(SPEC 허용, 알림이 늦어지는 쪽).
 */
export const EXP_ROI = { belowMp: 6, halfWidth: 130 } as const;

export function expRect(L: Layout): Rect {
  const g = L.game;
  const cx = Math.round((g.left + g.right) / 2);
  return clipRect(
    { left: cx - EXP_ROI.halfWidth, top: L.anchors.statusBars.mpBottom + EXP_ROI.belowMp, right: cx + EXP_ROI.halfWidth, bottom: g.bottom },
    { left: 0, top: 0, right: L.frameWidth, bottom: L.frameHeight },
  );
}

/** 밝은 글자(2) / 어두운 바탕(0) / 그 사이(1). 사이 값은 비교에서 빼서 밝기 흔들림에 둔감하게 한다. */
export interface ExpSignature {
  rect: Rect;
  cells: Uint8Array;
}

const BRIGHT = 170;
const DARK = 120;
/** 이만큼 넘게 바뀌어야 "변화". 숫자 한 글자만 바뀌어도 획 픽셀이 10개 이상 바뀐다. */
export const EXP_MIN_CHANGED = 6;

/** img 좌표의 rect 영역 서명. img가 rect만 잘라 온 것이면 offset으로 위치를 알려 준다. */
export function expSignature(img: Img, rect: Rect, offset = { x: 0, y: 0 }): ExpSignature {
  const w = Math.max(0, rect.right - rect.left);
  const h = Math.max(0, rect.bottom - rect.top);
  const cells = new Uint8Array(w * h);
  const d = img.data;
  for (let y = 0; y < h; y++) {
    const iy = rect.top - offset.y + y;
    if (iy < 0 || iy >= img.height) continue;
    for (let x = 0; x < w; x++) {
      const ix = rect.left - offset.x + x;
      if (ix < 0 || ix >= img.width) continue;
      const i = (iy * img.width + ix) * 4;
      const l = (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8;
      cells[y * w + x] = l >= BRIGHT ? 2 : l <= DARK ? 0 : 1;
    }
  }
  return { rect, cells };
}

/** 밝음↔어두움으로 뒤집힌 픽셀 수. 영역이 다르면(레이아웃 변경) -1. */
export function expDiff(a: ExpSignature, b: ExpSignature): number {
  if (a.cells.length !== b.cells.length || a.rect.left !== b.rect.left || a.rect.top !== b.rect.top) return -1;
  let n = 0;
  for (let i = 0; i < a.cells.length; i++) if (Math.abs(a.cells[i] - b.cells[i]) === 2) n++;
  return n;
}

export const expChanged = (a: ExpSignature | null, b: ExpSignature) => !!a && expDiff(a, b) >= EXP_MIN_CHANGED;
