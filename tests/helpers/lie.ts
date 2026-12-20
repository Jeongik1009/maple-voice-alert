import { readFileSync } from "node:fs";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import type { Img } from "../../src/core/image";
import { fixturePath } from "./loadPng";

/** 거짓말 탐지기 fixture와 아래쪽 위키 캡션 띠 높이(px). 캡션 띠는 게임 화면이 아니므로 잘라 쓴다(CLAUDE.md). */
export const LIE_FIXTURES = {
  wiki_click_2x: { cap: 32, type: "COUNTDOWN_TEXT" },
  wiki_click_5x: { cap: 9, type: "COUNTDOWN_TEXT" },
  wiki_mushroom_order: { cap: 0, type: "MUSHROOM" },
  wiki_text_captcha: { cap: 33, type: "TEXT_CAPTCHA" },
  wiki_transparent_shape: { cap: 34, type: "LD_WINDOW" },
  user_text_captcha: { cap: 0, type: "TEXT_CAPTCHA" },
  user_click_5x: { cap: 0, type: "COUNTDOWN_TEXT" },
  user_click_2x: { cap: 0, type: "COUNTDOWN_TEXT" },
  user_mushroom_order: { cap: 0, type: "MUSHROOM" },
  user_sentence_select: { cap: 0, type: "SENTENCE" },
  user_transparent_shape: { cap: 0, type: "LD_WINDOW" },
  user_audio_keypad: { cap: 0, type: "LD_WINDOW" },
  /** 2026-12-20 실제 게임 화면에서 자른 파란 판 한글 입력형(판이 반투명이라 뒤 게임 화면이 조금 비침) */
  user_blue_captcha_red: { cap: 0, type: "BLUE_CAPTCHA" },
  user_blue_captcha_cyan: { cap: 0, type: "BLUE_CAPTCHA" },
} as const;
export type LieFixture = keyof typeof LIE_FIXTURES;

/** 탐지기 그림을 캡션 띠를 뺀 뒤 k배로 키우거나 줄여 읽는다. */
export async function loadLie(name: LieFixture, k = 1): Promise<Img> {
  const im = await loadImage(readFileSync(fixturePath(`lie_detector/${name}.png`)));
  const h0 = im.height - LIE_FIXTURES[name].cap;
  const c = createCanvas(Math.round(im.width * k), Math.round(h0 * k));
  const x = c.getContext("2d");
  x.drawImage(im, 0, 0, im.width, h0, 0, 0, c.width, c.height);
  const d = x.getImageData(0, 0, c.width, c.height);
  return { data: new Uint8ClampedArray(d.data), width: d.width, height: d.height };
}

/** 게임 화면 bg의 (x0,y0)에 fg를 덮어 붙인다(탐지기는 게임 화면 위에 뜬다). */
export function paste(bg: Img, fg: Img, x0: number, y0: number): Img {
  const out = { ...bg, data: new Uint8ClampedArray(bg.data) };
  for (let y = 0; y < fg.height; y++)
    for (let x = 0; x < fg.width; x++) {
      const X = x0 + x;
      const Y = y0 + y;
      if (X < 0 || Y < 0 || X >= bg.width || Y >= bg.height) continue;
      const s = (y * fg.width + x) * 4;
      const d = (Y * bg.width + X) * 4;
      out.data[d] = fg.data[s];
      out.data[d + 1] = fg.data[s + 1];
      out.data[d + 2] = fg.data[s + 2];
      out.data[d + 3] = 255;
    }
  return out;
}

/** 1/2 크기로 줄인 그림(Worker가 drawImage로 줄여 넘기는 것과 같은 2×2 평균) */
export function half(img: Img): Img {
  const w = img.width >> 1;
  const h = img.height >> 1;
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const a = (y * 2 * img.width + x * 2) * 4;
      const b = a + img.width * 4;
      const o = (y * w + x) * 4;
      for (let k = 0; k < 3; k++) out[o + k] = (img.data[a + k] + img.data[a + 4 + k] + img.data[b + k] + img.data[b + 4 + k]) >> 2;
      out[o + 3] = 255;
    }
  return { data: out, width: w, height: h };
}
