/**
 * 숫자 글자 견본(src/detectors/buffbar/glyphs.ts) 생성·검사.
 * fixture 01~03(PNG 원본)의 칸에서 labels.json 판독값을 정답으로 삼아 글자별 평균 모양을 만든다.
 * fixture 04(실제 창 공유)는 일부러 빼서, 읽기 테스트에서 독립 검증으로 쓴다.
 *   다시 만들기: UPDATE_GLYPHS=1 npx vitest run tests/glyphs.gen.test.ts
 */
import { describe, it, expect } from "vitest";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { findCells, cellInner } from "../src/detectors/buffbar/parser";
import { bandMaps, type BandMaps, type FontKind, type Glyph } from "../src/detectors/buffbar/number";
import { loadWithBuffRoi, CELL_TRUTH, type FixtureKey } from "./helpers/buffbar";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = resolve(root, "src/detectors/buffbar/glyphs.ts");

/** 채움이 THRESH 이상인 열 묶음 = 글자 하나 */
function segments(m: BandMaps, thresh: number) {
  const out: [number, number][] = [];
  let s = -1;
  for (let x = 0; x <= m.w; x++) {
    let on = false;
    if (x < m.w) for (let y = 0; y < m.h; y++) if (m.fill[y * m.w + x] >= thresh) on = true;
    if (on && s < 0) s = x;
    if (!on && s >= 0) {
      out.push([s, x]);
      s = -1;
    }
  }
  return out;
}

const SPEC: Record<FontKind, { thresh: number }> = {
  yellow: { thresh: 0.35 },
  white: { thresh: 0.6 },
};

async function build() {
  const acc: Record<FontKind, Record<string, { w: number; fill: number[]; dark: number[]; n: number }[]>> = { yellow: {}, white: {} };
  const report: string[] = [];
  for (const k of ["f01", "f02", "f03"] as FixtureKey[]) {
    const { img, roi } = await loadWithBuffRoi(k);
    const cells = findCells(img, roi);
    for (const kind of ["yellow", "white"] as FontKind[]) {
      const truth = CELL_TRUTH[k][kind === "yellow" ? "center" : "minute"];
      let used = 0;
      for (const [idx, t] of Object.entries(truth)) {
        const m = bandMaps(cellInner(img, cells[Number(idx)]), kind);
        let segs = segments(m, SPEC[kind].thresh);
        // 그림 조각으로 생긴 1~2열짜리 묶음이 남으면, 잉크가 가장 적은 것부터 뺀다.
        const ink = ([a, b]: [number, number]) => {
          let v = 0;
          for (let y = 0; y < m.h; y++) for (let x = a; x < b; x++) v += m.fill[y * m.w + x];
          return v;
        };
        while (segs.length > t.length) {
          const narrow = segs.filter(([a, b]) => b - a <= 2).sort((p, q) => ink(p) - ink(q))[0];
          if (!narrow) break;
          segs = segs.filter((x) => x !== narrow);
        }
        if (segs.length !== t.length) {
          report.push(`${k} #${idx} ${kind} "${t}": 열 묶음 ${segs.length}개라 건너뜀 ${JSON.stringify(segs)}`);
          continue;
        }
        used++;
        segs.forEach(([a, b], i) => {
          const ch = t[i];
          const w = b - a;
          const fill: number[] = [];
          const dark: number[] = [];
          for (let y = 0; y < m.h; y++)
            for (let x = a; x < b; x++) {
              fill.push(m.fill[y * m.w + x]);
              dark.push(m.dark[y * m.w + x]);
            }
          const list = (acc[kind][ch] ??= []);
          const same = list.find((s) => s.w === w);
          if (same) {
            same.fill = same.fill.map((v, j) => v + fill[j]);
            same.dark = same.dark.map((v, j) => v + dark[j]);
            same.n++;
          } else list.push({ w, fill, dark, n: 1 });
        });
      }
      const truthLen = Object.keys(truth).length;
      report.push(`${k} ${kind}: 정답 ${truthLen}칸 중 ${used}칸 사용`);
    }
  }
  const font: Record<FontKind, Record<string, Glyph>> = { yellow: {}, white: {} };
  for (const kind of ["yellow", "white"] as FontKind[])
    for (const ch of Object.keys(acc[kind]).sort()) {
      // 같은 글자는 가장 많이 나온 너비로
      const s = acc[kind][ch].sort((a, b) => b.n - a.n)[0];
      font[kind][ch] = {
        w: s.w,
        fill: s.fill.map((v) => Math.round((v / s.n) * 100) / 100),
        dark: s.dark.map((v) => Math.round((v / s.n) * 100) / 100),
      };
    }
  return { font, report };
}

function render(font: Record<FontKind, Record<string, Glyph>>) {
  const g = (x: Glyph) => `{ w: ${x.w}, fill: [${x.fill.join(",")}], dark: [${x.dark.join(",")}] }`;
  const fontStr = (f: Record<string, Glyph>) =>
    "{\n" + Object.entries(f).map(([ch, x]) => `    ${JSON.stringify(ch)}: ${g(x)},`).join("\n") + "\n  }";
  return `// 자동 생성: tests/glyphs.gen.test.ts (UPDATE_GLYPHS=1 npx vitest run tests/glyphs.gen.test.ts)
// fixture 01~03의 버프 칸에서 labels.json 판독값을 정답으로 뽑은 숫자 글꼴. 손으로 고치지 말 것.
import type { Font, FontKind } from "./number";

export const GLYPHS: Record<FontKind, Font> = {
  yellow: ${fontStr(font.yellow)},
  white: ${fontStr(font.white)},
};
`;
}

describe("숫자 글자 견본", () => {
  it("fixture에서 0~9(노란 글씨는 ':' 포함)를 모두 뽑고, 저장된 glyphs.ts와 같다", async () => {
    const { font, report } = await build();
    const src = render(font);
    if (process.env.UPDATE_GLYPHS) writeFileSync(OUT, src);
    writeFileSync(resolve(root, "node_modules/.glyph-report.txt"), report.join("\n") + "\n" + Object.keys(font.yellow).join("") + " / " + Object.keys(font.white).join(""));
    expect(Object.keys(font.yellow).sort().join("")).toBe("0123456789:");
    expect(Object.keys(font.white).sort().join("")).toBe("0123456789");
    expect(readFileSync(OUT, "utf8")).toBe(src);
  });
});
