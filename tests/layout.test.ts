import { describe, it, expect, beforeAll } from "vitest";
import { loadFixture, FULLSCREEN } from "./helpers/loadPng";
import { wrapInWindow, solid } from "./helpers/synth";
import type { Img } from "../src/core/image";
import { findMinimapFrame, findStatusBars } from "../src/capture/layout/anchors";
import { calibrate } from "../src/capture/layout/calibrate";
import { computeRois } from "../src/capture/layout/roi";
import { LayoutTracker } from "../src/capture/layout/LayoutTracker";

let f: Record<"f01" | "f02" | "f03" | "f04" | "f06", Img>;
beforeAll(async () => {
  f = {
    f01: await loadFixture(FULLSCREEN.f01),
    f02: await loadFixture(FULLSCREEN.f02),
    f03: await loadFixture(FULLSCREEN.f03),
    f04: await loadFixture(FULLSCREEN.f04),
    f06: await loadFixture(FULLSCREEN.f06),
  };
});

describe("앵커: 미니맵 테두리", () => {
  it("02·03에서 미니맵 테두리 네 변을 찾는다", () => {
    const m2 = findMinimapFrame(f.f02)!;
    expect(m2).not.toBeNull();
    expect(m2.top).toBe(67);
    expect(m2.left).toBe(4);
    expect(m2.right).toBe(194);
    expect(m2.bottom).toBe(161);
    const m3 = findMinimapFrame(f.f03)!;
    expect(m3.top).toBe(63);
    expect(m3.left).toBe(3);
  });

  it("왼쪽이 잘린 01에서도 위·아래·오른쪽 변을 찾고 왼쪽은 없음으로 둔다", () => {
    const m1 = findMinimapFrame(f.f01)!;
    expect(m1).not.toBeNull();
    expect(m1.top).toBe(68);
    expect(m1.right).toBe(188);
    expect(m1.left).toBeNull();
  });
});

describe("앵커: HP/MP 바", () => {
  it("세 fixture 모두에서 HP·MP 바 쌍을 찾는다", () => {
    const expected = { f01: [580, 714], f02: [586, 713], f03: [585, 709] } as const;
    for (const k of ["f01", "f02", "f03"] as const) {
      const s = findStatusBars(f[k])!;
      expect(s, k).not.toBeNull();
      expect(s.left, k).toBe(expected[k][0]);
      expect(s.hpTop, k).toBe(expected[k][1]);
      expect(s.mpTop - s.hpTop, k).toBe(20);
    }
  });
});

describe("calibrate: 게임 영역", () => {
  it("실제 창 공유 프레임(04)에서 제목 표시줄·테두리를 뺀 정확한 1366×768 영역을 얻는다", () => {
    const L = calibrate(f.f04)!;
    expect(L).not.toBeNull();
    expect(L.game).toEqual({ left: 1, top: 31, right: 1367, bottom: 799 });
    expect(L.content.top).toBeGreaterThanOrEqual(29);
  });

  it("1024×768 창 공유(06): 미니맵 창이 모서리에서 떨어져 있어도 창 테두리로 정확한 영역", () => {
    const L = calibrate(f.f06)!;
    expect(L).not.toBeNull();
    expect(L.game).toEqual({ left: 1, top: 31, right: 1025, bottom: 799 });
    // 미니맵 테두리는 평소(+7, +68)보다 10px씩 안쪽
    expect(L.anchors.minimap.left! - L.game.left).toBe(17);
    expect(L.anchors.minimap.top - L.game.top).toBe(78);
  });

  it("1280×720 창 공유 흉내(04를 1280 폭으로 자름): HP 바가 가운데에서 벗어나도 오른쪽 끝이 정확", () => {
    // 04의 왼쪽 테두리 + 게임 x 1~1280 + 오른쪽 테두리 1열, 제목 표시줄 포함 전체 높이
    const src = f.f04;
    const W = 1282;
    const d = new Uint8ClampedArray(W * src.height * 4);
    for (let y = 0; y < src.height; y++) {
      d.set(src.data.subarray(y * src.width * 4, (y * src.width + 1281) * 4), y * W * 4);
      d.set(src.data.subarray((y * src.width + 1367) * 4, (y * src.width + 1368) * 4), (y * W + 1281) * 4);
    }
    const L = calibrate({ data: d, width: W, height: src.height })!;
    expect(L).not.toBeNull();
    expect(L.game).toEqual({ left: 1, top: 31, right: 1281, bottom: 799 });
  });

  it("02(손으로 자른 원본 크기)에서 약 1366×768 영역을 얻는다", () => {
    const L = calibrate(f.f02)!;
    expect(L).not.toBeNull();
    expect(Math.abs(L.game.left)).toBeLessThanOrEqual(4);
    expect(Math.abs(L.game.top)).toBeLessThanOrEqual(2);
    expect(L.game.right - L.game.left).toBe(1366);
    expect(Math.abs(L.game.bottom - L.game.top - 768)).toBeLessThanOrEqual(1);
    expect(L.anchors.minimap).not.toBeNull();
    expect(L.anchors.statusBars).not.toBeNull();
  });

  it("손으로 자른 01·03도 이미지와 몇 픽셀 이내로 맞는 영역을 얻는다", () => {
    for (const k of ["f01", "f03"] as const) {
      const img = f[k];
      const L = calibrate(img)!;
      expect(L, k).not.toBeNull();
      expect(Math.abs(L.game.left), k).toBeLessThanOrEqual(8);
      expect(Math.abs(L.game.top), k).toBeLessThanOrEqual(8);
      expect(Math.abs(L.game.right - img.width), k).toBeLessThanOrEqual(8);
      expect(Math.abs(L.game.bottom - img.height), k).toBeLessThanOrEqual(16);
    }
  });

  const windows = [
    { name: "밝은 제목 표시줄 31px + 1px 테두리", o: { titleBar: 31, border: 1 } },
    {
      name: "어두운 제목 표시줄 45px(150% 배율) + 8px 테두리",
      o: { titleBar: 45, border: 8, titleBg: [32, 32, 32], titleFg: [230, 230, 230], borderColor: [60, 60, 60] },
    },
    { name: "제목 표시줄 없음 + 검은 레터박스", o: { letterboxRight: 40, letterboxBottom: 25 } },
  ] as const;

  for (const w of windows) {
    it(`창 테두리 합성(${w.name})에서도 같은 게임 영역을 얻는다`, () => {
      for (const k of ["f01", "f02", "f03"] as const) {
        const base = calibrate(f[k])!;
        const wrapped = wrapInWindow(f[k], w.o as never);
        const L = calibrate(wrapped.img)!;
        expect(L, k).not.toBeNull();
        expect(Math.abs(L.game.left - (base.game.left + wrapped.offsetX)), k).toBeLessThanOrEqual(2);
        expect(Math.abs(L.game.top - (base.game.top + wrapped.offsetY)), k).toBeLessThanOrEqual(2);
        expect(Math.abs(L.game.right - (base.game.right + wrapped.offsetX)), k).toBeLessThanOrEqual(2);
        expect(Math.abs(L.game.bottom - (base.game.bottom + wrapped.offsetY)), k).toBeLessThanOrEqual(2);
      }
    });
  }

  it("검은 화면이나 단색 화면에서는 null", () => {
    expect(calibrate(solid(1366, 768, [0, 0, 0]))).toBeNull();
    expect(calibrate(solid(1366, 768, [200, 200, 200]))).toBeNull();
  });

  it("메이플 화면이 아닌 이미지(거짓말 탐지기 위키 크롭)에서는 null", async () => {
    for (const n of ["wiki_text_captcha", "wiki_click_5x", "wiki_mushroom_order"]) {
      const img = await loadFixture(`lie_detector/${n}.png`);
      expect(calibrate(img), n).toBeNull();
    }
  });
});

