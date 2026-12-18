import type { Clock } from "../../core/clock";
import type { BuffClass } from "./matcher";
import type { Reading } from "./number";

/**
 * 버프 남은 시간 추적(FR-2.4). 분류마다 하나씩 추적한다.
 * - 초 단위: 마지막으로 받아들인 값에서 지난 시간을 빼서 예측한다. 판독이 예측과 ±TOL초 안이면 그대로 받는다.
 *   벗어난 판독은 오독일 수 있으므로 같은 흐름(시간에 맞게 줄어드는 값)으로 CONFIRM번 연달아 읽혀야 받는다.
 * - 값이 RENEW초 넘게 늘어나면(그리고 직전 판독보다 커졌으면) **갱신**으로 보고 생애 번호(generation)를 올린다.
 *   알림은 생애마다 1회다. 화면이 멈춰 같은 숫자만 계속 보일 때는 직전 판독보다 커지지 않으므로 갱신으로 보지 않는다.
 * - 분 단위(10분 이상): 예측하지 않고 판독값(분×60)을 그대로 둔다. 알림 판정은 초 단위 구간에서만 한다(FR-4).
 * - 아이콘이 보이는데 숫자가 가려진 프레임은 "보임"으로만 친다(예측으로 이어 간다).
 * - 아이콘이 GONE_MS 넘게 안 보이면 추적을 끝낸다. 처음 본 값은 CONFIRM번 맞아야 "확정"이 되고, 알림은 확정된 추적만 한다.
 */
export const TOL = 2;
export const RENEW = 5;
export const CONFIRM = 2;
export const GONE_MS = 5000;

export interface Observation {
  cls: BuffClass;
  /** 숫자를 못 읽었으면 null */
  reading: Reading | null;
}

export interface TrackState {
  cls: BuffClass;
  /** 초. 초 단위는 예측값, 분 단위는 판독값(분×60) */
  remainingSec: number;
  precision: "second" | "minute";
  /** 생애 번호: 새로 생기거나 갱신될 때마다 바뀐다 */
  generation: number;
  confirmed: boolean;
  /** 이번 판정에서 아이콘이 보였는지 */
  visible: boolean;
  /** 마지막으로 받아들인 판독 문구(디버그·표시용) */
  text: string;
}

/** 진단 기록용 사건(진단 리포트의 buffLog) */
export interface TrackEvent {
  type: "seen" | "confirmed" | "reject" | "correct" | "renew" | "end";
  cls: BuffClass;
  /** 판독 문구 */
  text?: string;
  /** 그때의 예측 남은 초 */
  predicted?: number;
}

interface Value {
  sec: number;
  precision: "second" | "minute";
  text: string;
}

interface Track {
  cls: BuffClass;
  generation: number;
  confirmed: boolean;
  /** 받아들인 값과 그때 시각 */
  anchor: Value;
  anchorAt: number;
  /** 마지막으로 받아들인 판독(원래 표시값) */
  last: Value;
  lastSeenAt: number;
  visible: boolean;
  cand: { v: Value; at: number; n: number } | null;
}

const toValue = (r: Reading): Value =>
  r.precision === "second" ? { sec: r.sec, precision: "second", text: r.text } : { sec: r.min * 60, precision: "minute", text: r.text };

export class BuffTracker {
  private tracks = new Map<BuffClass, Track>();
  private gen = 1;
  private events: TrackEvent[] = [];

  /** 쌓인 사건을 꺼내고 비운다 */
  drainEvents(): TrackEvent[] {
    return this.events.splice(0);
  }

  constructor(private clock: Clock) {}

  private predict(t: Track, now: number) {
    return t.anchor.precision === "second" ? t.anchor.sec - (now - t.anchorAt) / 1000 : t.anchor.sec;
  }

