/**
 * 녹음 파일(내 목소리) 칸. 알림마다 어떤 파일 조각을 이어 틀지 정한다.
 * - Worker는 알림을 올릴 때 조각 이름 목록(clips)을 함께 보낸다.
 * - 메인은 조각이 **모두** 등록돼 있으면 녹음을 차례로 틀고, 하나라도 없으면 그 문장 전체를 기계 음성(TTS)으로 말한다.
 *   (한 문장 안에서 녹음과 기계 음성을 섞으면 듣기 어색하므로)
 */
export interface ClipSlot {
  id: string;
  /** 이 칸에 녹음할 문장 */
  text: string;
  group: "기본" | "스킬" | "버프 묶음" | "사냥 감시" | "룬" | "거짓말 탐지기";
  note?: string;
}

export const CLIP_SLOTS: readonly ClipSlot[] = [
  { id: "start", text: "알리미를 시작합니다", group: "기본" },
  { id: "health:share", text: "화면 공유가 끊겼습니다", group: "기본" },
  { id: "health:frozen", text: "게임 화면이 멈췄습니다", group: "기본" },
  { id: "health:layout", text: "게임 화면을 찾지 못했습니다", group: "기본" },
  { id: "skill:SOL_JANUS", text: "솔 야누스 ○초 남았습니다", group: "스킬", note: "숫자를 넣었다면 알림 기준 초와 같게. \"곧 끝납니다\"처럼 숫자 없이 녹음해도 됩니다" },
  { id: "skill:ERDA_FOUNTAIN", text: "에르다 파운틴 ○초 남았습니다", group: "스킬", note: "숫자를 넣었다면 알림 기준 초와 같게" },
  { id: "name:EXP_COUPON_3X", text: "경험치 3배 쿠폰", group: "버프 묶음" },
  { id: "name:EXP_COUPON_4X", text: "경험치 4배 쿠폰", group: "버프 묶음" },
  { id: "name:WEALTH_POTION", text: "재물 획득의 비약", group: "버프 묶음" },
  { id: "name:SMALL_WEALTH_POTION", text: "소형 재물 획득의 비약", group: "버프 묶음" },
  { id: "buffs:end", text: "곧 종료됩니다", group: "버프 묶음", note: "버프 이름 조각 뒤에 이어서 틉니다" },
  { id: "buffs", text: "버프 꺼져가요", group: "버프 묶음", note: "이름 조각이 모자라면 어떤 버프든 이 한 문장을 틉니다" },
  { id: "stop", text: "사냥이 멈췄습니다", group: "사냥 감시" },
  { id: "rune", text: "룬이 생성되었습니다", group: "룬" },
  { id: "minimap", text: "미니맵을 찾지 못했습니다", group: "룬", note: "미니맵이 10초 넘게 안 보일 때 한 번" },
  { id: "lie", text: "거짓말 탐지기! 거짓말 탐지기!", group: "거짓말 탐지기", note: "떠 있는 동안 반복. 다른 음성을 모두 끊습니다" },
];

export const CLIP_IDS = new Set(CLIP_SLOTS.map((s) => s.id));

/** 녹음 파일 하나의 최대 크기와 길이 */
export const MAX_CLIP_BYTES = 3 * 1024 * 1024;
export const MAX_CLIP_SEC = 10;

/** 조각 목록 안에서 "다른 방법"을 나누는 표시. ["name:A", "buffs:end", ALT, "buffs"] = A 조각 + 끝 조각, 안 되면 "buffs" 한 문장 */
export const ALT = "|";

/** 앞에서부터 조각이 모두 있는 첫 목록, 하나도 없으면 null(기계 음성으로) */
export function resolveClips(clips: readonly string[] | undefined, available: ReadonlySet<string>): string[] | null {
  if (!clips || clips.length === 0) return null;
  let cur: string[] = [];
  const options: string[][] = [cur];
  for (const c of clips) {
    if (c === ALT) options.push((cur = []));
    else cur.push(c);
  }
  return options.find((o) => o.length > 0 && o.every((c) => available.has(c))) ?? null;
}
