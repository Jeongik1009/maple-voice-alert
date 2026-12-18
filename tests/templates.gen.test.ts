/**
 * 기본 견본(src/detectors/buffbar/defaults/*.png) 생성·검사.
 * 사용자가 보낸 원본 크기 스크린샷 fixture 02에서 칸 안쪽 30×30을 그대로 잘라 쓴다(확대본은 쓰지 않음).
 *   다시 만들기: UPDATE_TEMPLATES=1 npx vitest run tests/templates.gen.test.ts
 */
import { it, expect } from "vitest";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { findCells, cellInner } from "../src/detectors/buffbar/parser";
import { DEFAULT_FILES } from "../src/detectors/buffbar/defaultTemplates";
import { loadWithBuffRoi, DEFAULT_TEMPLATE_CELLS } from "./helpers/buffbar";

const dir = resolve(dirname(fileURLToPath(import.meta.url)), "../src/detectors/buffbar/defaults");

it("기본 견본 PNG가 fixture 02 칸과 픽셀 단위로 같다", async () => {
  const { img, roi } = await loadWithBuffRoi("f02");
  const cells = findCells(img, roi);
  for (const [cls, idx] of Object.entries(DEFAULT_TEMPLATE_CELLS)) {
    const inner = cellInner(img, cells[idx]);
    const file = resolve(dir, DEFAULT_FILES[cls as keyof typeof DEFAULT_FILES]);
    if (process.env.UPDATE_TEMPLATES) {
      const cv = createCanvas(30, 30);
      const ctx = cv.getContext("2d");
      const id = ctx.createImageData(30, 30);
      id.data.set(inner.data);
      ctx.putImageData(id, 0, 0);
      writeFileSync(file, cv.toBuffer("image/png"));
    }
    expect(existsSync(file), file).toBe(true);
    const im = await loadImage(readFileSync(file));
    const cv = createCanvas(30, 30);
    const ctx = cv.getContext("2d");
    ctx.drawImage(im, 0, 0);
    expect(Array.from(ctx.getImageData(0, 0, 30, 30).data)).toEqual(Array.from(inner.data));
  }
});
