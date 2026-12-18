import type { Clock } from "../../core/clock";

/**
 * 룬 상태 기계(FR-5.2, SPEC §7).
 * none --(2회 연속 감지)--> present(알림, 반복은 AlertManager의 repeatSec) --(3초 이상 연속 미검출)--> none
 * - 커서가 룬을 잠깐 덮어도(3초 미만) present를 유지한다.
 * - 화면 이상 경고 중에는 판정을 멈추고 알림을 끈다. 풀리면 처음부터 다시 센다.
 */
export type RuneState = "off" | "none" | "present" | "paused";

export const CONFIRM_HITS = 2;
export const GONE_AFTER_MS = 3000;

export type RuneEvent = { type: "appeared" } | { type: "gone"; afterSec: number } | { type: "paused" } | { type: "unpaused" };

export interface RuneSnapshot {
  state: RuneState;
  /** present가 된 뒤 지난 초 */
  sinceSec: number | null;
}

export interface RuneResult {
  snap: RuneSnapshot;
  alert: "raise" | "clear" | null;
  events: RuneEvent[];
}

export class RuneMachine {
  private state: RuneState = "off";
  private streak = 0;
  private presentAt = 0;
  private lastSeenAt = 0;

  constructor(private clock: Clock) {}

  start() {
    this.state = "none";
    this.streak = 0;
  }

  stop(): "clear" | null {
    const was = this.state === "present";
    this.state = "off";
    this.streak = 0;
    return was ? "clear" : null;
  }

  get current(): RuneState {
    return this.state;
  }

  update(input: { seen: boolean; blocked: boolean }): RuneResult {
    const t = this.clock.now();
    const events: RuneEvent[] = [];
    let alert: RuneResult["alert"] = null;
    if (this.state === "off") return { snap: this.snapshot(t), alert, events };
    if (input.blocked) {
      if (this.state !== "paused") {
        if (this.state === "present") alert = "clear";
        this.state = "paused";
        events.push({ type: "paused" });
      }
      this.streak = 0;
      return { snap: this.snapshot(t), alert, events };
    }
    if (this.state === "paused") {
      this.state = "none";
      events.push({ type: "unpaused" });
    }
    if (this.state === "none") {
      this.streak = input.seen ? this.streak + 1 : 0;
      if (this.streak >= CONFIRM_HITS) {
        this.state = "present";
        this.presentAt = t;
        this.lastSeenAt = t;
        alert = "raise";
        events.push({ type: "appeared" });
      }
    } else if (this.state === "present") {
      if (input.seen) this.lastSeenAt = t;
      else if (t - this.lastSeenAt >= GONE_AFTER_MS) {
        this.state = "none";
        this.streak = 0;
        alert = "clear";
        events.push({ type: "gone", afterSec: Math.round((t - this.presentAt) / 100) / 10 });
      }
    }
    return { snap: this.snapshot(t), alert, events };
  }

  snapshot(t = this.clock.now()): RuneSnapshot {
    return { state: this.state, sinceSec: this.state === "present" ? Math.round((t - this.presentAt) / 100) / 10 : null };
  }
}
