import { beforeAll, describe, expect, test } from "vitest";
import { loadFixture, FULLSCREEN } from "./helpers/loadPng";
import type { Img, Rect } from "../src/core/image";
import { FakeClock } from "../src/core/clock";
import { calibrate } from "../src/capture/layout/calibrate";
import { computeRois } from "../src/capture/layout/roi";
import { findMinimapInner, isMapMove, LOST_AFTER_MS, manualRect, MinimapTracker, SUSPECT_MS } from "../src/detectors/minimap/tracker";
import { findRunes } from "../src/detectors/rune/detect";
import { CONFIRM_HITS, GONE_AFTER_MS, RuneMachine } from "../src/detectors/rune/runeMachine";

type Key = keyof typeof FULLSCREEN;
const KEYS = Object.keys(FULLSCREEN) as Key[];
const full = {} as Record<Key, Img>;
const maps = {} as Record<"rune" | "occluded" | "noRune", Img>;

beforeAll(async () => {
  for (const k of KEYS) full[k] = await loadFixture(FULLSCREEN[k]);
  maps.rune = await loadFixture("minimap/rune.png");
  maps.occluded = await loadFixture("minimap/rune_occluded_by_cursor.png");
  maps.noRune = await loadFixture("minimap/no_rune_cursor.png");
});

/** 어두운 600×400 바탕의 (x,y)에 지도 그림을 넣고 둘레에 미니맵 회색(228) 2px 테두리를 두른다 */
function synthMinimap(map: Img, x = 20, y = 60): Img {
  const W = 600;
  const H = 400;
  const d = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < W * H; i++) d.set([30, 30, 42, 255], i * 4);
  const set = (px: number, py: number, c: number[]) => d.set([c[0], c[1], c[2], 255], (py * W + px) * 4);
  for (let yy = -2; yy < map.height + 2; yy++)
    for (let xx = -2; xx < map.width + 2; xx++)
      if (yy < 0 || xx < 0 || yy >= map.height || xx >= map.width) set(x + xx, y + yy, [228, 228, 228]);
  for (let yy = 0; yy < map.height; yy++)
    for (let xx = 0; xx < map.width; xx++) {
      const i = (yy * map.width + xx) * 4;
      set(x + xx, y + yy, [map.data[i], map.data[i + 1], map.data[i + 2]]);
    }
  return { data: d, width: W, height: H };
}
const SEARCH: Rect = { left: 0, top: 0, right: 400, bottom: 300 };

