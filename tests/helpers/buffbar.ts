import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import type { Img } from "../../src/core/image";
import type { BuffClass, Template } from "../../src/detectors/buffbar/matcher";
import { DEFAULT_FILES } from "../../src/detectors/buffbar/defaultTemplates";
import { calibrate } from "../../src/capture/layout/calibrate";
import { computeRois } from "../../src/capture/layout/roi";
import { FULLSCREEN, loadFixture } from "./loadPng";

export type FixtureKey = "f01" | "f02" | "f03" | "f04" | "f05";
export const LABEL_NAME: Record<FixtureKey, string> = {
  f01: "01_buffbar_reference_1353x763.png",
  f02: "02_lock_monsters_no_damage_1367x763.png",
  f03: "03_hunting_active_damage_1368x753.png",
  f04: "04_real_window_capture_1368x800.png",
  f05: "05_real_window_buffs_1368x800.png",
};

/** fixture를 읽고, 실제 파이프라인처럼 게임 영역 보정 → 버프창 ROI까지 구한다. */
export async function loadWithBuffRoi(k: FixtureKey) {
  const img: Img = await loadFixture(FULLSCREEN[k]);
  const layout = calibrate(img);
  if (!layout) throw new Error(`calibrate 실패: ${k}`);
  return { img, layout, roi: computeRois(layout).buffBar };
}

/**
 * 칸 번호(findCells 순서)별 정답. fixture 확대 화면을 보고 적었고, labels.json의 판독값 목록과
 * 다중집합이 같은지 buffbar.number.test.ts에서 확인한다. 적히지 않은 칸은 해당 글씨가 없어야 한다.
 */
export const CELL_TRUTH: Record<FixtureKey, { center: Record<number, string>; minute: Record<number, string> }> = {
  f01: {
    center: { 1: "21", 2: "2:56", 3: "2:56", 4: "2:56", 5: "6:10", 7: "3:29", 8: "29", 13: "17", 18: "7:33", 30: "9:27", 31: "9:27" },
    minute: { 27: "18", 28: "18", 29: "18", 32: "78", 33: "39" },
  },
  f02: {
    center: { 0: "14", 1: "43", 2: "1:21", 4: "5:42", 5: "3:27", 6: "1:35", 7: "1:35", 8: "1:35", 13: "24", 26: "5:13", 27: "5:10", 28: "5:10" },
    minute: { 17: "10", 29: "65", 30: "32" },
  },
  f03: {
    center: { 0: "23", 1: "37", 2: "1:15", 4: "5:36", 5: "3:22", 6: "1:29", 7: "1:29", 8: "1:29", 15: "18", 29: "5:08", 30: "5:05", 31: "5:05" },
    minute: { 20: "10", 32: "64", 33: "31" },
  },
  f04: { center: { 0: "3:19", 2: "25", 3: "25", 4: "25", 5: "52" }, minute: {} },
  f05: { center: { 1: "5:10", 2: "1:16", 3: "1:16", 4: "1:16", 5: "1:10", 12: "7:23" }, minute: {} },
};

/** 칸 번호별 분류 정답(labels.json `classified`와 판독값으로 짝지어 확인). 적히지 않은 칸은 UNKNOWN이어야 한다. */
export const CELL_CLASS: Record<FixtureKey, Record<number, string>> = {
  f01: { 8: "SOL_JANUS", 27: "EXP_COUPON_3X", 32: "WEALTH_POTION" },
  f02: { 1: "ERDA_FOUNTAIN", 2: "SOL_JANUS", 26: "EXP_COUPON_3X", 29: "WEALTH_POTION" },
  f03: { 1: "ERDA_FOUNTAIN", 2: "SOL_JANUS", 29: "EXP_COUPON_3X", 32: "WEALTH_POTION" },
  f04: {},
  f05: {},
};

/** 기본 견본을 자르는 곳: fixture 02의 칸 번호(원본 크기 그대로). */
export const DEFAULT_TEMPLATE_CELLS = { SOL_JANUS: 2, ERDA_FOUNTAIN: 1, EXP_COUPON_3X: 26, WEALTH_POTION: 29 } as const;

/** 앱에 넣는 기본 견본 PNG(src/detectors/buffbar/defaults)를 Node에서 읽는다. */
export async function loadDefaultTemplates(): Promise<Template[]> {
  const dir = resolve(dirname(fileURLToPath(import.meta.url)), "../../src/detectors/buffbar/defaults");
  return Promise.all(
    Object.entries(DEFAULT_FILES).map(async ([cls, file]) => {
      const im = await loadImage(readFileSync(resolve(dir, file)));
      const cv = createCanvas(30, 30);
      const ctx = cv.getContext("2d");
      ctx.drawImage(im, 0, 0);
      return { cls: cls as BuffClass, rgba: new Uint8ClampedArray(ctx.getImageData(0, 0, 30, 30).data) };
    }),
  );
}
