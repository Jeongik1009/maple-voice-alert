/**
 * 인식기 공통 입력. 브라우저 ImageData와 같은 모양이라 Node 테스트에서도 그대로 쓴다.
 * data는 RGBA 순서, 한 픽셀 4바이트.
 */
export interface Img {
  data: Uint8ClampedArray | Uint8Array;
  width: number;
  height: number;
}

/** 왼쪽·위 포함, 오른쪽·아래 제외(right = left + width). */
export interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export const rectW = (r: Rect) => r.right - r.left;
export const rectH = (r: Rect) => r.bottom - r.top;

export function rect(left: number, top: number, right: number, bottom: number): Rect {
  return { left, top, right, bottom };
}

/** r을 경계 b 안으로 자른다. 겹치지 않으면 넓이 0인 사각형. */
export function clipRect(r: Rect, b: Rect): Rect {
  const left = Math.max(r.left, b.left);
  const top = Math.max(r.top, b.top);
  const right = Math.max(left, Math.min(r.right, b.right));
  const bottom = Math.max(top, Math.min(r.bottom, b.bottom));
  return { left, top, right, bottom };
}

export function imgRect(img: Img): Rect {
  return { left: 0, top: 0, right: img.width, bottom: img.height };
}

/** 영역을 복사해 새 Img로 만든다. 영역은 이미지 안으로 잘린다. */
export function crop(img: Img, r: Rect): Img {
  const c = clipRect(
    { left: Math.round(r.left), top: Math.round(r.top), right: Math.round(r.right), bottom: Math.round(r.bottom) },
    imgRect(img),
  );
  const w = c.right - c.left;
  const h = c.bottom - c.top;
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    const src = ((c.top + y) * img.width + c.left) * 4;
    out.set(img.data.subarray(src, src + w * 4), y * w * 4);
  }
  return { data: out, width: w, height: h };
}

/** 정수 인덱스 기준 픽셀 시작 오프셋. */
export const px = (img: Img, x: number, y: number) => (y * img.width + x) * 4;

/** 0~255 휘도(정수 근사). */
export const luma = (r: number, g: number, b: number) => (r * 77 + g * 150 + b * 29) >> 8;
