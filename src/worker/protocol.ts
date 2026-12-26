import type { ActiveAlert, SpeechCommand } from "../alerts/AlertManager";
import type { Rect } from "../core/image";
import type { Layout } from "../capture/layout/calibrate";
import type { Rois } from "../capture/layout/roi";
import type { HealthIssue } from "../detectors/health/HealthMonitor";
import type { BuffClass, MatchClass } from "../detectors/buffbar/matcher";
import type { Settings } from "../storage/settings";
import type { DamageModel } from "../detectors/huntingStop/damage";
import type { CalibrationResult } from "../detectors/huntingStop/calibrate";
import type { HuntState } from "../detectors/huntingStop/stopMachine";
import type { RuneState } from "../detectors/rune/runeMachine";
import type { LieState } from "../detectors/lieDetector/lieMachine";
import type { LieType } from "../detectors/lieDetector/detect";
import type { ManualMinimap, MinimapSource } from "../detectors/minimap/tracker";
import type { DetectorStats } from "./DetectorScheduler";

/** 메인 → Worker */
export type ToWorker =
  | { t: "source"; readable: ReadableStream<VideoFrame> }
  /** MediaStreamTrackProcessor가 없을 때의 대체 경로 */
  | { t: "bitmap"; bmp: ImageBitmap }
  | { t: "sourceEnded" }
  | { t: "session"; on: boolean; settings: Settings }
  | { t: "settings"; settings: Settings }
  | { t: "ack" }
  | { t: "mute" }
  | { t: "unmute" }
  | { t: "speechEnded"; id: number }
  | { t: "visibility"; hidden: boolean }
  | { t: "recalibrate" }
  | { t: "debug"; on: boolean }
  | { t: "grabFrame"; reason: string; reqId: number }
  | { t: "getDiag"; reqId: number }
  | { t: "testAlert" }
  /** 버프 아이콘 견본(기본 + 사용자). 칸 안쪽 30×30 RGBA */
  | { t: "templates"; list: TemplateMsg[] }
  /** 등록 화면: 지금 버프창의 칸을 모두 돌려 달라 */
  | { t: "listCells"; reqId: number }
  /** 데미지 스킨 보정값(null = 기본값) */
  | { t: "damageModel"; model: DamageModel | null }
  /** 데미지 스킨 보정 시작/취소. durationMs는 테스트용 */
  | { t: "calibrate"; on: boolean; durationMs?: number }
  /** 미니맵 직접 지정 영역(게임 영역 왼쪽 위 기준, null = 자동만) */
  | { t: "minimapManual"; m: ManualMinimap | null }
  /** 미니맵 직접 지정 화면: 게임 왼쪽 위(미니맵 탐색 범위) 그림을 달라 */
  | { t: "minimapShot"; reqId: number };

/** 룬 판정 상태(FR-5) */
export interface RuneStatus {
  state: RuneState;
  /** 룬이 보인 뒤 지난 초(present) */
  sinceSec: number | null;
  /** 미니맵 영역을 어디서 얻었는지(auto 자동, manual 직접 지정, none 없음) */
  minimap: MinimapSource;
  /** 자동 탐지가 10초 넘게 실패 */
  lost: boolean;
  /** 직접 지정 영역이 저장돼 있는지 */
  hasManual: boolean;
}

export interface RuneLogEntry {
  wall: number;
  atMs: number;
  /** minimap: 미니맵 찾음·바뀜·잃음, seen: 룬 판정(처음 보임·근소 탈락), event: 상태 바뀜, alert: 알림, session */
  type: "minimap" | "seen" | "near" | "event" | "alert" | "session";
  state?: RuneState;
  text?: string;
  rect?: Rect;
  /** 룬 중심과 보인 비율 등 */
  hit?: { cx: number; cy: number; visible: number; outside: number; ringDark: number; reason?: string };
}

/** 디버그 오버레이용 미니맵·룬(프레임 좌표) */
export interface DebugRune {
  minimap: Rect | null;
  source: MinimapSource;
  hits: { cx: number; cy: number; ok: boolean }[];
}

