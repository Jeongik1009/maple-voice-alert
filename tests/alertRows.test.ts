import { describe, it, expect } from "vitest";
import { fmtRemain, remainText, rowStatus } from "../src/ui/alertRows";
import { DEFAULT_SETTINGS } from "../src/storage/settings";
import type { StatusSnapshot } from "../src/worker/protocol";

const status = (p: Partial<StatusSnapshot>) => ({ buffs: [], templatesMissing: [], buffbarActive: true, ...p }) as unknown as StatusSnapshot;

describe("남은 시간 표시", () => {
  it("1:21 / 43초 / 65분", () => {
    expect(fmtRemain({ remainingSec: 81, precision: "second" })).toBe("1:21");
    expect(fmtRemain({ remainingSec: 42.4, precision: "second" })).toBe("43초");
    expect(fmtRemain({ remainingSec: 3900, precision: "minute" })).toBe("65분");
  });
  it("한 줄에 둘이면 이름을 붙인다", () => {
    const s = status({
      buffs: [
        { cls: "EXP_COUPON_3X", remainingSec: 313, precision: "second", visible: true },
        { cls: "EXP_COUPON_4X", remainingSec: 1800, precision: "minute", visible: true },
      ],
    });
    expect(remainText("coupon", s)).toBe("3배 5:13 · 4배 30분");
    expect(remainText("potion", s)).toBe("--");
  });
});

describe("알림 표 상태", () => {
  const S = DEFAULT_SETTINGS;
  it("추적 중 / 버프 없음 / 견본 없음 / 꺼짐", () => {
    const tracking = status({ buffs: [{ cls: "SOL_JANUS", remainingSec: 80, precision: "second", visible: true }] });
    expect(rowStatus("janus", S, true, tracking).text).toBe("추적 중");
    expect(rowStatus("fountain", S, true, tracking).text).toBe("버프 없음");
    expect(rowStatus("janus", { ...S, enabled: { ...S.enabled, janus: false } }, true, tracking).text).toBe("꺼짐");
    const none = status({ templatesMissing: ["EXP_COUPON_3X", "EXP_COUPON_4X"] });
    expect(rowStatus("coupon", S, true, none).text).toBe("견본 없음");
    const half = rowStatus("potion", S, true, status({ templatesMissing: ["SMALL_WEALTH_POTION"] }));
    expect(half.text).toBe("버프 없음");
    expect(half.title).toContain("소형 재물 획득의 비약");
  });
});

describe("룬 상태 글(M3)", () => {
  const S = DEFAULT_SETTINGS;
  const rune = (p: object) => status({ rune: { state: "none", sinceSec: null, minimap: "auto", lost: false, hasManual: false, ...p } as never });
  it("없음 / 룬 있음 n초 / 미니맵 못 찾음 / 직접 지정", () => {
    expect(rowStatus("rune", S, true, rune({})).text).toBe("없음");
    const p = rowStatus("rune", S, true, rune({ state: "present", sinceSec: 12.7 }));
    expect(p).toMatchObject({ text: "룬 있음 12초", tone: "bad" });
    expect(rowStatus("rune", S, true, rune({ minimap: "none", lost: true })).text).toBe("미니맵 못 찾음");
    expect(rowStatus("rune", S, true, rune({ minimap: "manual", hasManual: true })).text).toBe("없음 · 직접 지정");
    expect(rowStatus("rune", S, false, rune({})).text).toBe("대기");
    expect(rowStatus("rune", { ...S, enabled: { ...S.enabled, rune: false } }, true, rune({})).text).toBe("꺼짐");
  });
});
