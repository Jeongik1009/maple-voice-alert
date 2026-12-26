import type { Clock } from "../../core/clock";
import type { Rect } from "../../core/image";
import type { LieCandidate, LieType } from "./detect";

/**
 * 거짓말 탐지기 상태 기계(FR-7, SPEC §7). 정밀도 우선: 놓치는 편이 잘못 울리는 것보다 낫다.
 * none --(초당 1회 검사에서 3번, 같은 자리, 단서 2개 이상. 사이에 한 번 놓친 검사는 봐준다)--> present(알림 P0, 반복은 AlertManager repeatSec)
 *   (2026-12-20 실제 탐지기: 반투명 판 뒤 스킬 효과로 검사 몇 번에 한 번씩 놓쳐 "1·2번 → 끊김"을 되풀이하다 못 알림)
 *      --(3초 이상 연속 미검출)--> none
 * - 카운트다운형(2회·5회 클릭)만 보일 때는 연속 구간 안에서 카운트다운 숫자가 한 번 이상 바뀌어야 한다
 *   (가만히 있는 노란 글씨 장식을 거르는 시간 단서).
 * - 화면 이상 경고 중에는 판정을 멈추고 알림을 끈다. 풀리면 처음부터 다시 센다.
 */
export type LieState = "off" | "none" | "present" | "paused";

export const CONFIRM_HITS = 3;
/** 연속으로 치는 동안 봐주는 놓친 검사 수(이보다 많이 연달아 놓치면 처음부터) */
export const MISS_TOLERANCE = 1;
export const GONE_AFTER_MS = 3000;

export type LieEvent =
  | { type: "appeared"; lieType: LieType }
  | { type: "gone"; afterSec: number }
  | { type: "paused" }
  | { type: "unpaused" };

export interface LieSnapshot {
  state: LieState;
  sinceSec: number | null;
  type: LieType | null;
}

export interface LieResult {
  snap: LieSnapshot;
  alert: "raise" | "clear" | null;
  events: LieEvent[];
}

/** 카운트다운 숫자 모양 요약 두 개의 상관계수가 이 값 이상이면 "같은 숫자"(초가 안 바뀜) */
export const SAME_DIGITS = 0.9;
/** 칸별 밝기 평균 두 묶음의 상관계수(-1~1). 밝기를 몇 % 바꿔도 그대로다. */
export function similarity(a: number[], b: number[]): number {
  if (a.length !== b.length || !a.length) return 0;
  const n = a.length;
  const ma = a.reduce((p, q) => p + q, 0) / n;
  const mb = b.reduce((p, q) => p + q, 0) / n;
  let sab = 0;
  let saa = 0;
  let sbb = 0;
  for (let i = 0; i < n; i++) {
    sab += (a[i] - ma) * (b[i] - mb);
    saa += (a[i] - ma) ** 2;
    sbb += (b[i] - mb) ** 2;
  }
  return saa && sbb ? sab / Math.sqrt(saa * sbb) : 1;
}

/**
 * 같은 자리인가: 두 상자가 겹친 넓이 ÷ 합친 넓이. 탐지기 창은 떠 있는 동안 움직이지 않는다.
 * 조금만 겹쳐도 같은 자리로 보면, 옮겨 다니는 스킬 효과가 3번을 채운다(2026-12-26 오탐: 3번째가 다른 곳).
 * 글줄 하나를 놓치거나 초 숫자를 못 봐 상자 높이가 달라지는 정도(0.6~0.8)는 같은 자리다.
 */
export const SAME_SPOT = 0.5;
export function spotOverlap(a: Rect, b: Rect): number {
  const iw = Math.min(a.right, b.right) - Math.max(a.left, b.left);
  const ih = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
  if (iw <= 0 || ih <= 0) return 0;
  const area = (r: Rect) => (r.right - r.left) * (r.bottom - r.top);
  return (iw * ih) / (area(a) + area(b) - iw * ih);
}

