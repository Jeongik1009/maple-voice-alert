/**
 * 한국어 음성 고르기. Edge에는 오래된 오프라인 음성(Heami, 딱딱함)과
 * 온라인 "Natural" 음성(SunHi·InJoon·Hyunsu, 자연스러움)이 함께 있다.
 * 사용자가 따로 고르지 않으면 밝고 산뜻한 SunHi(Natural)를 먼저 쓴다.
 */
export interface VoiceLike {
  name: string;
  voiceURI: string;
  lang: string;
  localService: boolean;
}

/** 기본으로 쓸 순서. 앞에 있을수록 먼저. */
const PREFERRED = ["sunhi", "injoon", "hyunsu", "seohyun", "yuna"];

export const isKorean = (v: VoiceLike) => v.lang.toLowerCase().replace("_", "-").startsWith("ko");
export const isNatural = (v: VoiceLike) => /natural|neural|online/i.test(v.name);

function score(v: VoiceLike): number {
  const n = v.name.toLowerCase();
  const pref = PREFERRED.findIndex((p) => n.includes(p));
  let s = 0;
  if (isNatural(v)) s += 100;
  if (pref >= 0) s += 50 - pref * 5;
  if (v.lang === "ko-KR") s += 1;
  return s;
}

/** 한국어 음성을 추천 순서로 정렬한다. */
export function rankKoreanVoices<T extends VoiceLike>(voices: T[]): T[] {
  return voices.filter(isKorean).sort((a, b) => score(b) - score(a));
}

/** 설정값(voiceURI)이 있으면 그것, 없으면 추천 1순위. */
export function pickVoice<T extends VoiceLike>(voices: T[], voiceURI: string | null): T | null {
  const ko = rankKoreanVoices(voices);
  return ko.find((v) => v.voiceURI === voiceURI) ?? ko[0] ?? null;
}

/** 온라인 음성이 실패했을 때 쓸 오프라인 음성. */
export function pickOfflineVoice<T extends VoiceLike>(voices: T[]): T | null {
  return rankKoreanVoices(voices).find((v) => v.localService && !isNatural(v)) ?? null;
}

const KNOWN: Record<string, string> = {
  sunhi: "선희 · 밝은 여성 목소리",
  injoon: "인준 · 차분한 남성 목소리",
  hyunsu: "현수 · 부드러운 남성 목소리",
  heami: "해미 · 기본 목소리(기계음)",
};

/** 목록에 보여 줄 이름. */
export function describeVoice(v: VoiceLike): string {
  const n = v.name.toLowerCase();
  const key = Object.keys(KNOWN).find((k) => n.includes(k));
  const base = key ? KNOWN[key] : v.name.replace(/^Microsoft\s+/i, "");
  const tag = isNatural(v) ? "자연스러움" : v.localService ? "오프라인" : "";
  return tag ? `${base} (${tag})` : base;
}