describe("ROI: 모서리 기준", () => {
  it("버프창 ROI가 오른쪽 위 아이콘 줄을 포함하고, 미니맵·EXP ROI가 제자리에 있다", () => {
    const img = f.f02;
    const L = calibrate(img)!;
    const r = computeRois(L, img.width, img.height);
    // 02의 버프 아이콘: 첫 줄 x≈945..1366, y≈2..32 / 마지막 줄 y≈145..175
    expect(r.buffBar.left).toBeLessThanOrEqual(930);
    expect(r.buffBar.right).toBe(L.game.right);
    expect(r.buffBar.top).toBe(0);
    expect(r.buffBar.bottom).toBeGreaterThanOrEqual(180);
    expect(r.minimapSearch.left).toBe(0);
    expect(r.minimapSearch.right).toBeGreaterThanOrEqual(200);
    // EXP 텍스트는 MP 바 아래, 가운데
    expect(r.expText.top).toBeGreaterThanOrEqual(749);
    expect(r.expText.left).toBeLessThan(600);
    expect(r.expText.right).toBeGreaterThan(780);
  });
});

describe("LayoutTracker: 재보정", () => {
  it("프레임 크기가 바뀌면 다시 보정하고, 검증·재보정 실패가 3회 이어지면 lost", () => {
    const t = new LayoutTracker();
    expect(t.update(f.f02).recalibrated).toBe(true);
    const base = t.layout!.game;

    // 같은 크기: 재보정 없음
    expect(t.update(f.f02).recalibrated).toBe(false);

    // 크기 변경(창 테두리 합성) → 재보정
    const w = wrapInWindow(f.f02, { titleBar: 31, border: 1 });
    const res = t.update(w.img);
    expect(res.recalibrated).toBe(true);
    expect(t.layout?.game.top).toBe(base.top + w.offsetY);

    // 같은 크기인데 화면이 메이플이 아님 → 3회 연속 실패 후 lost
    const black = solid(w.img.width, w.img.height, [0, 0, 0]);
    expect(t.update(black).lost).toBe(false);
    expect(t.update(black).lost).toBe(false);
    expect(t.update(black).lost).toBe(true);
  });
});

describe("calibrate: 미니맵을 접어 둔 경우(v0.7)", () => {
  const blank = (img: Img, r: { left: number; top: number; right: number; bottom: number }) => {
    const d = new Uint8ClampedArray(img.data);
    for (let y = r.top; y < r.bottom; y++) for (let x = r.left; x < r.right; x++) d.set([24, 28, 40, 255], (y * img.width + x) * 4);
    return { ...img, data: d };
  };
  it("창 공유 프레임(04)은 미니맵이 없어도 같은 게임 영역을 얻고, 미니맵은 어림값으로 둔다", () => {
    const L = calibrate(blank(f.f04, { left: 0, top: 90, right: 260, bottom: 200 }))!;
    expect(L).not.toBeNull();
    expect(L.game).toEqual({ left: 1, top: 31, right: 1367, bottom: 799 });
    expect(L.anchors.minimap.missing).toBe(true);
    expect(calibrate(f.f04)!.anchors.minimap.missing).toBeUndefined();
  });
  it("손으로 자른 스크린샷(02)은 미니맵 없이는 정하지 않는다", () => {
    expect(calibrate(blank(f.f02, { left: 0, top: 50, right: 260, bottom: 180 }))).toBeNull();
  });
});