export class LieMachine {
  private state: LieState = "off";
  private streak = 0;
  private misses = 0;
  private prev: Rect[] = [];
  /** 직전 검사의 카운트다운 숫자 요약들, 숫자가 바뀐 적이 있는지 */
  private prevThumbs: number[][] | null = null;
  private digitChanged = false;
  private nonCountdown = false;
  private presentAt = 0;
  private lastSeenAt = 0;
  private type: LieType | null = null;

  constructor(private clock: Clock) {}

  private reset() {
    this.streak = 0;
    this.misses = 0;
    this.prev = [];
    this.prevThumbs = null;
    this.digitChanged = false;
    this.nonCountdown = false;
  }

  start() {
    this.state = "none";
    this.type = null;
    this.reset();
  }

  stop(): "clear" | null {
    const was = this.state === "present";
    this.state = "off";
    this.type = null;
    this.reset();
    return was ? "clear" : null;
  }

  get current(): LieState {
    return this.state;
  }

  /** 지금까지 이어진 연속 검출 수(진단용) */
  get streakCount(): number {
    return this.streak;
  }

  update(input: { hits: LieCandidate[]; blocked: boolean }): LieResult {
    const t = this.clock.now();
    const events: LieEvent[] = [];
    let alert: LieResult["alert"] = null;
    const hits = input.hits.filter((h) => h.ok);
    if (this.state === "off") return { snap: this.snapshot(t), alert, events };
    if (input.blocked) {
      if (this.state !== "paused") {
        if (this.state === "present") alert = "clear";
        this.state = "paused";
        this.type = null;
        events.push({ type: "paused" });
      }
      this.reset();
      return { snap: this.snapshot(t), alert, events };
    }
    if (this.state === "paused") {
      this.state = "none";
      events.push({ type: "unpaused" });
    }
    if (this.state === "none") {
      if (!hits.length) {
        if (++this.misses > MISS_TOLERANCE) this.reset();
      } else {
        const boxes = hits.map((h) => h.box);
        const continues = this.streak > 0 && boxes.some((b) => this.prev.some((p) => spotOverlap(b, p) >= SAME_SPOT));
        if (!continues) this.reset();
        this.misses = 0;
        this.streak++;
        this.prev = boxes;
        // 카운트다운: 한 화면에 후보가 여럿일 수 있으므로, 직전 검사의 모든 숫자 모양과 닮지 않았을 때만 "숫자가 바뀜"
        const thumbs: number[][] = [];
        for (const h of hits) {
          if (h.type !== "COUNTDOWN_TEXT") this.nonCountdown = true;
          else if (h.digitThumb) thumbs.push(h.digitThumb);
        }
        const prev = this.prevThumbs;
        if (thumbs.length && prev?.length && thumbs.every((a) => prev.every((b) => similarity(a, b) < SAME_DIGITS))) this.digitChanged = true;
        if (thumbs.length) this.prevThumbs = thumbs;
        if (this.streak >= CONFIRM_HITS && (this.nonCountdown || this.digitChanged)) {
          this.state = "present";
          this.presentAt = t;
          this.lastSeenAt = t;
          this.type = (hits.find((h) => h.type !== "COUNTDOWN_TEXT") ?? hits[0]).type;
          alert = "raise";
          events.push({ type: "appeared", lieType: this.type });
        }
      }
    } else if (this.state === "present") {
      if (hits.length) this.lastSeenAt = t;
      else if (t - this.lastSeenAt >= GONE_AFTER_MS) {
        this.state = "none";
        this.type = null;
        this.reset();
        alert = "clear";
        events.push({ type: "gone", afterSec: Math.round((t - this.presentAt) / 100) / 10 });
      }
    }
    return { snap: this.snapshot(t), alert, events };
  }

  snapshot(t = this.clock.now()): LieSnapshot {
    return {
      state: this.state,
      sinceSec: this.state === "present" ? Math.round((t - this.presentAt) / 100) / 10 : null,
      type: this.state === "present" ? this.type : null,
    };
  }
}
