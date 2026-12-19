/** 사용자 설정(FR-10.1). localStorage에 저장하고, 다음 세션은 마지막 저장값으로 시작한다. */
export interface Settings {
  schemaVersion: 1;
  janusLeadSec: number;
  fountainLeadSec: number;
  couponLeadSec: number;
  potionLeadSec: number;
  clusterWindowSec: number;
  stopThresholdSec: number;
  stopRepeatSec: number;
  runeRepeatSec: number;
  lieRepeatSec: number;
  muteMinutes: number;
  ttsRate: number;
  ttsVolume: number;
  /** voiceURI. null이면 추천 목소리(자연스러운 SunHi 우선, src/alerts/voices.ts) */
  ttsVoice: string | null;
  pipFontScale: number;
  /** 화면 테마. 기본은 밝은 베이지(SPEC FR-9). "system"은 Windows 설정을 따른다. */
  theme: ThemeSetting;
  /** 알림 종류별 켜기·끄기. 꺼진 알림은 인식·음성 모두 하지 않는다(M1~M4 인식기가 따른다). */
  enabled: Record<AlertKind, boolean>;
}

export type ThemeSetting = "system" | "light" | "dark";
export const THEMES: readonly ThemeSetting[] = ["system", "light", "dark"];

export type AlertKind = "janus" | "fountain" | "coupon" | "potion" | "stop" | "rune" | "lie";
export const ALERT_KINDS: readonly AlertKind[] = ["janus", "fountain", "coupon", "potion", "stop", "rune", "lie"];

export type NumericKey = Exclude<keyof Settings, "schemaVersion" | "ttsVoice" | "theme" | "enabled">;

export const DEFAULT_SETTINGS: Settings = {
  schemaVersion: 1,
  janusLeadSec: 10,
  fountainLeadSec: 5,
  couponLeadSec: 30,
  potionLeadSec: 30,
  clusterWindowSec: 20,
  stopThresholdSec: 9,
  stopRepeatSec: 5,
  runeRepeatSec: 15,
  lieRepeatSec: 3,
  muteMinutes: 5,
  ttsRate: 1.1,
  ttsVolume: 1.0,
  ttsVoice: null,
  pipFontScale: 1.0,
  theme: "light",
  enabled: { janus: true, fountain: true, coupon: true, potion: true, stop: true, rune: true, lie: true },
};

/**
 * 화면에 보일 이름·단위·범위. 알림 시점 N의 상한은 599초(SPEC FR-4 권장).
 * scale: 화면에 보일 때 곱하는 수(음량은 0~1로 저장하고 0~100%로 보여 준다).
 * sliderMax: 슬라이더 끝값. 자주 쓰는 범위만 슬라이더로 촘촘히 고르고, 그보다 큰 값은 숫자 칸에 쳐서 넣는다(max까지).
 */
export const SETTING_META: Record<NumericKey, { label: string; unit: string; min: number; max: number; step: number; scale?: number; sliderMax?: number }> = {
  janusLeadSec: { label: "솔 야누스 종료 몇 초 전 알림", unit: "초", min: 1, max: 599, step: 1, sliderMax: 60 },
  fountainLeadSec: { label: "에르다 파운틴 종료 몇 초 전 알림", unit: "초", min: 1, max: 599, step: 1, sliderMax: 60 },
  couponLeadSec: { label: "경험치 쿠폰 종료 몇 초 전 알림", unit: "초", min: 1, max: 599, step: 1, sliderMax: 300 },
  potionLeadSec: { label: "재획비·소형 재획비 종료 몇 초 전 알림", unit: "초", min: 1, max: 599, step: 1, sliderMax: 300 },
  clusterWindowSec: { label: "버프 묶음 알림 기준", unit: "초", min: 0, max: 300, step: 1, sliderMax: 120 },
  stopThresholdSec: { label: "사냥 멈춤 판정 시간", unit: "초", min: 3, max: 120, step: 1, sliderMax: 60 },
  stopRepeatSec: { label: "사냥 멈춤 반복 간격", unit: "초", min: 2, max: 120, step: 1, sliderMax: 60 },
  runeRepeatSec: { label: "룬 반복 간격", unit: "초", min: 3, max: 300, step: 1, sliderMax: 120 },
  lieRepeatSec: { label: "거짓말 탐지기 반복 간격", unit: "초", min: 2, max: 60, step: 1, sliderMax: 30 },
  muteMinutes: { label: "음소거 시간", unit: "분", min: 1, max: 60, step: 1 },
  ttsRate: { label: "음성 속도", unit: "배", min: 0.5, max: 2, step: 0.1 },
  ttsVolume: { label: "알림 음량", unit: "%", min: 0, max: 1, step: 0.05, scale: 100 },
  pipFontScale: { label: "상태창 글씨 크기", unit: "배", min: 0.75, max: 3, step: 0.25 },
};

export const STORAGE_KEY = "mva.settings";

export interface KV {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
}

/** 알 수 없는 값을 안전한 설정으로 바꾼다. 범위를 벗어나면 잘라 내고, 숫자가 아니면 기본값. */
export function sanitize(raw: unknown): Settings {
  const src = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const out: Settings = { ...DEFAULT_SETTINGS };
  for (const k of Object.keys(SETTING_META) as NumericKey[]) {
    const m = SETTING_META[k];
    const v = typeof src[k] === "string" ? Number(src[k]) : src[k];
    if (typeof v === "number" && Number.isFinite(v)) {
      const clamped = Math.min(m.max, Math.max(m.min, v));
      out[k] = m.step >= 1 ? Math.round(clamped) : Math.round(clamped * 100) / 100;
    }
  }
  out.ttsVoice = typeof src.ttsVoice === "string" && src.ttsVoice ? src.ttsVoice : null;
  out.theme = THEMES.includes(src.theme as ThemeSetting) ? (src.theme as ThemeSetting) : DEFAULT_SETTINGS.theme;
  const en = (src.enabled && typeof src.enabled === "object" ? src.enabled : {}) as Record<string, unknown>;
  out.enabled = { ...DEFAULT_SETTINGS.enabled };
  for (const k of ALERT_KINDS) if (typeof en[k] === "boolean") out.enabled[k] = en[k];
  return out;
}

export function loadSettings(kv: KV): Settings {
  try {
    const s = kv.getItem(STORAGE_KEY);
    return s ? sanitize(JSON.parse(s)) : { ...DEFAULT_SETTINGS };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(kv: KV, s: Settings): Settings {
  const clean = sanitize(s);
  kv.setItem(STORAGE_KEY, JSON.stringify(clean));
  return clean;
}