describe("미니맵 자동 탐지(FR-5.1)", () => {
  test.each(KEYS)("%s: 미니맵 안쪽 영역을 찾는다", (k) => {
    const L = calibrate(full[k])!;
    const inner = findMinimapInner(full[k], computeRois(L).minimapSearch)!;
    expect(inner).not.toBeNull();
    const w = inner.right - inner.left;
    const h = inner.bottom - inner.top;
    expect(w).toBeGreaterThan(100);
    expect(w).toBeLessThan(260);
    expect(h).toBeGreaterThan(60);
    expect(h).toBeLessThan(110);
    // 미니맵은 게임 영역 왼쪽 위에 있다
    expect(inner.top - L.game.top).toBeLessThan(110);
  });

  test.each(["rune", "occluded", "noRune"] as const)("서로 다른 맵 그림(%s)도 찾는다: 맵 3곳", (k) => {
    const img = synthMinimap(maps[k]);
    const inner = findMinimapInner(img, SEARCH)!;
    expect(inner).not.toBeNull();
    // 지도 그림이 들어 있는 자리(20,60)~ 와 거의 같다(지도 그림 자체의 테두리 조각 때문에 몇 px 차이 날 수 있음)
    expect(Math.abs(inner.left - 20)).toBeLessThanOrEqual(6);
    expect(Math.abs(inner.top - 60)).toBeLessThanOrEqual(6);
    expect(Math.abs(inner.right - (20 + maps[k].width))).toBeLessThanOrEqual(6);
    expect(Math.abs(inner.bottom - (60 + maps[k].height))).toBeLessThanOrEqual(6);
    expect(findRunes(img, inner).filter((h) => h.ok).length).toBe(k === "noRune" ? 0 : 1);
  });

  test("맵이 바뀌어 미니맵 크기가 달라지면 2번 연속 확인 뒤 바꾼다", () => {
    const c = new FakeClock(0);
    const t = new MinimapTracker(c);
    const a = findMinimapInner(synthMinimap(maps.rune), SEARCH)!;
    const b = findMinimapInner(synthMinimap(maps.noRune), SEARCH)!;
    expect(t.update(a).events).toEqual([{ type: "found", rect: a }]);
    c.advance(500);
    const r1 = t.update(b);
    expect(r1.inner).toEqual(a);
    expect(r1.events).toEqual([]);
    c.advance(500);
    const r2 = t.update(b);
    expect(r2.inner).toEqual(b);
    expect(r2.events).toEqual([{ type: "changed", from: a, to: b }]);
  });

  describe("미니맵이 가려져 잘못 찾은 테두리(2026-12-26 진단)", () => {
    const real: Rect = { left: 10, top: 101, right: 197, bottom: 192 };
    const skillRow: Rect = { left: 60, top: 217, right: 401, bottom: 271 };
    const setup = () => {
      const c = new FakeClock(0);
      const t = new MinimapTracker(c);
      t.update(real);
      const step = (r: Parameters<typeof t.update>[0]) => (c.advance(500), t.update(r));
      return { t, step };
    };

    test("스킬 창의 목록 한 줄이 11초 보여도 미니맵 자리를 지킨다", () => {
      const { step } = setup();
      for (let k = 0; k < 22; k++) {
        const r = step(skillRow);
        expect(r.inner).toEqual(real);
        expect(r.events).toEqual([]);
      }
      expect(step(real).events).toEqual([]);
    });

    test("오른쪽 변이 데미지 숫자에 가려 1초 넓게 보여도 그대로", () => {
      const { step } = setup();
      for (let k = 0; k < 4; k++) expect(step({ ...real, right: 401, cut: true }).inner).toEqual(real);
      expect(step(real).events).toEqual([]);
    });

    test("오래(30초) 이어지면 정말 옮긴 것으로 보고 받아들인다", () => {
      const { step } = setup();
      let r = step(skillRow);
      for (let k = 0; k < SUSPECT_MS / 500; k++) r = step(skillRow);
      expect(r.inner).toEqual(skillRow);
    });

    test("스킬 창을 연 채 시작해 잘못 잡았어도, 진짜 미니맵이 보이면 2번 만에 바로잡는다", () => {
      const t = new MinimapTracker(new FakeClock(0));
      t.update(skillRow);
      t.update(real);
      expect(t.update(real).inner).toEqual(real);
    });

    test("맵 이동(모서리는 그대로, 크기만 바뀜)은 전처럼 2번이면 바꾼다", () => {
      const { step } = setup();
      const next = { ...real, right: 220, bottom: 173 };
      step(next);
      expect(step(next).inner).toEqual(next);
    });

    test("맵 이동은 크기가 달라졌을 때만(창이 움직이면 자리만 바뀐다)", () => {
      expect(isMapMove(real, { ...real, right: real.right + 39, bottom: real.bottom + 45 })).toBe(true);
      expect(isMapMove(real, { left: 30, top: 80, right: 217, bottom: 171 })).toBe(false);
    });

    test("변이 안 보이면 cut으로 알려 준다", () => {
      const img = synthMinimap(maps.rune);
      expect(findMinimapInner(img, SEARCH)!.cut).toBeUndefined();
      // 오른쪽 세로 변을 지운다
      const x0 = 20 + maps.rune.width;
      for (let y = 62; y < 58 + maps.rune.height; y++) for (let x = x0 - 6; x < x0 + 8; x++) img.data.set([30, 30, 42, 255], (y * img.width + x) * 4);
      expect(findMinimapInner(img, SEARCH)?.cut).toBe(true);
    });
  });

  test("잠깐 못 찾으면(로딩 화면) 마지막 위치를 쓰고, 10초 넘으면 lost → 다시 보이면 found", () => {
    const c = new FakeClock(0);
    const t = new MinimapTracker(c);
    const a: Rect = { left: 10, top: 40, right: 200, bottom: 130 };
    t.update(a);
    for (let k = 0; k < LOST_AFTER_MS / 500 - 1; k++) {
      c.advance(500);
      const r = t.update(null);
      expect(r.inner).toEqual(a);
      expect(r.lost).toBe(false);
    }
    c.advance(1000);
    const r = t.update(null);
    expect(r.lost).toBe(true);
    expect(r.inner).toBeNull();
    expect(r.events).toEqual([{ type: "lost" }]);
    c.advance(500);
    expect(t.update(null).events).toEqual([]);
    c.advance(500);
    const back = t.update(a);
    expect(back.lost).toBe(false);
    expect(back.events).toEqual([{ type: "found", rect: a }]);
  });

  test("직접 지정한 영역: 자동으로 못 찾을 때만 쓰고, 자동이 찾으면 자동을 쓴다", () => {
    const c = new FakeClock(0);
    const t = new MinimapTracker(c);
    const game: Rect = { left: 1, top: 31, right: 1367, bottom: 799 };
    const man = manualRect({ dx: 5, dy: 70, w: 180, h: 80 }, game)!;
    expect(man).toEqual({ left: 6, top: 101, right: 186, bottom: 181 });
    const r = t.update(null, man);
    expect(r.source).toBe("manual");
    expect(r.inner).toEqual(man);
    expect(r.events).toEqual([{ type: "manual", rect: man }]);
    c.advance(500);
    expect(t.update(null, man).events).toEqual([]);
    const auto: Rect = { left: 10, top: 40, right: 200, bottom: 130 };
    c.advance(500);
    const r2 = t.update(auto, man);
    expect(r2.source).toBe("auto");
    expect(r2.inner).toEqual(auto);
    expect(manualRect(null, game)).toBeNull();
  });
});

