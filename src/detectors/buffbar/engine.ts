import type { AlertSpec } from "../../alerts/AlertManager";
import type { Clock } from "../../core/clock";
import type { Img, Rect } from "../../core/image";
import type { Settings } from "../../storage/settings";
import { BuffAlerter, KIND_OF } from "./buffAlerts";
import { BUFF_CLASSES, classify, prepare, type BuffClass, type MatchClass, type PreparedTemplate, type Template } from "./matcher";
import { readCell, type Reading } from "./number";
import { cellInner, findCells } from "./parser";
import { BuffTracker, type TrackEvent, type TrackState } from "./tracker";

/** 칸 하나의 판정 결과(디버그 오버레이·등록 화면용). 좌표는 넣은 이미지 기준. */
export interface CellResult {
  x: number;
  y: number;
  w: number;
  h: number;
  cls: MatchClass;
  /** 가장 비슷한 분류(UNKNOWN이어도) */
  best: BuffClass | null;
  score: number;
  reading: Reading | null;
}

export interface EngineResult {
  cells: CellResult[];
  tracks: TrackState[];
  alerts: AlertSpec[];
  /** 이번 판정에서 생긴 추적 사건(진단 기록용) */
  events: TrackEvent[];
}

/**
 * 같은 분류에 사용자 견본이 하나라도 있으면 그 분류의 기본 견본은 쓰지 않는다(사용자 견본 우선).
 */
export function mergeTemplates(list: readonly Template[]): Template[] {
  const userCls = new Set(list.filter((t) => t.user).map((t) => t.cls));
  return list.filter((t) => t.user || !userCls.has(t.cls));
}

/**
 * 버프창 한 번 판정: 칸 찾기 → 분류 → 숫자 읽기 → 추적 → 알림 판정.
 * Worker가 2Hz로 버프창 ROI만 잘라 넣는다. 순수 로직(시계 주입)이라 Node 테스트에서 그대로 돌린다.
 */
export class BuffBarEngine {
  private templates: PreparedTemplate[] = [];
  readonly tracker: BuffTracker;
  private alerter = new BuffAlerter();

  constructor(clock: Clock) {
    this.tracker = new BuffTracker(clock);
  }

  setTemplates(list: readonly Template[]) {
    this.templates = mergeTemplates(list).map(prepare);
  }

  /** 견본이 하나도 없는 분류 */
  missing(): BuffClass[] {
    const have = new Set(this.templates.map((t) => t.cls));
    return BUFF_CLASSES.filter((c) => !have.has(c));
  }

  /** 칸 찾기·분류·읽기만(추적 없음). 등록 화면의 "지금 화면에서 고르기"에도 쓴다. */
  scan(img: Img, roi: Rect): (CellResult & { inner: Img })[] {
    return findCells(img, roi).map((c) => {
      const inner = cellInner(img, c);
      const m = classify(inner, this.templates);
      return { x: c.x, y: c.y, w: c.w, h: c.h, cls: m.cls, best: m.best, score: m.score, reading: m.cls === "UNKNOWN" ? null : readCell(inner), inner };
    });
  }

  /**
   * @param alertsOn 세션이 꺼져 있으면 추적만 하고 알림은 내지 않는다.
   */
  process(img: Img, roi: Rect, settings: Settings, alertsOn: boolean): EngineResult {
    const cells = this.scan(img, roi).map(({ inner: _inner, ...c }) => c);
    const obs = cells
      .filter((c): c is CellResult & { cls: BuffClass } => c.cls !== "UNKNOWN" && settings.enabled[KIND_OF[c.cls as BuffClass]])
      .map((c) => ({ cls: c.cls, reading: c.reading }));
    const tracks = this.tracker.update(obs);
    const alerts = alertsOn ? this.alerter.evaluate(tracks, settings) : [];
    return { cells, tracks, alerts, events: this.tracker.drainEvents() };
  }

  reset() {
    this.tracker.reset();
    this.alerter.reset();
  }
}
