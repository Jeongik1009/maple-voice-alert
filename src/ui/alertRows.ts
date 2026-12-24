import type { AlertKind, NumericKey, Settings } from "../storage/settings";
import type { BuffStatus, HuntStatus, LieStatus, RuneStatus, StatusSnapshot } from "../worker/protocol";
import { KIND_OF, isSkill, leadSec } from "../detectors/buffbar/buffAlerts";
import { BUFF_CLASSES, CLASS_NAME, type BuffClass } from "../detectors/buffbar/matcher";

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
  janus: true,
  fountain: true,
  coupon: true,
  potion: true,
  stop: true,
  rune: true,
  lie: true,
};

export type Tone = "ok" | "warn" | "bad" | "off" | "info" | "";

/** 그 알림 종류에 속하는 버프 분류(예: coupon → 3배·4배) */
export const classesOf = (kind: AlertKind): BuffClass[] => BUFF_CLASSES.filter((c) => KIND_OF[c] === kind);
export const isBuffKind = (kind: AlertKind) => classesOf(kind).length > 0;

/** 남은 시간 표시: 1:21 / 43초 / 65분 */
export function fmtRemain(b: Pick<BuffStatus, "remainingSec" | "precision">) {
  if (b.precision === "minute") return `${Math.round(b.remainingSec / 60)}분`;
  const s = Math.max(0, Math.ceil(b.remainingSec - 0.05));
  return s >= 60 ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}` : `${s}초`;
}

export function buffsOf(kind: AlertKind, status: StatusSnapshot | null): BuffStatus[] {
  return (status?.buffs ?? []).filter((b) => KIND_OF[b.cls] === kind);
}

/** 알림 표 "남은 시간" 칸. 같은 줄에 둘이면(3배·4배 쿠폰) 이름을 붙인다. */
export function remainText(kind: AlertKind, status: StatusSnapshot | null): string {
  const bs = buffsOf(kind, status);
  if (bs.length === 0) return "--";
  if (bs.length === 1) return fmtRemain(bs[0]);
  return bs.map((b) => `${SHORT[b.cls]} ${fmtRemain(b)}`).join(" · ");
}

/** 재설치형 스킬(야누스·파운틴): 끝나는 시각 대신 "다시 설치할 시점까지"를 보여 준다. */
export const RECAST_LEAD: Partial<Record<AlertKind, NumericKey>> = { janus: "janusLeadSec", fountain: "fountainLeadSec" };
export const isRecastKind = (kind: AlertKind) => kind in RECAST_LEAD;

/** 다시 설치할 시점까지 남은 초 = 남은 지속시간 − 알림 기준(초 전). 0 이하면 지금 설치할 때. */
export function recastSec(b: Pick<BuffStatus, "cls" | "remainingSec">, settings: Pick<Settings, NumericKey>): number | null {
  const k = RECAST_LEAD[KIND_OF[b.cls]];
  return k ? b.remainingSec - settings[k] : null;
}

/** 재설치까지 표시: 1:11 / 38초 / 지금 */
export function fmtRecast(b: Pick<BuffStatus, "cls" | "remainingSec" | "precision">, settings: Pick<Settings, NumericKey>): string {
  const t = recastSec(b, settings);
  if (t === null) return fmtRemain(b);
  if (t <= 0.05) return "지금";
  return fmtRemain({ remainingSec: t, precision: b.precision });
}

/** 알림 표 "남은 시간" 칸, 재설치형 스킬은 재설치까지. */
export function timerText(kind: AlertKind, status: StatusSnapshot | null, settings: Pick<Settings, NumericKey>): string {
  if (!isRecastKind(kind)) return remainText(kind, status);
  const bs = buffsOf(kind, status);
  if (bs.length === 0) return "--";
  return bs.map((b) => fmtRecast(b, settings)).join(" · ");
}

/**
 * 지금 "곧 종료" 알림 구간에 있는 버프(쿠폰·비약), 먼저 끝나는 순. 음성 알림(BuffAlerter)과 같은 기준이다:
 * 알림 기준(초 전)에 든 버프가 있으면, 그 버프와 묶어 말하는 것(clusterWindowSec 안에 끝나는 것)까지. 없으면 빈 배열.
 */
export function endingBuffs(status: StatusSnapshot | null, settings: Settings): BuffStatus[] {
  const buffs = (status?.buffs ?? [])
    .filter((b) => !isSkill(b.cls) && b.precision === "second" && b.remainingSec > 0)
    .sort((a, b) => a.remainingSec - b.remainingSec);
  const first = buffs.find((b) => b.remainingSec <= leadSec(b.cls, settings));
  return first ? buffs.filter((b) => b.remainingSec - first.remainingSec <= settings.clusterWindowSec) : [];
}

const SHORT: Record<BuffClass, string> = {
  SOL_JANUS: "야누스",
  ERDA_FOUNTAIN: "파운틴",
  EXP_COUPON_3X: "3배",
  EXP_COUPON_4X: "4배",
  WEALTH_POTION: "재획비",
  SMALL_WEALTH_POTION: "소형",
};

/**
 * 사냥 멈춤 판정 상태 글(알림 표·상태창 공통).
 * 무활동이 판정 시간의 2/3을 넘으면 미리 노란색으로 보여 준다.
 */
export function huntText(h: HuntStatus | null, thresholdSec: number): { text: string; tone: Tone; title?: string } {
  if (!h) return { text: "감시 중", tone: "ok" };
  const last =
    h.lastActivity && h.sinceActivitySec !== null
      ? `마지막 활동: ${h.lastActivity === "damage" ? "데미지" : "EXP"} ${Math.round(h.sinceActivitySec)}초 전`
      : undefined;
  switch (h.state) {
    case "off":
      return { text: "꺼짐", tone: "off" };
    case "waiting":
      return { text: "첫 활동 기다림", tone: "info", title: "사냥을 시작하면(또는 60초 뒤) 판정을 시작합니다" };
    case "paused":
      return { text: "잠시 멈춤", tone: "warn", title: "게임 화면 문제가 풀리면 다시 셉니다" };
    case "stopped":
      return { text: `멈춤 ${Math.floor(h.idleSec)}초`, tone: "bad", title: last };
    case "armed":
      if (h.idleSec >= (thresholdSec * 2) / 3) return { text: `무활동 ${Math.floor(h.idleSec)}초`, tone: "warn", title: last };
      return { text: "활동 중", tone: "ok", title: last };
  }
}

/** 룬 판정 상태 글(알림 표·상태창 공통) */
export function runeText(r: RuneStatus | null): { text: string; tone: Tone; title?: string } {
  if (!r) return { text: "감시 중", tone: "ok" };
  if (r.state === "off") return { text: "꺼짐", tone: "off" };
  if (r.state === "paused") return { text: "잠시 멈춤", tone: "warn", title: "게임 화면 문제가 풀리면 다시 봅니다" };
  if (r.state === "present") return { text: `룬 있음 ${Math.floor(r.sinceSec ?? 0)}초`, tone: "bad" };
  if (r.minimap === "none")
    return {
      text: "미니맵 못 찾음",
      tone: "warn",
      title: r.hasManual ? "미니맵을 찾는 중입니다" : "미니맵을 열거나, 룬 줄 아래 '미니맵 직접 지정'으로 영역을 정해 주세요",
    };
  if (r.minimap === "manual") return { text: "없음 · 직접 지정", tone: "ok", title: "자동으로 미니맵을 못 찾아 직접 지정한 영역을 보고 있습니다" };
  return { text: "없음", tone: "ok" };
}

const LIE_SHORT: Record<string, string> = {
  COUNTDOWN_TEXT: "클릭형",
  TEXT_CAPTCHA: "한글 입력형",
  BLUE_CAPTCHA: "한글 입력형(파란 판)",
  SENTENCE: "문장 고르기",
  MUSHROOM: "비올레타 찾기",
  LD_WINDOW: "LIE DETECTOR 창",
};

/** 거짓말 탐지기 판정 상태 글(알림 표·상태창 공통) */
export function lieText(l: LieStatus | null): { text: string; tone: Tone; title?: string } {
  if (!l) return { text: "감시 중", tone: "ok" };
  if (l.state === "off") return { text: "꺼짐", tone: "off" };
  if (l.state === "paused") return { text: "잠시 멈춤", tone: "warn", title: "게임 화면 문제가 풀리면 다시 봅니다" };
  if (l.state === "present") return { text: `떴음 ${Math.floor(l.sinceSec ?? 0)}초`, tone: "bad", title: l.type ? LIE_SHORT[l.type] : undefined };
  if (l.streak > 0) return { text: `확인 중 ${l.streak}/3`, tone: "warn", title: "3번 연속 보이면 알립니다" };
  return { text: "없음", tone: "ok" };
}

export function rowStatus(kind: AlertKind, s: Settings, sessionOn: boolean, status: StatusSnapshot | null): { text: string; tone: Tone; title?: string } {
  if (!s.enabled[kind]) return { text: "꺼짐", tone: "off" };
  if (!READY[kind]) return { text: "준비 중", tone: "info", title: "다음 업데이트에서 인식합니다" };
  if (isBuffKind(kind) && status) {
    const cls = classesOf(kind);
    const missing = cls.filter((c) => status.templatesMissing.includes(c));
    const hint = missing.length ? `${missing.map((c) => CLASS_NAME[c]).join(", ")}: 아이콘 등록이 필요합니다` : undefined;
    if (missing.length === cls.length) return { text: "견본 없음", tone: "warn", title: hint };
    if (buffsOf(kind, status).length > 0) return { text: "추적 중", tone: "ok", title: hint };
    if (!sessionOn) return { text: "대기", tone: "", title: hint };
    return { text: status.buffbarActive ? "버프 없음" : "감시 중", tone: status.buffbarActive ? "" : "ok", title: hint };
  }
  if (!sessionOn) return { text: "대기", tone: "" };
  if (kind === "stop") return huntText(status?.hunting ?? null, s.stopThresholdSec);
  if (kind === "rune") return runeText(status?.rune ?? null);
  if (kind === "lie") return lieText(status?.lie ?? null);
  return { text: "감시 중", tone: "ok" };
}