  /** 판정 한 번의 관측을 넣는다. 같은 분류가 여러 칸이면 첫 칸(읽힌 것 우선)만 쓴다. */
  update(obs: readonly Observation[]): TrackState[] {
    const now = this.clock.now();
    const byCls = new Map<BuffClass, Observation>();
    for (const o of obs) {
      const prev = byCls.get(o.cls);
      if (!prev || (!prev.reading && o.reading)) byCls.set(o.cls, o);
    }
    for (const t of this.tracks.values()) t.visible = false;
    for (const [cls, o] of byCls) {
      let t = this.tracks.get(cls);
      if (!t) {
        if (!o.reading) continue; // 숫자 없이 처음 보면 아직 시작하지 않는다
        const v = toValue(o.reading);
        t = { cls, generation: this.gen++, confirmed: false, anchor: v, anchorAt: now, last: v, lastSeenAt: now, visible: true, cand: null };
        this.tracks.set(cls, t);
        this.events.push({ type: "seen", cls, text: v.text });
        continue;
      }
      t.visible = true;
      t.lastSeenAt = now;
      if (o.reading) this.feed(t, toValue(o.reading), now);
    }
    for (const [cls, t] of this.tracks)
      if (now - t.lastSeenAt > GONE_MS) {
        this.tracks.delete(cls);
        this.events.push({ type: "end", cls, text: t.last.text, predicted: round1(this.predict(t, now)) });
      }
    return this.states();
  }

  private accept(t: Track, v: Value, now: number) {
    t.anchor = v;
    t.anchorAt = now;
    t.last = v;
    t.cand = null;
  }

  /** v가 예측과 맞는가 */
  private fits(t: Track, v: Value, now: number) {
    const p = this.predict(t, now);
    if (v.precision === "minute") {
      // 분 표시: 같은 분이거나(분 단위 추적), 초 단위 예측이 그 분 구간 안
      if (t.anchor.precision === "minute") return v.sec === t.anchor.sec || v.sec === t.anchor.sec - 60;
      return p >= v.sec - TOL && p <= v.sec + 60 + TOL;
    }
    if (t.anchor.precision === "minute") return v.sec <= t.anchor.sec + 60 + TOL && v.sec >= t.anchor.sec - 60 - TOL;
    return Math.abs(v.sec - p) <= TOL;
  }

  private feed(t: Track, v: Value, now: number) {
    if (this.fits(t, v, now)) {
      // 예측과 1초 안이면 기준점을 그대로 둔다(정수 표시 때문에 예측이 흔들리지 않게)
      const keep = v.precision === "second" && t.anchor.precision === "second" && Math.abs(v.sec - this.predict(t, now)) <= 1;
      if (keep) {
        t.last = v;
        t.cand = null;
      } else this.accept(t, v, now);
      if (!t.confirmed) this.events.push({ type: "confirmed", cls: t.cls, text: v.text });
      t.confirmed = true;
      return;
    }
    // 예측과 다름: 같은 흐름으로 CONFIRM번 읽혀야 받는다
    const c = t.cand;
    const same =
      c &&
      c.v.precision === v.precision &&
      (v.precision === "second" ? Math.abs(v.sec - (c.v.sec - (now - c.at) / 1000)) <= TOL : v.sec === c.v.sec);
    if (same) c!.n++;
    else {
      t.cand = { v, at: now, n: 1 };
      this.events.push({ type: "reject", cls: t.cls, text: v.text, predicted: round1(this.predict(t, now)) });
    }
    if (t.cand!.n < CONFIRM) return;
    if (!t.confirmed) {
      // 처음 값이 오독이었다: 새 값으로 다시 시작(아직 확정 전이므로 생애는 그대로)
      this.accept(t, v, now);
      t.confirmed = true;
      this.events.push({ type: "confirmed", cls: t.cls, text: v.text });
      return;
    }
    const renewed = v.sec > this.predict(t, now) + RENEW && v.sec > t.last.sec + (v.precision === "minute" ? 0 : 1);
    this.events.push({ type: renewed ? "renew" : "correct", cls: t.cls, text: v.text, predicted: round1(this.predict(t, now)) });
    if (renewed) t.generation = this.gen++;
    this.accept(t, v, now);
  }

  states(): TrackState[] {
    const now = this.clock.now();
    return [...this.tracks.values()].map((t) => ({
      cls: t.cls,
      remainingSec: Math.max(0, this.predict(t, now)),
      precision: t.anchor.precision,
      generation: t.generation,
      confirmed: t.confirmed,
      visible: t.visible,
      text: t.last.text,
    }));
  }

  reset() {
    this.tracks.clear();
    this.events = [];
  }
}

const round1 = (x: number) => Math.round(x * 10) / 10;
