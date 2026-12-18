import type { Img } from "../../src/core/image";

type RGB = [number, number, number];

export interface FrameOpts {
  /** 창 제목 표시줄 높이(0이면 없음) */
  titleBar?: number;
  titleBg?: RGB;
  titleFg?: RGB;
  /** 사방 테두리 두께 */
  border?: number;
  borderColor?: RGB;
  /** 검은 레터박스(오른쪽·아래) */
  letterboxRight?: number;
  letterboxBottom?: number;
}

/**
 * 게임 화면 img 바깥에 Windows 창 테두리·제목 표시줄을 합성한다.
 * 반환값의 offsetX/offsetY는 원본 게임 화면이 새 이미지에서 시작하는 위치.
 */
export function wrapInWindow(img: Img, o: FrameOpts = {}) {
  const tb = o.titleBar ?? 0;
  const bd = o.border ?? 0;
  const lr = o.letterboxRight ?? 0;
  const lb = o.letterboxBottom ?? 0;
  const W = img.width + bd * 2 + lr;
  const H = img.height + tb + bd * 2 + lb;
  const out = new Uint8ClampedArray(W * H * 4);
  const put = (x: number, y: number, c: RGB) => {
    const i = (y * W + x) * 4;
    out[i] = c[0];
    out[i + 1] = c[1];
    out[i + 2] = c[2];
    out[i + 3] = 255;
  };
  const bg = o.titleBg ?? [243, 243, 243];
  const fg = o.titleFg ?? [20, 20, 20];
  const bc = o.borderColor ?? [110, 110, 110];
  // 레터박스 포함 전체를 검정으로
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) put(x, y, [0, 0, 0]);
  const winW = img.width + bd * 2;
  const winH = img.height + tb + bd * 2;
  for (let y = 0; y < winH; y++) for (let x = 0; x < winW; x++) put(x, y, bc);
  // 제목 표시줄: 배경 + 아이콘 + 제목 글자 블록 + 오른쪽 버튼 3개
  for (let y = bd; y < bd + tb; y++) for (let x = bd; x < bd + img.width; x++) put(x, y, bg);
  if (tb > 0) {
    const mid = bd + Math.floor(tb / 2);
    const glyph = (x0: number, w: number) => {
      for (let y = mid - 5; y <= mid + 5; y++)
        for (let x = x0; x < x0 + w; x++) if ((x + y) % 3 !== 0) put(x, y, fg);
    };
    glyph(bd + 10, 14);
    for (let k = 0; k < 10; k++) glyph(bd + 34 + k * 9, 6);
    const r = bd + img.width;
    for (const off of [30, 76, 122]) for (let x = r - off - 10; x < r - off; x++) put(x, mid, fg);
  }
  const offsetX = bd;
  const offsetY = bd + tb;
  for (let y = 0; y < img.height; y++) {
    const s = y * img.width * 4;
    out.set(img.data.subarray(s, s + img.width * 4), ((offsetY + y) * W + offsetX) * 4);
  }
  return { img: { data: out, width: W, height: H } as Img, offsetX, offsetY };
}

export function solid(width: number, height: number, c: RGB): Img {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = c[0];
    data[i + 1] = c[1];
    data[i + 2] = c[2];
    data[i + 3] = 255;
  }
  return { data, width, height };
}
