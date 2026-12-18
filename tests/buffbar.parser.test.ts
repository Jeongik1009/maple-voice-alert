import { describe, it, expect, beforeAll } from "vitest";
import { findCells, cellInner, CELL_W, type Cell } from "../src/detectors/buffbar/parser";
import { loadWithBuffRoi, type FixtureKey } from "./helpers/buffbar";
import { loadFixture } from "./helpers/loadPng";
import { solid, wrapInWindow } from "./helpers/synth";
import type { Img, Rect } from "../src/core/image";

/** 눈으로 센 칸 수(fixture/buff 확대 화면 기준). 줄별 개수도 같이 본다. */
const EXPECTED: Record<FixtureKey, number[]> = {
  f01: [13, 2, 12, 6, 1], // 맨 아래 1칸 포함, 3번째 줄 'D' 칸은 커서에 가림
  f02: [13, 1, 12, 4, 1],
  f03: [13, 4, 12, 4, 1], // 첫 줄은 손으로 자르며 위가 잘림
  f04: [9, 11],
  f05: [9, 12],
};

function rows(cells: Cell[]) {
  const out: Cell[][] = [];
  for (const c of cells) {
    const row = out.find((r) => Math.abs(r[0].y - c.y) <= 8);
    if (row) row.push(c);
    else out.push([c]);
  }
  return out;
}

const data: Partial<Record<FixtureKey, { img: Img; roi: Rect; cells: Cell[] }>> = {};
beforeAll(async () => {
  for (const k of ["f01", "f02", "f03", "f04", "f05"] as FixtureKey[]) {
    const { img, roi } = await loadWithBuffRoi(k);
    data[k] = { img, roi, cells: findCells(img, roi) };
  }
});

describe("버프창 Parser: 아이콘 칸 찾기", () => {
  for (const k of ["f01", "f02", "f03", "f04", "f05"] as FixtureKey[]) {
    it(`${k}: 줄별 칸 수가 눈으로 센 값과 같다`, () => {
      const r = rows(data[k]!.cells);
      expect(r.map((x) => x.length)).toEqual(EXPECTED[k]);
    });
    it(`${k}: 같은 줄의 칸은 32px 간격 격자 위에 있다`, () => {
      for (const row of rows(data[k]!.cells)) {
        for (const c of row) expect(Math.abs((c.x - row[0].x) % 32)).toBe(0);
      }
    });
  }

  it("창 테두리·제목 표시줄을 씌워도 같은 칸을 같은 상대 위치에서 찾는다", async () => {
    const { img, cells, roi } = data.f02!;
    const w = wrapInWindow(img, { titleBar: 31, border: 1 });
    const shifted = { left: roi.left + w.offsetX, top: roi.top + w.offsetY, right: roi.right + w.offsetX, bottom: roi.bottom + w.offsetY };
    const c2 = findCells(w.img, shifted);
    expect(c2.map((c) => [c.x - w.offsetX, c.y - w.offsetY])).toEqual(cells.map((c) => [c.x, c.y]));
  });

  it("아이콘이 없는 화면(단색·거짓말 탐지기 그림)에서는 칸을 찾지 않는다", async () => {
    const s = solid(600, 300, [30, 25, 60]);
    expect(findCells(s, { left: 0, top: 0, right: 600, bottom: 300 })).toEqual([]);
    const lie = await loadFixture("lie_detector/wiki_text_captcha.png");
    expect(findCells(lie, { left: 0, top: 0, right: lie.width, bottom: lie.height })).toEqual([]);
  });

  it("cellInner는 외곽선 안쪽 30×30을 자르고, 프레임 밖은 투명으로 둔다", () => {
    const { img, cells } = data.f03!;
    const clipped = cells[0];
    expect(clipped.y).toBeLessThan(0);
    const inner = cellInner(img, clipped);
    expect(inner.width).toBe(30);
    expect(inner.data[3]).toBe(0); // 맨 위 줄은 프레임 밖
    expect(inner.data[(29 * 30) * 4 + 3]).toBe(255);
    expect(CELL_W).toBe(34);
  });
});
