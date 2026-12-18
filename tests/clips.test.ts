import { describe, it, expect } from "vitest";
import { ALT, CLIP_IDS, CLIP_SLOTS, resolveClips } from "../src/alerts/clips";
import { BUILT_IN_CLIPS } from "../src/alerts/builtInClips";
import { AlertManager, type SpeechCommand } from "../src/alerts/AlertManager";
import { FakeClock } from "../src/core/clock";
import { BuffAlerter } from "../src/detectors/buffbar/buffAlerts";
import { DEFAULT_SETTINGS } from "../src/storage/settings";
import { HEALTH_TEXT } from "../src/detectors/health/HealthMonitor";

describe("녹음 파일 조각", () => {
  it("모두 있으면 그 순서대로, 하나라도 없으면 기계 음성(null)", () => {
    const have = new Set(["name:WEALTH_POTION", "buffs:end"]);
    expect(resolveClips(["name:WEALTH_POTION", "buffs:end"], have)).toEqual(["name:WEALTH_POTION", "buffs:end"]);
    expect(resolveClips(["name:WEALTH_POTION", "name:EXP_COUPON_4X", "buffs:end"], have)).toBeNull();
    expect(resolveClips(undefined, have)).toBeNull();
  });

  it("버프·스킬 알림이 쓰는 조각 이름은 모두 등록 칸에 있다", () => {
    const al = new BuffAlerter();
    const base = { generation: 1, confirmed: true, visible: true, text: "", precision: "second" as const };
    const specs = al.evaluate(
      [
        { ...base, cls: "SOL_JANUS", remainingSec: 5 },
        { ...base, cls: "EXP_COUPON_4X", remainingSec: 20 },
        { ...base, cls: "SMALL_WEALTH_POTION", remainingSec: 25 },
      ],
      DEFAULT_SETTINGS,
    );
    expect(specs.map((s) => s.clips)).toEqual([["skill:SOL_JANUS"], ["name:EXP_COUPON_4X", "name:SMALL_WEALTH_POTION", "buffs:end", ALT, "buffs"]]);
    for (const s of specs) for (const c of s.clips!) expect(c === ALT || CLIP_IDS.has(c)).toBe(true);
  });

  it("다른 방법(ALT): 이름 조각이 모두 있으면 그걸로, 아니면 한 문장 녹음, 그것도 없으면 기계 음성", () => {
    const clips = ["name:WEALTH_POTION", "buffs:end", ALT, "buffs"];
    expect(resolveClips(clips, new Set(["name:WEALTH_POTION", "buffs:end", "buffs"]))).toEqual(["name:WEALTH_POTION", "buffs:end"]);
    expect(resolveClips(clips, new Set(["buffs"]))).toEqual(["buffs"]);
    expect(resolveClips(clips, new Set(["buffs:end"]))).toBeNull();
  });

  it("기본 녹음: 야누스·파운틴·룬·버프·사냥 멈춤 칸이 있고 모두 등록 칸 이름이다", () => {
    expect(BUILT_IN_CLIPS.map((c) => c.id).sort()).toEqual(["buffs", "lie", "rune", "skill:ERDA_FOUNTAIN", "skill:SOL_JANUS", "stop"]);
    for (const c of BUILT_IN_CLIPS) {
      expect(CLIP_IDS.has(c.id)).toBe(true);
      expect(c.durationSec).toBeGreaterThan(1);
      expect(c.durationSec).toBeLessThan(2);
    }
  });

  it("화면 이상 경고 문장과 등록 칸 문장이 같다", () => {
    const text = (id: string) => CLIP_SLOTS.find((s) => s.id === id)!.text;
    expect(text("health:share")).toBe(HEALTH_TEXT.shareEnded);
    expect(text("health:frozen")).toBe(HEALTH_TEXT.frozen);
    expect(text("health:layout")).toBe(HEALTH_TEXT.layoutLost);
  });

  it("AlertManager가 조각 목록을 말하기 명령에 실어 보낸다(반복 알림 포함)", () => {
    const c = new FakeClock(0);
    const am = new AlertManager(c);
    const log: SpeechCommand[] = [];
    am.addSink({ command: (x) => log.push(x) });
    am.raise({ key: "health:share", priority: 1, text: "화면 공유가 끊겼습니다", repeatSec: 10, clips: ["health:share"] });
    const s1 = log.find((x) => x.type === "speak") as Extract<SpeechCommand, { type: "speak" }>;
    expect(s1.clips).toEqual(["health:share"]);
    am.speechEnded(s1.id);
    c.advance(10_000);
    am.tick();
    const speaks = log.filter((x) => x.type === "speak") as Extract<SpeechCommand, { type: "speak" }>[];
    expect(speaks).toHaveLength(2);
    expect(speaks[1].clips).toEqual(["health:share"]);
  });
});
