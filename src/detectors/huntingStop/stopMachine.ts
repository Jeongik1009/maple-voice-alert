import type { Clock } from "../../core/clock";

/**
 * 사냥 멈춤 상태 기계(FR-6.4, SPEC §7).
 * waiting --(첫 활동 또는 시작 후 60초)--> armed --(무활동 ≥ 판정 시간)--> stopped --(활동)--> armed
 * - 화면 이상 경고(공유 끊김·화면 멈춤·게임 영역 못 찾음) 중에는 판정을 멈추고, 풀리면 무활동 시간을 처음부터 센다.
 *   같은 화면이 계속 들어와 "사냥 멈춤"까지 겹쳐 울리는 것을 막는다.
 * - 맵을 옮기면(미니맵이 바뀌면) waiting으로 돌아가 새 맵의 첫 활동부터 다시 판정한다(마을에 가면 60초 뒤부터).
 * - 거짓말 탐지기 알림 중에는 멈춤 알림을 내지 않는다(M4에서 연결).
 */
export type HuntState = "off" | "waiting" | "armed" | "stopped" | "paused";

export interface HuntInput {
  /** 이번 판정에서 데미지 스킨이 보였는지 */
  damage: boolean;
  /** 이번 판정에서 EXP 글자가 바뀌었는지 */
  exp: boolean;
  /** 화면 이상 경고 중 */
  blocked: boolean;
  /** 거짓말 탐지기 알림 중 */
  suppressed?: boolean;
}

export interface HuntSnapshot {
  state: HuntState;
  /** 마지막 활동 뒤 지난 초(armed·stopped에서만) */
  idleSec: number;
  lastActivity: "damage" | "exp" | null;
  /** 마지막 활동 뒤 지난 초(활동이 없었으면 null) */
  sinceActivitySec: number | null;
  /** 정상 사냥 중(멈춤 판정 전) 가장 긴 무활동 공백 */
  longestGapSec: number;
}

export type HuntEvent =
  | { type: "armed"; reason: "activity" | "timeout" }
  | { type: "stopped"; idleSec: number }
  | { type: "resumed"; after: number; by: "damage" | "exp" }
  | { type: "paused" }
  | { type: "unpaused" }
  | { type: "gap"; ms: number };

export interface HuntResult {
  snap: HuntSnapshot;
  /** raise: 멈춤 알림을 켠다, clear: 끈다 */
  alert: "raise" | "clear" | null;
  events: HuntEvent[];
}

/** 세션 시작 후 활동이 없어도 판정을 시작하는 시간 */
export const FIRST_ACTIVITY_WAIT_MS = 60_000;
/**
 * 판정 사이가 이만큼 넘게 비면(프레임이 안 옴 = 화면 멈춤·공유 문제) 무활동 시간을 처음부터 센다.
 * 프레임이 다시 오자마자 "그동안 활동 없음"으로 보고 바로 울리는 것을 막는다.
 */
export const MAX_UPDATE_GAP_MS = 2000;

/** 맵을 옮긴 직후 이만큼은 활동으로 치지 않는다(화면이 바뀌며 EXP 글자·그림이 새로 뜨는 것을 첫 활동으로 본 진단, 2026-12-29). */
export const MAP_SETTLE_MS = 3000;

export class HuntingStopMachine {
  private state: HuntState = "off";
  private startedAt = 0;
  /** 무활동 시간을 세는 기준 시각 */
  private idleFrom = 0;
  private lastActivityAt: number | null = null;
  private lastKind: "damage" | "exp" | null = null;
  private longestGapMs = 0;
  private alerting = false;
  /** paused 전에 있던 상태 */
  private beforePause: HuntState = "waiting";
  private lastUpdateAt: number | null = null;
  private settleUntil = 0;

  constructor(private clock: Clock) {}

  start() {
    const t = this.clock.now();
    this.state = "waiting";
    this.startedAt = t;
    this.idleFrom = t;
    this.lastActivityAt = null;
    this.lastKind = null;
    this.longestGapMs = 0;
    this.alerting = false;
    this.lastUpdateAt = null;
    this.settleUntil = 0;
  }

