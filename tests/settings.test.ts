import { describe, it, expect } from "vitest";
import { DEFAULT_SETTINGS, loadSettings, saveSettings, sanitize, STORAGE_KEY, type KV } from "../src/storage/settings";

const memKV = (): KV & { m: Map<string, string> } => {
  const m = new Map<string, string>();
  return { m, getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v) };
};

describe("settings", () => {
  it("저장된 값이 없으면 SPEC §10.1 기본값", () => {
    const s = loadSettings(memKV());
    expect(s).toEqual(DEFAULT_SETTINGS);
    expect(s.janusLeadSec).toBe(10);
    expect(s.fountainLeadSec).toBe(5);
    expect(s.couponLeadSec).toBe(30);
    expect(s.potionLeadSec).toBe(30);
    expect(s.clusterWindowSec).toBe(20);
    expect(s.stopThresholdSec).toBe(9);
    expect(s.stopRepeatSec).toBe(5);
    expect(s.runeRepeatSec).toBe(15);
    expect(s.lieRepeatSec).toBe(3);
    expect(s.muteMinutes).toBe(5);
    expect(s.ttsRate).toBe(1.1);
    expect(s.ttsVolume).toBe(1);
    expect(s.ttsVoice).toBeNull();
    expect(s.pipFontScale).toBe(1);
    expect(s.theme).toBe("light");
    expect(Object.values(s.enabled).every((v) => v === true)).toBe(true);
  });

  it("저장한 값을 다음에 그대로 불러온다", () => {
    const kv = memKV();
    saveSettings(kv, { ...DEFAULT_SETTINGS, janusLeadSec: 15, ttsVoice: "Microsoft SunHi", pipFontScale: 1.5 });
    const s = loadSettings(kv);
    expect(s.janusLeadSec).toBe(15);
    expect(s.ttsVoice).toBe("Microsoft SunHi");
    expect(s.pipFontScale).toBe(1.5);
  });

  it("범위를 벗어난 값은 잘라 내고(N 상한 599), 잘못된 값은 기본값", () => {
    const s = sanitize({ couponLeadSec: 9999, stopThresholdSec: -1, runeRepeatSec: "abc", ttsRate: "1.3", extra: 1 });
    expect(s.couponLeadSec).toBe(599);
    expect(s.stopThresholdSec).toBe(3);
    expect(s.runeRepeatSec).toBe(15);
    expect(s.ttsRate).toBe(1.3);
    expect((s as unknown as Record<string, unknown>).extra).toBeUndefined();
  });

  it("깨진 JSON이어도 기본값으로 시작한다", () => {
    const kv = memKV();
    kv.setItem(STORAGE_KEY, "{oops");
    expect(loadSettings(kv)).toEqual(DEFAULT_SETTINGS);
  });

  it("테마와 알림별 켜기·끄기를 저장하고, 모르는 값은 기본값으로 되돌린다", () => {
    const kv = memKV();
    saveSettings(kv, { ...DEFAULT_SETTINGS, theme: "dark", enabled: { ...DEFAULT_SETTINGS.enabled, rune: false } });
    const s = loadSettings(kv);
    expect(s.theme).toBe("dark");
    expect(s.enabled.rune).toBe(false);
    expect(s.enabled.janus).toBe(true);

    const bad = sanitize({ theme: "neon", enabled: { rune: "no", stop: false, hack: true } });
    expect(bad.theme).toBe("light");
    expect(bad.enabled.rune).toBe(true);
    expect(bad.enabled.stop).toBe(false);
    expect((bad.enabled as unknown as Record<string, unknown>).hack).toBeUndefined();
  });

  it("예전(v0.2) 저장값에 새 항목이 없어도 그대로 읽는다", () => {
    const kv = memKV();
    kv.setItem(STORAGE_KEY, JSON.stringify({ schemaVersion: 1, janusLeadSec: 12 }));
    const s = loadSettings(kv);
    expect(s.janusLeadSec).toBe(12);
    expect(s.theme).toBe("light");
    expect(s.enabled).toEqual(DEFAULT_SETTINGS.enabled);
  });
});