/** 거짓말 탐지기 판정 상태(FR-7) */
export interface LieStatus {
  state: LieState;
  /** 떠 있는 뒤 지난 초(present) */
  sinceSec: number | null;
  type: LieType | null;
  /** 지금 이어지고 있는 연속 검출 수(3이면 알림) */
  streak: number;
}

export interface LieLogEntry {
  wall: number;
  atMs: number;
  /** seen: 단서 2개 이상 후보, near: 단서 1개(근소 탈락), event: 상태 바뀜, alert, session */
  type: "seen" | "near" | "event" | "alert" | "session";
  state?: LieState;
  text?: string;
  lieType?: LieType;
  clues?: string[];
  box?: Rect;
  reason?: string;
  /** 카운트다운 숫자 상자 */
  digits?: Rect;
}

/** 디버그 오버레이용 탐지기 후보(프레임 좌표) */
export interface DebugLie {
  area: Rect;
  hits: { box: Rect; ok: boolean; type: LieType }[];
}

/** 사냥 멈춤 판정 상태(FR-6) */
export interface HuntStatus {
  state: HuntState;
  /** 판정을 하고 있는지(게임 영역을 찾고 화면이 정상) */
  active: boolean;
  /** 마지막 활동 뒤 무활동 초(armed·stopped) */
  idleSec: number;
  sinceActivitySec: number | null;
  lastActivity: "damage" | "exp" | null;
  /** 최근 판정의 새 데미지 획 픽셀 수와 기준값 */
  damage: number;
  threshold: number;
  longestGapSec: number;
  calibrated: boolean;
}

export interface CalibStatus {
  running: boolean;
  progress: number;
  result: (CalibrationResult & { at: number }) | null;
}

export interface HuntLogEntry {
  wall: number;
  atMs: number;
  /** sec: 1초 요약, event: 상태 바뀜, alert: 멈춤 알림, calib: 보정, session: 세션 시작·정지 */
  type: "sec" | "event" | "alert" | "calib" | "session";
  state?: HuntState;
  /** sec: 그 1초 동안 데미지 점수 최대값 */
  dmg?: number;
  /** sec: 그 1초 동안 EXP가 바뀌었는지 */
  exp?: boolean;
  /** sec: 그 1초 동안 EXP 영역에서 밝음↔어두움이 뒤집힌 칸 수 최대값(6 이상이면 "변화") */
  expN?: number;
  idle?: number;
  text?: string;
}

/** 디버그 오버레이용 사냥 판정 영역(프레임 좌표) */
export interface DebugHunt {
  area: Rect;
  excludes: Rect[];
  exp: Rect;
  /** 새로 생긴 데미지 획 픽셀 일부 [x0,y0,x1,y1,...] */
  points: number[];
}

export interface TemplateMsg {
  cls: BuffClass;
  rgba: Uint8ClampedArray;
  user: boolean;
}

/** 상태창·알림 표에 보일 버프 하나 */
export interface BuffStatus {
  cls: BuffClass;
  remainingSec: number;
  precision: "second" | "minute";
  visible: boolean;
}

/** 등록 화면용 칸 하나: 원본 크기 RGBA와 추천 분류 */
export interface CellSample {
  rgba: Uint8ClampedArray;
  cls: MatchClass;
  best: BuffClass | null;
  score: number;
}

/** 디버그 오버레이용 칸(프레임 좌표) */
export interface DebugCell {
  x: number;
  y: number;
  w: number;
  h: number;
  cls: MatchClass;
  text: string | null;
}

export interface TickStatsJSON {
  count: number;
  avgMs: number;
  maxMs: number;
  over1s: number;
}

export type SessionState = "idle" | "waiting" | "running";

