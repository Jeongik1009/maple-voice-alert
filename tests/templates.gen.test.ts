/**
 * 기본 견본(src/detectors/buffbar/defaults/*.png) 생성·검사.
 * 사용자가 보낸 원본 크기 스크린샷 fixture 02와 게임에서 자른 아이콘(buff_icons/ingame)에서 칸 안쪽 30×30을
 * 그대로 잘라 쓴다(확대본은 쓰지 않음).
 *   다시 만들기: UPDATE_TEMPLATES=1 npx vitest run tests/templates.gen.test.ts
 */
import { it, expect } from "vitest";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { findCells, cellInner } from "../src/detectors/buffbar/parser";
import { DEFAULT_FILES } from "../src/detectors/buffbar/defaultTemplates";
import { loadWithBuffRoi, DEFAULT_TEMPLATE_CELLS, INGAME_TEMPLATES, ingameInner } from "./helpers/buffbar";
import type { Img } from "../src/core/image";

const dir = resolve(dirname(fileURLToPath(import.meta.url)), "../src/detectors/buffbar/defaults");

async function check(cls: keyof typeof DEFAULT_FILES, inner: Img) {
  const file = resolve(dir, DEFAULT_FILES[cls]);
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
  const got = ctx.getImageData(0, 0, 30, 30).data;
  // 투명 픽셀은 색이 저장되지 않으므로 알파만 비교
  const norm = (d: ArrayLike<number>) => Array.from(d, (v, i) => (d[i - (i % 4) + 3] === 0 ? 0 : v));
  expect(norm(got)).toEqual(norm(inner.data));
}

it("기본 견본 PNG가 fixture 02 칸과 픽셀 단위로 같다", async () => {
  const { img, roi } = await loadWithBuffRoi("f02");
  const cells = findCells(img, roi);
  for (const [cls, idx] of Object.entries(DEFAULT_TEMPLATE_CELLS)) await check(cls as keyof typeof DEFAULT_FILES, cellInner(img, cells[idx]));
});

it("4배 쿠폰·소형 재획비 기본 견본이 게임에서 자른 아이콘과 같다", async () => {
  for (const cls of Object.keys(INGAME_TEMPLATES) as (keyof typeof INGAME_TEMPLATES)[]) await check(cls, await ingameInner(cls));
});
