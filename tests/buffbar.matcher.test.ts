import { describe, it, expect, beforeAll } from "vitest";
import { findCells, cellInner } from "../src/detectors/buffbar/parser";
import { classify, prepare, type PreparedTemplate } from "../src/detectors/buffbar/matcher";
import { readCell, readingSec } from "../src/detectors/buffbar/number";
import { loadWithBuffRoi, loadDefaultTemplates, ingameInner, CELL_CLASS, LABEL_NAME, type FixtureKey } from "./helpers/buffbar";
import labels from "../fixtures/labels.json";

let templates: PreparedTemplate[] = [];

beforeAll(async () => {
  templates = (await loadDefaultTemplates()).map(prepare);
});

const KEYS: FixtureKey[] = ["f01", "f02", "f03", "f04", "f05"];

describe("classify: 기본 견본(02에서 자름)", () => {
  for (const k of KEYS) {
    it(`${k}: 대상 아이콘은 맞히고 나머지 칸은 모두 UNKNOWN`, async () => {
      const { img, roi } = await loadWithBuffRoi(k);
      const got: Record<number, string> = {};
      findCells(img, roi).forEach((c, i) => {
        const m = classify(cellInner(img, c), templates);
        if (m.cls !== "UNKNOWN") got[i] = m.cls;
      });
      expect(got).toEqual(CELL_CLASS[k]);
    });

    it(`${k}: labels.json classified와 분류·남은 시간이 일치`, async () => {
      const { img, roi } = await loadWithBuffRoi(k);
      const found: { class: string; remainingSec: number }[] = [];
      for (const c of findCells(img, roi)) {
        const inner = cellInner(img, c);
        const m = classify(inner, templates);
        const r = readCell(inner);
        if (m.cls !== "UNKNOWN" && r) found.push({ class: m.cls, remainingSec: readingSec(r) });
      }
      const entry = (labels.fullscreen as Record<string, { buffbar?: { classified?: { class: string; remainingSec: number }[] } }>)[LABEL_NAME[k]];
      const want = (entry.buffbar?.classified ?? []).map((e) => ({ class: e.class, remainingSec: e.remainingSec }));
      const sort = (a: typeof found) => [...a].sort((p, q) => p.class.localeCompare(q.class));
      expect(sort(found)).toEqual(sort(want));
    });
  }
});

describe("classify: 흔들림에 견딤", () => {
  it("밝기·대비가 바뀌어도(실제 창 공유 색 변환 흉내) 같은 분류", async () => {
    const { img, roi } = await loadWithBuffRoi("f03");
    const cells = findCells(img, roi);
    for (const [i, cls] of Object.entries(CELL_CLASS.f03)) {
      const inner = cellInner(img, cells[+i]);
      const d = new Uint8ClampedArray(inner.data);
      for (let p = 0; p < d.length; p += 4) for (let ch = 0; ch < 3; ch++) d[p + ch] = d[p + ch] * 0.8 + 30;
      expect(classify({ ...inner, data: d }, templates).cls).toBe(cls);
    }
  });

  it("위쪽 절반이 가려지면(투명) 억지로 분류하지 않는다", async () => {
    const { img, roi } = await loadWithBuffRoi("f02");
    const inner = cellInner(img, findCells(img, roi)[2]);
    const d = new Uint8ClampedArray(inner.data);
    for (let p = 0; p < 30 * 8 * 4; p += 4) d[p + 3] = 0;
    expect(classify({ ...inner, data: d }, templates).cls).toBe("UNKNOWN");
  });

  it("견본이 없으면 UNKNOWN", async () => {
    const { img, roi } = await loadWithBuffRoi("f02");
    expect(classify(cellInner(img, findCells(img, roi)[2]), []).cls).toBe("UNKNOWN");
  });

  it("두 분류의 견본이 같으면(구분 불가) UNKNOWN", async () => {
    const { img, roi } = await loadWithBuffRoi("f02");
    const inner = cellInner(img, findCells(img, roi)[2]);
    const t = templates.find((x) => x.cls === "SOL_JANUS")!;
    const twin = prepare({ cls: "EXP_COUPON_4X", rgba: t.rgba });
    expect(classify(inner, [t, twin]).cls).toBe("UNKNOWN");
  });
});

describe("게임에서 자른 4배 쿠폰·소형 재획비", () => {
  it("자기 분류로 알아보고, 비슷한 3배 쿠폰·재획비와 헷갈리지 않는다", async () => {
    const c4 = await ingameInner("EXP_COUPON_4X");
    const sm = await ingameInner("SMALL_WEALTH_POTION");
    expect(classify(c4, templates).cls).toBe("EXP_COUPON_4X");
    expect(classify(sm, templates).cls).toBe("SMALL_WEALTH_POTION");
    // 4배·소형 견본이 없을 때도 3배·재획비로 잘못 보지 않는다(모르면 UNKNOWN)
    const four = templates.filter((t) => t.cls !== "EXP_COUPON_4X" && t.cls !== "SMALL_WEALTH_POTION");
    expect(classify(c4, four).cls).toBe("UNKNOWN");
    expect(classify(sm, four).cls).toBe("UNKNOWN");
  });

  it("4배 쿠폰은 밝기가 바뀌어도(창 공유 색 변환 흉내) 4배", async () => {
    const c4 = await ingameInner("EXP_COUPON_4X");
    const d = new Uint8ClampedArray(c4.data);
    for (let p = 0; p < d.length; p += 4) for (let ch = 0; ch < 3; ch++) d[p + ch] = d[p + ch] * 0.85 + 20;
    expect(classify({ ...c4, data: d }, templates).cls).toBe("EXP_COUPON_4X");
  });
});
