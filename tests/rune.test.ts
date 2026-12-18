import { beforeAll, describe, expect, test } from "vitest";
import { loadFixture, FULLSCREEN } from "./helpers/loadPng";
import { crop, imgRect, type Img, type Rect } from "../src/core/image";
import { findMinimapFrame } from "../src/capture/layout/anchors";
import { calibrate } from "../src/capture/layout/calibrate";
import { computeRois } from "../src/capture/layout/roi";
import { findRunes, RUNE_AREA } from "../src/detectors/rune/detect";

type Key = keyof typeof FULLSCREEN;
const KEYS = Object.keys(FULLSCREEN) as Key[];
const full = {} as Record<Key, Img>;
const mmInner = {} as Record<Key, Rect>;
let rune: Img, occluded: Img, noRune: Img;
/** rune.png의 룬과 그 둘레(검정·연회색 테두리 포함) 11×11. 중심은 (5,5). */
let stamp: Img;

beforeAll(async () => {
  rune = await loadFixture("minimap/rune.png");
  occluded = await loadFixture("minimap/rune_occluded_by_cursor.png");
  noRune = await loadFixture("minimap/no_rune_cursor.png");
  stamp = crop(rune, { left: 98, top: 39, right: 109, bottom: 50 });
  for (const k of KEYS) {
    full[k] = await loadFixture(FULLSCREEN[k]);
    const rois = computeRois(calibrate(full[k])!);
    const mm = findMinimapFrame(full[k], rois.minimapSearch)!;
    mmInner[k] = {
      left: (mm.left ?? rois.minimapSearch.left) + 2,
      top: mm.top + 2,
      right: (mm.right ?? rois.minimapSearch.right) - 2,
      bottom: mm.bottom - 2,
    };
  }
});

const ok = (img: Img, r: Rect = imgRect(img)) => findRunes(img, r).filter((h) => h.ok);

/** img의 (cx,cy)를 중심으로 stamp를 찍는다. keep(x,y)가 false인 룬 칸은 바탕색 c로 덮는다. */
function put(img: Img, cx: number, cy: number, keep: (dx: number, dy: number) => boolean = () => true, c = [40, 40, 50]): Img {
  const out = { ...img, data: new Uint8ClampedArray(img.data) };
  for (let y = 0; y < 11; y++)
    for (let x = 0; x < 11; x++) {
      const i = ((cy - 5 + y) * img.width + (cx - 5 + x)) * 4;
      const j = (y * 11 + x) * 4;
      out.data.set(stamp.data.subarray(j, j + 4), i);
      if (Math.abs(x - 5) + Math.abs(y - 5) <= 3 && !keep(x - 5, y - 5)) out.data.set([c[0], c[1], c[2], 255], i);
    }
  return out;
}

describe("룬 판정(FR-5.2) — 수용 기준", () => {
  test("rune.png: 룬 1개, 중심 (103,44), 25픽셀 모두 보임", () => {
    const hits = ok(rune);
    expect(hits).toHaveLength(1);
    expect([hits[0].cx, hits[0].cy]).toEqual([103, 44]);
    expect(hits[0].visible).toBe(1);
    expect(hits[0].ringDark).toBe(1);
  });

  test("rune_occluded_by_cursor.png: 커서가 덮어도 룬 1개(보이는 비율 약 0.68)", () => {
    const hits = ok(occluded);
    expect(hits).toHaveLength(1);
    expect([hits[0].cx, hits[0].cy]).toEqual([104, 45]);
    expect(hits[0].visible).toBeGreaterThanOrEqual(0.6);
    expect(hits[0].visible).toBeLessThan(0.8);
  });

  test("no_rune_cursor.png: 룬 없음", () => {
    expect(findRunes(noRune, imgRect(noRune))).toEqual([]);
  });

  test.each(KEYS)("%s 미니맵: 룬 없음(자홍색 발판 줄·분홍·노랑 점·포탈·보라 풍선)", (k) => {
    expect(ok(full[k], mmInner[k])).toEqual([]);
  });
});

describe("룬 판정 — 합성", () => {
  test("04(마을, 보라 풍선 있음) 미니맵에 룬을 찍으면 1개", () => {
    const r = mmInner.f04;
    const cx = r.left + 60;
    const cy = r.top + 30;
    const hits = ok(put(full.f04, cx, cy), r);
    expect(hits.map((h) => [h.cx, h.cy])).toEqual([[cx, cy]]);
  });

  test("02(사냥터) 미니맵 가장자리 근처에 찍어도 1개", () => {
    const r = mmInner.f02;
    const hits = ok(put(full.f02, r.right - 8, r.bottom - 8), r);
    expect(hits).toHaveLength(1);
  });

  test("절반만 보이면(위쪽 절반을 바탕색으로 덮음) 룬이 아니다", () => {
    const img = put(rune, 103, 44, (dx, dy) => dy > 0 || (dy === 0 && dx > 0));
    const all = findRunes(img, imgRect(img));
    expect(all.filter((h) => h.ok)).toEqual([]);
    expect(all[0].visible).toBeLessThan(0.6);
    expect(all[0].reason).toBe("visible");
  });

  test("60% 넘게 보이면(왼쪽 아래 몇 칸만 덮음) 룬", () => {
    const img = put(rune, 103, 44, (dx, dy) => !(dx < 0 && dy > 0));
    expect(ok(img)).toHaveLength(1);
  });

  test("검정 외곽선이 없는 같은 색 마름모는 룬이 아니다", () => {
    const img = { ...noRune, data: new Uint8ClampedArray(noRune.data) };
    for (let dy = -3; dy <= 3; dy++)
      for (let dx = -3; dx <= 3; dx++) {
        if (Math.abs(dx) + Math.abs(dy) > 3) continue;
        img.data.set([221, 102, 255, 255], ((30 + dy) * img.width + 60 + dx) * 4);
      }
    const all = findRunes(img, imgRect(img));
    expect(all.filter((h) => h.ok)).toEqual([]);
    expect(all[0].reason).toBe("outline");
  });

  test("같은 색 가로 막대나 큰 덩어리는 룬이 아니다", () => {
    const img = { ...noRune, data: new Uint8ClampedArray(noRune.data) };
    for (let x = 20; x < 60; x++) for (let y = 30; y < 33; y++) img.data.set([221, 102, 255, 255], (y * img.width + x) * 4);
    for (let x = 80; x < 92; x++) for (let y = 20; y < 32; y++) img.data.set([221, 102, 255, 255], (y * img.width + x) * 4);
    expect(ok(img)).toEqual([]);
  });

  test("RUNE_AREA는 25", () => expect(RUNE_AREA).toBe(25));

  test("성능: 400×300 탐색 영역 판정이 5ms 이하", () => {
    const img = full.f03;
    const r = { left: 0, top: 31, right: 400, bottom: 331 };
    findRunes(img, r);
    const t = performance.now();
    for (let i = 0; i < 20; i++) findRunes(img, r);
    expect((performance.now() - t) / 20).toBeLessThan(5);
  });
});