describe("룬 상태 기계(SPEC §7)", () => {
  const setup = () => {
    const c = new FakeClock(0);
    const m = new RuneMachine(c);
    m.start();
    const step = (seen: boolean, blocked = false) => {
      c.advance(500);
      return m.update({ seen, blocked });
    };
    return { c, m, step };
  };

  test("세션 전(off)에는 아무것도 하지 않는다", () => {
    const c = new FakeClock(0);
    const m = new RuneMachine(c);
    expect(m.update({ seen: true, blocked: false }).alert).toBeNull();
    expect(m.update({ seen: true, blocked: false }).alert).toBeNull();
  });

  test("1회 감지만으로는 알리지 않고, 2회 연속이면 알린다", () => {
    const { step } = setup();
    expect(step(true).alert).toBeNull();
    expect(step(false).alert).toBeNull();
    expect(step(true).alert).toBeNull();
    const r = step(true);
    expect(CONFIRM_HITS).toBe(2);
    expect(r.alert).toBe("raise");
    expect(r.snap.state).toBe("present");
    expect(r.events).toEqual([{ type: "appeared" }]);
  });

  test("커서로 2.5초 가려져도 유지, 3초 이상 안 보이면 해제", () => {
    const { step } = setup();
    step(true);
    step(true);
    for (let k = 0; k < 5; k++) expect(step(false).alert).toBeNull();
    expect(step(true).snap.state).toBe("present");
    const rs = [];
    for (let k = 0; k < GONE_AFTER_MS / 500; k++) rs.push(step(false));
    expect(rs.map((r) => r.alert).filter(Boolean)).toEqual(["clear"]);
    expect(rs[rs.length - 1].snap.state).toBe("none");
    expect(rs[rs.length - 1].events[0].type).toBe("gone");
  });

  test("화면 이상 중에는 멈추고 알림을 끈다 → 풀리면 다시 2회 연속 확인", () => {
    const { step } = setup();
    step(true);
    expect(step(true).alert).toBe("raise");
    const p = step(true, true);
    expect(p.alert).toBe("clear");
    expect(p.snap.state).toBe("paused");
    expect(step(true, true).alert).toBeNull();
    expect(step(true).alert).toBeNull();
    expect(step(true).alert).toBe("raise");
  });

  test("정지하면 켜져 있던 알림을 끄라고 돌려준다", () => {
    const { m, step } = setup();
    step(true);
    step(true);
    expect(m.stop()).toBe("clear");
    expect(m.stop()).toBeNull();
  });
});
