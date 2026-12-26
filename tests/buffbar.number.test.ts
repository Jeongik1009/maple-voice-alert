import { describe, it, expect, beforeAll } from "vitest";
import { readFileSync } from "node:fs";
import { findCells, cellInner, type Cell } from "../src/detectors/buffbar/parser";
import { readCenter, readMinutes, readCell, readingSec } from "../src/detectors/buffbar/number";
import { loadWithBuffRoi, CELL_TRUTH, LABEL_NAME, type FixtureKey } from "./helpers/buffbar";
import { fixturePath, loadFixture } from "./helpers/loadPng";
import type { Img } from "../src/core/image";

const labels = JSON.parse(readFileSync(fixturePath("labels.json"), "utf8"));
const KEYS: FixtureKey[] = ["f01", "f02", "f03", "f04", "f05"];
const data: Partial<Record<FixtureKey, { img: Img; cells: Cell[] }>> = {};
beforeAll(async () => {
  for (const k of KEYS) {
    const { img, roi } = await loadWithBuffRoi(k);
    data[k] = { img, cells: findCells(img, roi) };
  }
});

const sorted = (a: string[]) => [...a].sort();

describe("NumberRecognizer: 남은 시간 읽기", () => {
  for (const k of KEYS) {
    it(`${k}: 칸마다 가운데 노란 숫자를 정답대로 읽고, 숫자가 없는 칸은 읽지 않는다`, () => {
      const { img, cells } = data[k]!;
      const got = cells.map((c) => readCenter(cellInner(img, c))?.text ?? null);
      const want = cells.map((_, i) => CELL_TRUTH[k].center[i] ?? null);
      expect(got).toEqual(want);
    });
    it(`${k}: 왼쪽 아래 흰 분 숫자를 정답대로 읽고, 중첩 수(오른쪽 아래)는 읽지 않는다`, () => {
      const { img, cells } = data[k]!;
      const got = cells.map((c, i) => (CELL_TRUTH[k].center[i] ? null : (readMinutes(cellInner(img, c))?.text ?? null)));
      const want = cells.map((_, i) => CELL_TRUTH[k].minute[i] ?? null);
      expect(got).toEqual(want);
    });
    it(`${k}: 판독값 목록이 labels.json과 같다(수용 기준)`, () => {
      const b = labels.fullscreen[LABEL_NAME[k]].buffbar;
      expect(sorted(Object.values(CELL_TRUTH[k].center))).toEqual(sorted(b.timer_readings_center));
      expect(sorted(Object.values(CELL_TRUTH[k].minute))).toEqual(sorted(b.minute_readings_bottom_left));
    });
  }

  it("labels의 classified 판독값을 초로 바꾸면 remainingSec와 같다", () => {
    for (const k of ["f01", "f02", "f03"] as FixtureKey[]) {
      const { img, cells } = data[k]!;
      const readings = cells.map((c) => readCell(cellInner(img, c))).filter((r) => r !== null);
      for (const c of labels.fullscreen[LABEL_NAME[k]].buffbar.classified) {
        const r = readings.find((x) => x.text === c.display && x.precision === c.precision);
        expect(r, `${k} ${c.class} ${c.display}`).toBeDefined();
        expect(readingSec(r!)).toBe(c.remainingSec);
      }
    }
  });
});

describe("세 자리 분(2026-12-26 진단: 2시간 비약의 104분을 10분으로 읽음)", () => {
  for (const [f, want] of Object.entries(labels.buffs as Record<string, { minutes: string[] }>))
    it(f, async () => {
      const img = await loadFixture(`buffs/${f}`);
      const cells = findCells(img, { left: 0, top: 0, right: img.width, bottom: img.height });
      expect(cells.map((c) => readCell(cellInner(img, c))?.text ?? null)).toEqual(want.minutes);
    });
});
