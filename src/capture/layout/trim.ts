import { luma, type Img, type Rect } from "../../core/image";

/**
 * 창 공유 프레임에서 게임 바깥(창 테두리, 제목 표시줄, 검은 레터박스)을 걷어낸 대략의 내용 영역.
 * 정확한 게임 영역은 앵커(calibrate.ts)가 정하고, 이 결과는 탐색 범위와 앵커가 없는 변의 대체값으로만 쓴다.
 */

const hist = new Int32Array(1 << 15);
const q = (r: number, g: number, b: number) => ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);

interface LineStat {
  /** 가장 흔한 색(양자화)의 비율 */
  modeFrac: number;
  mode: number;
  /** 거의 검은 픽셀 비율 */
  blackFrac: number;
}

export function lineStat(img: Img, horizontal: boolean, idx: number, from: number, to: number, step: number): LineStat {
  const d = img.data;
  const touched: number[] = [];
  let n = 0;
  let black = 0;
  let mode = 0;
  let modeCount = 0;
  for (let k = from; k < to; k += step) {
    const i = horizontal ? (idx * img.width + k) * 4 : (k * img.width + idx) * 4;
    const r = d[i];
    const g = d[i + 1];
    const b = d[i + 2];
    if (luma(r, g, b) < 12) black++;
    const key = q(r, g, b);
    if (hist[key] === 0) touched.push(key);
    const c = ++hist[key];
    if (c > modeCount) {
      modeCount = c;
      mode = key;
    }
    n++;
  }
  for (const t of touched) hist[t] = 0;
  return { modeFrac: n ? modeCount / n : 0, mode, blackFrac: n ? black / n : 0 };
}

const UNIFORM = 0.97;
const MAX_BORDER = 12;
const MAX_TITLE = 80;
const TITLE_MODE = 0.55;

/** 한쪽 가장자리에서 안쪽으로 걷어낼 두께. */
function trimSide(img: Img, side: "top" | "bottom" | "left" | "right", allowTitle: boolean): number {
  const horizontal = side === "top" || side === "bottom";
  const len = horizontal ? img.height : img.width;
  const span = horizontal ? img.width : img.height;
  const step = Math.max(1, Math.floor(span / 600));
  const at = (k: number) => (side === "top" || side === "left" ? k : len - 1 - k);
  const maxBlack = Math.floor(len * 0.4);
  let k = 0;
  // 1) 검은 레터박스
  while (k < maxBlack && lineStat(img, horizontal, at(k), 0, span, step).blackFrac >= UNIFORM) k++;
  // 2) 균일한 창 테두리
  let b = 0;
  while (b < MAX_BORDER && k < len - 1 && lineStat(img, horizontal, at(k), 0, span, step).modeFrac >= UNIFORM) {
    k++;
    b++;
  }
  // 3) 제목 표시줄: 같은 배경색이 절반 이상인 행이 이어지는 띠
  if (allowTitle) {
    const first = lineStat(img, horizontal, at(k), 0, span, step);
    if (first.modeFrac >= TITLE_MODE) {
      let t = 1;
      while (t < MAX_TITLE) {
        const s = lineStat(img, horizontal, at(k + t), 0, span, step);
        if (s.mode !== first.mode || s.modeFrac < TITLE_MODE * 0.5) break;
        t++;
      }
      // 제목 표시줄은 최소 18px. 그보다 얇으면 게임 화면의 일부로 본다.
      if (t >= 18 && t < MAX_TITLE) {
        k += t;
        // 제목 표시줄 아래 1~2px 구분선
        let s = 0;
        while (s < 3 && lineStat(img, horizontal, at(k), 0, span, step).modeFrac >= UNIFORM) {
          k++;
          s++;
        }
      }
    }
  }
  return k;
}

export function trimContent(img: Img): Rect {
  const top = trimSide(img, "top", true);
  const bottom = img.height - trimSide(img, "bottom", false);
  const left = trimSide(img, "left", false);
  const right = img.width - trimSide(img, "right", false);
  return { left, top, right: Math.max(left, right), bottom: Math.max(top, bottom) };
}
