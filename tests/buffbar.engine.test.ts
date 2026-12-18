import { describe, it, expect } from "vitest";
import { FakeClock } from "../src/core/clock";
import { BuffBarEngine, mergeTemplates } from "../src/detectors/buffbar/engine";
import { DEFAULT_SETTINGS, type Settings } from "../src/storage/settings";
import type { Img, Rect } from "../src/core/image";
import { loadWithBuffRoi, loadDefaultTemplates } from "./helpers/buffbar";

/** Worker처럼 버프창 ROI만 잘라 낸 이미지 */
function crop(img: Img, r: Rect): Img {
  const w = r.right - r.left;
  const h = r.bottom - r.top;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) data.set(img.data.subarray(((r.top + y) * img.width + r.left) * 4, ((r.top + y) * img.width + r.right) * 4), y * w * 4);
  return { data, width: w, height: h };
}

async function roiImg(k: "f02" | "f03" | "f04") {
  const { img, roi } = await loadWithBuffRoi(k);
  const c = crop(img, roi);
  return { img: c, roi: { left: 0, top: 0, right: c.width, bottom: c.height } };
}

const S = (p: Partial<Settings> = {}): Settings => ({ ...DEFAULT_SETTINGS, ...p });

describe("BuffBarEngine", () => {
  it("ROI만 잘라 넣어도 02의 대상 4개를 추적한다", async () => {
    const e = new BuffBarEngine(new FakeClock(0));
    e.setTemplates(await loadDefaultTemplates());
    const { img, roi } = await roiImg("f02");
    const r = e.process(img, roi, S(), true);
    expect(r.cells.filter((c) => c.cls !== "UNKNOWN").map((c) => c.cls).sort()).toEqual(["ERDA_FOUNTAIN", "EXP_COUPON_3X", "SOL_JANUS", "WEALTH_POTION"]);
    expect(r.tracks.map((t) => [t.cls, t.remainingSec]).sort()).toEqual([
      ["ERDA_FOUNTAIN", 43],
      ["EXP_COUPON_3X", 313],
      ["SOL_JANUS", 81],
      ["WEALTH_POTION", 3900],
    ]);
    expect(e.missing()).toEqual(["EXP_COUPON_4X", "SMALL_WEALTH_POTION"]);
  });

  it("02 → 03 재생: 야누스 N=90이면 한 번, 쿠폰 N=320이면 한 번 말한다", async () => {
    const clock = new FakeClock(0);
    const e = new BuffBarEngine(clock);
    e.setTemplates(await loadDefaultTemplates());
    const f2 = await roiImg("f02");
    const f3 = await roiImg("f03");
    const set = S({ janusLeadSec: 90, couponLeadSec: 320 });
    const said: string[] = [];
    // 02를 6초 보여 준 뒤 03(실제로 약 6초 뒤 화면)
    for (let t = 0; t <= 6000; t += 500) {
      clock.t = t;
      const f = t < 6000 ? f2 : f3;
      for (const a of e.process(f.img, f.roi, set, true).alerts) said.push(a.text);
    }
    for (let t = 6500; t <= 8000; t += 500) {
      clock.t = t;
      for (const a of e.process(f3.img, f3.roi, set, true).alerts) said.push(a.text);
    }
    expect(said).toEqual(["솔 야누스 81초 남았습니다", "경험치 3배 쿠폰 곧 종료됩니다"]);
  });

  it("세션이 꺼져 있으면 추적만 하고 알리지 않는다", async () => {
    const e = new BuffBarEngine(new FakeClock(0));
    e.setTemplates(await loadDefaultTemplates());
    const { img, roi } = await roiImg("f02");
    expect(e.process(img, roi, S({ janusLeadSec: 90 }), false).alerts).toEqual([]);
  });

  it("꺼진 종류는 추적하지 않는다", async () => {
    const clock = new FakeClock(0);
    const e = new BuffBarEngine(clock);
    e.setTemplates(await loadDefaultTemplates());
    const { img, roi } = await roiImg("f02");
    const r = e.process(img, roi, S({ enabled: { ...DEFAULT_SETTINGS.enabled, janus: false } }), true);
    expect(r.tracks.map((t) => t.cls)).not.toContain("SOL_JANUS");
  });

  it("사용자 견본이 있는 분류는 기본 견본을 쓰지 않는다", () => {
    const rgba = new Uint8ClampedArray(30 * 30 * 4);
    const m = mergeTemplates([
      { cls: "SOL_JANUS", rgba },
      { cls: "SOL_JANUS", rgba, user: true },
      { cls: "ERDA_FOUNTAIN", rgba },
    ]);
    expect(m.map((t) => [t.cls, !!t.user])).toEqual([
      ["SOL_JANUS", true],
      ["ERDA_FOUNTAIN", false],
    ]);
  });

  it("한 번 판정이 충분히 빠르다(2Hz 예산 안)", async () => {
    const e = new BuffBarEngine(new FakeClock(0));
    e.setTemplates(await loadDefaultTemplates());
    const { img, roi } = await roiImg("f04");
    e.process(img, roi, S(), true);
    const t0 = performance.now();
    for (let i = 0; i < 10; i++) e.process(img, roi, S(), true);
    const per = (performance.now() - t0) / 10;
    expect(per).toBeLessThan(40);
  });
});
