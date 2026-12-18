import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import type { Img } from "../../src/core/image";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
export const fixturePath = (rel: string) => resolve(root, "fixtures", rel);

/** fixture PNG를 {data,width,height}(RGBA)로 읽는다. */
export async function loadFixture(rel: string): Promise<Img> {
  const image = await loadImage(readFileSync(fixturePath(rel)));
  const canvas = createCanvas(image.width, image.height);
  const ctx = canvas.getContext("2d");
  ctx.drawImage(image, 0, 0);
  const id = ctx.getImageData(0, 0, image.width, image.height);
  return { data: new Uint8ClampedArray(id.data), width: id.width, height: id.height };
}

export const FULLSCREEN = {
  f01: "fullscreen/01_buffbar_reference_1353x763.png",
  f02: "fullscreen/02_lock_monsters_no_damage_1367x763.png",
  f03: "fullscreen/03_hunting_active_damage_1368x753.png",
  /** 사용자 PC 실제 창 공유 프레임(진단 리포트): 제목 표시줄·테두리 포함 */
  f04: "fullscreen/04_real_window_capture_1368x800.png",
  /** 실제 창 공유 프레임(M1 진단 리포트): 가운데 ':'이 흐린 7:23 칸 */
  f05: "fullscreen/05_real_window_buffs_1368x800.png",
  /** 실제 창 공유 1024×768(사용자 진단): 미니맵 창이 모서리에서 10px 떨어져 있음 */
  f06: "fullscreen/06_real_window_1024x768_1026x800.png",
} as const;
