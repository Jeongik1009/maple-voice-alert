import { describe, it, expect } from "vitest";
import { fmtRecast, fmtRemain, remainText, rowStatus, timerText } from "../src/ui/alertRows";
import { heroOf } from "../src/ui/StatusView";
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

describe("스킬 재설치까지 표시(남은 지속시간 − 알림 기준)", () => {
  const S = { ...DEFAULT_SETTINGS, janusLeadSec: 14, fountainLeadSec: 5 };
  const janus = (sec: number) => ({ cls: "SOL_JANUS" as const, remainingSec: sec, precision: "second" as const, visible: true });
  it("야누스 81초, 14초 전 알림 → 1:07", () => {
    expect(fmtRecast(janus(81), S)).toBe("1:07");
    expect(timerText("janus", status({ buffs: [janus(81)] }), S)).toBe("1:07");
  });
  it("알림 기준보다 적게 남으면 '지금'", () => {
    expect(fmtRecast(janus(14), S)).toBe("지금");
    expect(fmtRecast(janus(9), S)).toBe("지금");
    expect(fmtRecast(janus(14.6), S)).toBe("1초");
  });
  it("버프(쿠폰·비약)는 그대로 남은 시간", () => {
    const s = status({ buffs: [{ cls: "EXP_COUPON_3X", remainingSec: 313, precision: "second", visible: true }] });
    expect(timerText("coupon", s, S)).toBe("5:13");
    expect(timerText("fountain", s, S)).toBe("--");
  });
  it("상태창 가운데: 재설치가 가장 가까운 것을 '재설치까지'로", () => {
    const st = (buffs: unknown[]) => ({ sessionOn: true, settings: S, status: status({ session: "running", alerts: [], buffs } as never) });
    const fountain = { cls: "ERDA_FOUNTAIN", remainingSec: 43, precision: "second", visible: true };
    const h = heroOf(st([janus(81), fountain]));
    expect([h.label, h.num, h.unit, h.caption]).toEqual(["에르다 파운틴", "38", "초", "재설치까지"]);
    // 야누스 20초(재설치까지 6초)가 파운틴(38초)보다 먼저
    expect(heroOf(st([fountain, janus(20)])).num).toBe("6");
    const now = heroOf(st([janus(10)]));
    expect([now.word, now.label]).toEqual(["지금 재설치", "솔 야누스"]);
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

describe("거짓말 탐지기 상태 글(M4)", () => {
  const S = DEFAULT_SETTINGS;
  const lie = (p: object) => status({ lie: { state: "none", sinceSec: null, type: null, streak: 0, ...p } as never });
  it("없음 / 확인 중 n/3 / 떴음 n초 / 잠시 멈춤 / 꺼짐", () => {
    expect(rowStatus("lie", S, true, lie({})).text).toBe("없음");
    expect(rowStatus("lie", S, true, lie({ streak: 2 }))).toMatchObject({ text: "확인 중 2/3", tone: "warn" });
    expect(rowStatus("lie", S, true, lie({ state: "present", sinceSec: 5.4, type: "LD_WINDOW" }))).toMatchObject({ text: "떴음 5초", tone: "bad", title: "LIE DETECTOR 창" });
    expect(rowStatus("lie", S, true, lie({ state: "paused" })).text).toBe("잠시 멈춤");
    expect(rowStatus("lie", S, false, lie({})).text).toBe("대기");
    expect(rowStatus("lie", { ...S, enabled: { ...S.enabled, lie: false } }, true, lie({})).text).toBe("꺼짐");
  });
});