export interface StatusSnapshot {
  session: SessionState;
  source: "none" | "live" | "ended";
  frameSize: { w: number; h: number } | null;
  fps: number;
  layout: "none" | "ok" | "lost";
  game: Rect | null;
  health: HealthIssue[];
  slow: boolean;
  latencyMs: number;
  alerts: ActiveAlert[];
  mutedForMs: number;
  tick: TickStatsJSON;
  tickHidden: TickStatsJSON;
  hidden: boolean;
  hiddenForMs: number;
  /** 추적 중인 버프·스킬(남은 시간 짧은 순) */
  buffs: BuffStatus[];
  /** 견본이 없어 인식할 수 없는 분류 */
  templatesMissing: BuffClass[];
  /** 버프창 판정을 한 번이라도 했는지(게임 영역을 찾았는지) */
  buffbarActive: boolean;
  /** 사냥 멈춤 판정(세션 중이고 켜져 있을 때) */
  hunting: HuntStatus | null;
  calib: CalibStatus;
  /** 룬 판정(세션 중이고 켜져 있을 때) */
  rune: RuneStatus | null;
  /** 거짓말 탐지기 판정(세션 중이고 켜져 있을 때) */
  lie: LieStatus | null;
}

export interface DiagReport {
  generatedAt: string;
  uptimeMs: number;
  frameSizes: { atMs: number; w: number; h: number }[];
  layouts: { atMs: number; game: Rect; content: Rect; anchors: Layout["anchors"] }[];
  tick: TickStatsJSON;
  tickHidden: TickStatsJSON;
  hiddenTotalMs: number;
  frameInterval: TickStatsJSON;
  frameIntervalHidden: TickStatsJSON;
  detectors: Record<string, DetectorStats>;
  latencyMaxMs: number;
  healthLog: { atMs: number; issues: HealthIssue[]; note?: string }[];
  /** 버프 추적·알림 기록(시각: wall = Date.now()). 점수 매기기용 */
  buffLog: BuffLogEntry[];
  /** 알림을 올린 순간의 버프창 그림(최근 몇 장) */
  alertShots: { wall: number; text: string; png: Blob }[];
  /** 사냥 멈춤 판정 기록(1초 요약·상태 바뀜·알림). 30분 오탐 확인용 */
  huntLog: HuntLogEntry[];
  damageModel: DamageModel;
  /** 미니맵·룬 판정 기록 */
  runeLog: RuneLogEntry[];
  minimapManual: ManualMinimap | null;
  /** 거짓말 탐지기 판정 기록(후보·근소 탈락·알림) */
  lieLog: LieLogEntry[];
}

export interface BuffLogEntry {
  wall: number;
  atMs: number;
  type: "seen" | "confirmed" | "reject" | "correct" | "renew" | "end" | "alert" | "session" | "templates" | "settings";
  cls?: BuffClass;
  text?: string;
  predicted?: number;
  /** alert: 그 순간 추적 중이던 버프들의 남은 초 */
  tracks?: string;
}

/** Worker → 메인 */
export type FromWorker =
  | { t: "speech"; cmd: SpeechCommand }
  | { t: "status"; s: StatusSnapshot }
  | { t: "debugFrame"; bmp: ImageBitmap; frameW: number; frameH: number; layout: Layout | null; rois: Rois | null; cells: DebugCell[]; hunt: DebugHunt | null; rune: DebugRune | null; lie: DebugLie | null }
  | { t: "cells"; reqId: number; cells: CellSample[] }
  | { t: "frame"; reqId: number; reason: string; blob: Blob | null; w: number; h: number }
  | { t: "diag"; reqId: number; diag: DiagReport }
  /** 데미지 스킨 보정 끝(성공이면 model을 저장해 둔다) */
  | { t: "calibrated"; result: CalibrationResult }
  | { t: "log"; msg: string }
  /** 미니맵 직접 지정 화면용 그림. dx·dy는 그림 왼쪽 위가 게임 영역 왼쪽 위에서 떨어진 거리 */
  | { t: "minimapShot"; reqId: number; rgba: Uint8ClampedArray | null; w: number; h: number; dx: number; dy: number };
