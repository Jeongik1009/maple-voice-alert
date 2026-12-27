import { beforeAll, describe, expect, test } from "vitest";
import { loadFixture, FULLSCREEN } from "./helpers/loadPng";
import { calibrate, type Layout } from "../src/capture/layout/calibrate";
import { computeRois } from "../src/capture/layout/roi";
import { crop, type Img, type Rect } from "../src/core/image";
import { playArea, type PlayArea } from "../src/detectors/huntingStop/playArea";
import { DEFAULT_MODEL, MAX_THRESHOLD, MIN_THRESHOLD, ROW_STEP, addNewStrokeColors, newStrokeCount, strokeMask, type DamageModel, type StrokeMask } from "../src/detectors/huntingStop/damage";
import { makeModel } from "../src/detectors/huntingStop/calibrate";
import { expDiff, expChanged, expRect, expSignature, EXP_MIN_CHANGED } from "../src/detectors/huntingStop/exp";

type Key = keyof typeof FULLSCREEN;
const KEYS = Object.keys(FULLSCREEN) as Key[];
const imgs = {} as Record<Key, Img>;
const lays = {} as Record<Key, Layout>;
const areas = {} as Record<Key, PlayArea>;

beforeAll(async () => {
  for (const k of KEYS) {
    imgs[k] = await loadFixture(FULLSCREEN[k]);
    lays[k] = calibrate(imgs[k])!;
    areas[k] = playArea(lays[k], computeRois(lays[k]));
  }
});

const T = DEFAULT_MODEL.threshold;
const mask = (k: Key, img = imgs[k], model: DamageModel = DEFAULT_MODEL) => strokeMask(img, areas[k].area, model, areas[k].excludes);
const bright = (img: Img, f: number): Img => ({
  ...img,
  data: img.data.map((v, i) => (i % 4 === 3 ? v : Math.min(255, Math.round(v * f)))) as Uint8ClampedArray,
});
const shiftUp = (img: Img, s: number): Img => {
  const d = new Uint8ClampedArray(img.data.length);
  d.set(img.data.subarray(s * img.width * 4));
  return { ...img, data: d };
};
/** src의 r 영역을 dst 같은 자리에 붙인 새 이미지 */
const paste = (dst: Img, src: Img, r: Rect): Img => {
  const out = { ...dst, data: new Uint8ClampedArray(dst.data) };
  for (let y = r.top; y < r.bottom; y++)
    for (let x = r.left; x < r.right; x++) {
      const i = (y * dst.width + x) * 4;
      const j = (y * src.width + x) * 4;
      out.data.set(src.data.subarray(j, j + 4), i);
    }
  return out;
};
const bitsIn = (m: StrokeMask, r: Rect) => {
  let n = 0;
  for (let k = 0; k < m.rows; k++) {
    const y = m.area.top + k * ROW_STEP;
    if (y < r.top || y >= r.bottom) continue;
    for (let x = Math.max(r.left, m.area.left); x < Math.min(r.right, m.area.right); x++) n += m.bits[k * m.width + x - m.area.left] === 2 ? 1 : 0;
  }
  return n;
};

describe("판정 영역(playArea)", () => {
  test.each(KEYS)("%s: 버프창·미니맵을 빼고, 아래 UI(퀵슬롯·상태바) 위에서 끝난다", (k) => {
    const L = lays[k];
    const { area, excludes } = areas[k];
    expect(area.bottom).toBeLessThanOrEqual(L.anchors.statusBars.hpTop - 25);
    expect(area.bottom - area.top).toBeGreaterThan(500);
    const rois = computeRois(L);
    expect(excludes).toContainEqual(rois.buffBar);
    const mm = excludes[1];
    expect(mm.bottom).toBeGreaterThan(L.anchors.minimap.bottom + 20);
    // 버프창·미니맵 안에는 표시가 없다
    const m = mask(k);
    expect(bitsIn(m, rois.buffBar)).toBe(0);
    expect(bitsIn(m, mm)).toBe(0);
  });
});

