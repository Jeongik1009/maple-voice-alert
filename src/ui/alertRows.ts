import type { AlertKind, NumericKey, Settings } from "../storage/settings";
import type { StatusSnapshot } from "../worker/protocol";

/** 알림 표 한 줄: 무엇을, 어떤 설정값으로 알리는지. */
export interface AlertRow {
  kind: AlertKind;
  name: string;
  sub: string;
  /** 줄 머리 글자(게임 그림 대신 쓰는 표시) */
  mark: string;
  params: { k: NumericKey; after: string }[];
}

export const SKILL_ROWS: AlertRow[] = [
  { kind: "janus", name: "솔 야누스", sub: "새벽 · 황혼", mark: "야", params: [{ k: "janusLeadSec", after: "초 전" }] },
  { kind: "fountain", name: "에르다 파운틴", sub: "설치형", mark: "파", params: [{ k: "fountainLeadSec", after: "초 전" }] },
];

export const BUFF_ROWS: AlertRow[] = [
  { kind: "coupon", name: "경험치 쿠폰", sub: "3배 · 4배", mark: "쿠", params: [{ k: "couponLeadSec", after: "초 전" }] },
  { kind: "potion", name: "재물 획득 비약", sub: "재획비 · 소형 재획비", mark: "비", params: [{ k: "potionLeadSec", after: "초 전" }] },
];

export const WATCH_ROWS: AlertRow[] = [
  {
    kind: "stop",
    name: "사냥 멈춤",
    sub: "경험치·데미지가 멈춤",
    mark: "멈",
    params: [
      { k: "stopThresholdSec", after: "초 멈추면" },
      { k: "stopRepeatSec", after: "초마다" },
    ],
  },
  { kind: "rune", name: "룬", sub: "미니맵에 룬 생성", mark: "룬", params: [{ k: "runeRepeatSec", after: "초마다" }] },
  { kind: "lie", name: "거짓말 탐지기", sub: "알림만, 풀지 않음", mark: "탐", params: [{ k: "lieRepeatSec", after: "초마다" }] },
];

/**
 * 인식기가 들어온 알림. SPEC §9: M1 스킬·버프, M2 사냥 멈춤, M3 룬, M4 거짓말 탐지기.
 * 해당 단계가 끝나면 여기를 true로 바꾼다.
 */
export const READY: Record<AlertKind, boolean> = {
  janus: false,
  fountain: false,
  coupon: false,
  potion: false,
  stop: false,
  rune: false,
  lie: false,
};

export type Tone = "ok" | "warn" | "bad" | "off" | "info" | "";

export function rowStatus(kind: AlertKind, s: Settings, sessionOn: boolean, _status: StatusSnapshot | null): { text: string; tone: Tone; title?: string } {
  if (!s.enabled[kind]) return { text: "꺼짐", tone: "off" };
  if (!READY[kind]) return { text: "준비 중", tone: "info", title: "다음 업데이트에서 인식합니다" };
  if (!sessionOn) return { text: "대기", tone: "" };
  return { text: "감시 중", tone: "ok" };
}