  /** 세션 정지·알림 끔. 켜져 있던 알림을 끄라고 돌려준다. */
  stop(): "clear" | null {
    const was = this.alerting;
    this.state = "off";
    this.alerting = false;
    return was ? "clear" : null;
  }

  /** 맵을 옮겼다: 새 맵의 첫 활동(또는 60초)까지 판정을 미룬다. 켜져 있던 알림을 끄라고 돌려준다. */
  mapChanged(): "clear" | null {
    if (this.state === "off") return null;
    const t = this.clock.now();
    const was = this.alerting;
    this.settleUntil = t + MAP_SETTLE_MS;
    if (this.state === "paused") this.beforePause = "waiting";
    else this.state = "waiting";
    this.startedAt = t;
    this.idleFrom = t;
    this.alerting = false;
    return was ? "clear" : null;
  }

  get current(): HuntState {
    return this.state;
  }

  update(input: HuntInput, thresholdSec: number): HuntResult {
    const t = this.clock.now();
    const events: HuntEvent[] = [];
    let alert: HuntResult["alert"] = null;
    if (this.state === "off") return { snap: this.snapshot(t), alert, events };
    const gap = this.lastUpdateAt === null ? 0 : t - this.lastUpdateAt;
    this.lastUpdateAt = t;
    if (gap > MAX_UPDATE_GAP_MS && this.state !== "paused") {
      this.idleFrom = t;
      events.push({ type: "gap", ms: Math.round(gap) });
    }

    if (input.blocked) {
      if (this.state !== "paused") {
        this.beforePause = this.state === "stopped" ? "armed" : this.state;
        this.state = "paused";
        events.push({ type: "paused" });
      }
      if (this.alerting) {
        this.alerting = false;
        alert = "clear";
      }
      this.idleFrom = t;
      return { snap: this.snapshot(t), alert, events };
    }
    if (this.state === "paused") {
      this.state = this.beforePause;
      this.idleFrom = t;
      events.push({ type: "unpaused" });
    }

    const active = (input.damage || input.exp) && t >= this.settleUntil;
    if (active) {
      const kind = input.damage ? "damage" : "exp";
      const gap = t - this.idleFrom;
      if (this.state === "armed" && gap > this.longestGapMs) this.longestGapMs = gap;
      if (this.state === "waiting") {
        this.state = "armed";
        events.push({ type: "armed", reason: "activity" });
      } else if (this.state === "stopped") {
        this.state = "armed";
        events.push({ type: "resumed", after: Math.round(gap / 100) / 10, by: kind });
      }
      if (this.alerting) {
        this.alerting = false;
        alert = "clear";
      }
      this.idleFrom = t;
      this.lastActivityAt = t;
      this.lastKind = kind;
      return { snap: this.snapshot(t), alert, events };
    }

    if (this.state === "waiting" && t - this.startedAt >= FIRST_ACTIVITY_WAIT_MS) {
      this.state = "armed";
      this.idleFrom = t;
      events.push({ type: "armed", reason: "timeout" });
    }
    if (this.state === "armed" && t - this.idleFrom >= thresholdSec * 1000) {
      this.state = "stopped";
      events.push({ type: "stopped", idleSec: Math.round((t - this.idleFrom) / 100) / 10 });
    }
    // 알림 켜기·끄기는 거짓말 탐지기 억제에 따라 정한다.
    const want = this.state === "stopped" && !input.suppressed;
    if (want !== this.alerting) {
      this.alerting = want;
      alert = want ? "raise" : "clear";
    }
    return { snap: this.snapshot(t), alert, events };
  }

  snapshot(t = this.clock.now()): HuntSnapshot {
    const counting = this.state === "armed" || this.state === "stopped";
    return {
      state: this.state,
      idleSec: counting ? Math.max(0, (t - this.idleFrom) / 1000) : 0,
      lastActivity: this.lastKind,
      sinceActivitySec: this.lastActivityAt === null ? null : (t - this.lastActivityAt) / 1000,
      longestGapSec: this.longestGapMs / 1000,
    };
  }
}