describe("데미지 스킨(FR-6.3) — 수용 기준: 03은 활동, 02는 데미지 없음", () => {
  test("03(정상 사냥): 한 장만 봐도 획이 02의 8배 이상", () => {
    const a = mask("f03").count;
    const b = mask("f02").count;
    expect(a).toBeGreaterThan(8 * b);
    expect(a).toBeGreaterThan(5 * T);
  });

  // 기준이 500일 때는 "10배 이상"이었다. 기준을 2500으로 올린 뒤(실제 락 잡음 450~1400 때문)에도 2배 넘게 남는다.
  test("03: 데미지가 떠오르면(4·8px 위로 이동) 새로 생긴 획이 임계값의 2배 이상", () => {
    for (const s of [4, 8]) expect(newStrokeCount(mask("f03"), mask("f03", shiftUp(imgs.f03, s)))).toBeGreaterThan(2 * T);
  });

  test("02(락): 같은 장면이 이어지면(밝기만 ±2% 흔들림) 새로 생긴 획이 임계값 미만", () => {
    const n = newStrokeCount(mask("f02", bright(imgs.f02, 1.02)), mask("f02", bright(imgs.f02, 0.98)));
    expect(n).toBeLessThan(T / 2);
    expect(newStrokeCount(mask("f02"), mask("f02"))).toBe(0);
  });

  test("02: 피격 데미지(2143 주황, 465 보라)는 거의 세지 않는다", () => {
    const m = mask("f02");
    expect(bitsIn(m, { left: 840, top: 178, right: 940, bottom: 224 })).toBeLessThan(30);
    expect(bitsIn(m, { left: 650, top: 335, right: 735, bottom: 380 })).toBeLessThan(30);
  });

  test("02에 03의 데미지 부분을 붙이면 새로 생긴 획이 임계값의 3배 이상", () => {
    const r = { left: 420, top: 200, right: 1360, bottom: 390 };
    const withDmg = paste(imgs.f02, imgs.f03, r);
    expect(newStrokeCount(mask("f02", withDmg), mask("f02"))).toBeGreaterThan(3 * T);
  });

  test.each(["f01", "f04", "f05"] as Key[])("%s: 움직이지 않는 글씨·장식은 같은 장면이 이어지면 빠진다", (k) => {
    expect(newStrokeCount(mask(k, bright(imgs[k], 1.02)), mask(k, bright(imgs[k], 0.98)))).toBeLessThan(T / 2);
  });

  test("03 프레임으로 보정한 모델도 03은 있음, 02는 없음", () => {
    const hist = new Array(13).fill(0);
    const scores: number[] = [];
    for (const sh of [2, 4, 6, 8]) {
      const prev = mask("f03", shiftUp(imgs.f03, sh));
      const cur = mask("f03");
      scores.push(...new Array(5).fill(newStrokeCount(cur, prev)));
      addNewStrokeColors(imgs.f03, cur, prev, hist);
    }
    const r = makeModel(scores, hist, 1);
    expect(r.ok).toBe(true);
    const m = r.model!;
    expect(m.threshold).toBeGreaterThanOrEqual(MIN_THRESHOLD);
    expect(m.threshold).toBeLessThanOrEqual(MAX_THRESHOLD);
    expect(newStrokeCount(mask("f03", imgs.f03, m), mask("f03", shiftUp(imgs.f03, 4), m))).toBeGreaterThan(2 * m.threshold);
    expect(newStrokeCount(mask("f02", bright(imgs.f02, 1.02), m), mask("f02", bright(imgs.f02, 0.98), m))).toBeLessThan(m.threshold / 4);
    // 02 위에 03 데미지가 새로 뜨면 보정 모델로도 있음
    const withDmg = paste(imgs.f02, imgs.f03, { left: 420, top: 200, right: 1360, bottom: 390 });
    expect(newStrokeCount(mask("f02", withDmg, m), mask("f02", imgs.f02, m))).toBeGreaterThan(m.threshold);
  });

  test("성능: 1366×768 한 번 판정이 15ms 이하", () => {
    mask("f03");
    const t = performance.now();
    for (let i = 0; i < 10; i++) mask("f03");
    expect((performance.now() - t) / 10).toBeLessThan(15);
  });
});

describe("EXP 변화(FR-6.2)", () => {
  test.each(KEYS)("%s: EXP 영역은 MP 바 아래, 게임 가운데", (k) => {
    const L = lays[k];
    const r = expRect(L);
    const cx = (L.game.left + L.game.right) / 2;
    expect(r.top).toBeGreaterThan(L.anchors.statusBars.mpBottom);
    expect(Math.abs((r.left + r.right) / 2 - cx)).toBeLessThan(2);
    expect(r.bottom - r.top).toBeLessThanOrEqual(10);
  });

  test("04: EXP 막대 아래로 비치는 게임 배경이 번쩍여도 변화 없음(2026-12-27 진단: 멈춤 알림이 안 울린 원인)", () => {
    const L = lays.f04;
    const r = expRect(L);
    const img = { ...imgs.f04, data: new Uint8ClampedArray(imgs.f04.data) };
    // 막대(EXP 9줄) 바로 아래 줄부터 게임 아래 끝까지 흰색으로
    for (let y = L.anchors.statusBars.mpBottom + 16; y < L.game.bottom; y++)
      for (let x = 0; x < img.width; x++) img.data.fill(255, (y * img.width + x) * 4, (y * img.width + x) * 4 + 3);
    expect(expDiff(expSignature(imgs.f04, r), expSignature(img, r))).toBe(0);
  });

  test("연두색 막대가 글자 뒤까지 차도 흰 글자만 본다: 배경은 0, 밝기 ±2%는 변화 없음, 숫자가 바뀌면 변화", async () => {
    // 진단 그림: EXP 영역 둘레 20px. 영역은 왼쪽 위 (20, 20), 260×10
    const [a, b] = await Promise.all(["a", "b"].map((k) => loadFixture(`exp/bar_behind_${k}_300x31.png`)));
    const r = { left: 20, top: 20, right: 280, bottom: 30 };
    const sa = expSignature(a, r);
    const white = sa.cells.filter((c) => c === 2).length;
    expect(white).toBeGreaterThan(150);
    expect(white).toBeLessThan(700);
    // 글자가 없는 왼쪽 40px은 모두 바탕
    for (let y = 0; y < 10; y++) for (let x = 0; x < 40; x++) expect(sa.cells[y * 260 + x]).toBe(0);
    expect(expDiff(expSignature(bright(a, 1.02), r), expSignature(bright(a, 0.98), r))).toBeLessThan(EXP_MIN_CHANGED);
    expect(expDiff(sa, expSignature(b, r))).toBeGreaterThan(60);
  });

  test("04: 글자 줄에 밝은 글자가 있고, 같은 화면(밝기 ±2%)은 변화 없음", () => {
    const r = expRect(lays.f04);
    const a = expSignature(imgs.f04, r);
    expect(a.cells.filter((c) => c === 2).length).toBeGreaterThan(100);
    expect(expDiff(expSignature(bright(imgs.f04, 1.02), r), expSignature(bright(imgs.f04, 0.98), r))).toBeLessThan(EXP_MIN_CHANGED);
  });

  test("04: 숫자 한 칸이 바뀌면 변화", () => {
    const r = expRect(lays.f04);
    // 글자 줄 오른쪽 절반을 7px(한 글자 폭) 왼쪽으로 민 이미지 = 숫자가 바뀐 것처럼 보임
    const img = { ...imgs.f04, data: new Uint8ClampedArray(imgs.f04.data) };
    const mid = Math.round((r.left + r.right) / 2);
    for (let y = r.top; y < r.bottom; y++)
      for (let x = mid; x < r.right - 7; x++) {
        const i = (y * img.width + x) * 4;
        img.data.set(imgs.f04.data.subarray(i + 28, i + 32), i);
      }
    expect(expChanged(expSignature(imgs.f04, r), expSignature(img, r))).toBe(true);
  });

  test("04: HP/MP 숫자·퀵슬롯이 바뀌어도 변화 없음", () => {
    const L = lays.f04;
    const r = expRect(L);
    const img = { ...imgs.f04, data: new Uint8ClampedArray(imgs.f04.data) };
    // HP 바 위부터 MP 바 아래 끝까지, 화면 전체 폭을 흰색으로 칠한다
    for (let y = L.anchors.statusBars.hpTop - 30; y < L.anchors.statusBars.mpBottom; y++)
      for (let x = 0; x < img.width; x++) img.data.fill(255, (y * img.width + x) * 4, (y * img.width + x) * 4 + 3);
    expect(expDiff(expSignature(imgs.f04, r), expSignature(img, r))).toBe(0);
  });

  test("잘라 온 이미지에서도 offset으로 같은 서명", () => {
    const r = expRect(lays.f04);
    const part = crop(imgs.f04, r);
    expect(expDiff(expSignature(part, r, { x: r.left, y: r.top }), expSignature(imgs.f04, r))).toBe(0);
  });
});
