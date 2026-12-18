import type { Clock } from "../core/clock";

/**
 * 우선순위(FR-8.1). 숫자가 작을수록 높다.
 * P0 거짓말 탐지기, P1 화면 공유 이상, P2 사냥 멈춤, P3 룬, P4 스킬, P5 버프 종료.
 */
export type Priority = 0 | 1 | 2 | 3 | 4 | 5;

export interface AlertSpec {
  /** 같은 상태를 가리키는 고유 키(예: "health:frozen", "rune") */
  key: string;
  priority: Priority;
  text: string;
  /** 있으면 clear될 때까지 이 간격(초)으로 반복 */
  repeatSec?: number;
  /** 1회 알림이 대기열에서 이 시간(초) 넘게 기다리면 버린다(늦은 "10초 남았습니다" 방지). 기본 15초 */
  maxWaitSec?: number;
  /** 녹음 파일 조각(src/alerts/clips.ts). 모두 등록돼 있으면 TTS 대신 이어서 튼다 */
  clips?: string[];
}

export type SpeechCommand = { type: "speak"; id: number; key: string; text: string; clips?: string[] } | { type: "cancel" };

/** 출력 채널. 지금은 TTS 하나지만 휴대폰 알림(§12)도 같은 자리에 붙인다. */
export interface AlertSink {
  command(cmd: SpeechCommand): void;
}

export interface ActiveAlert {
  key: string;
  priority: Priority;
  text: string;
  repeating: boolean;
  acked: boolean;
  raisedAt: number;
}

interface Active extends ActiveAlert {
  repeatMs: number;
  nextAt: number;
  clips?: string[];
}

interface Pending {
  key: string;
  priority: Priority;
  text: string;
  queuedAt: number;
  maxWaitMs: number;
  seq: number;
  clips?: string[];
}

/** 음성이 끝났다는 신호가 안 와도 이 시간이 지나면 끝난 것으로 본다(브라우저 TTS 멈춤 대비). */
export const SPEECH_TIMEOUT_MS = 8000;
const MUTE_EXEMPT_MAX: Priority = 1;

/**
 * 음성 알림 대기열. 순수 로직이며 시계를 주입받는다. Worker에서 돌려 가려진 탭에서도 타이머가 늦어지지 않게 한다.
 * - 상위 알림이 오면 재생 중인 하위 음성을 끊는다(끊긴 1회 알림은 다시 대기열로).
 * - 같은 key는 대기열에 하나만.
 * - 확인(ack): 지금 울리는 반복 알림을 그 상태가 clear될 때까지 멈춘다.
 * - 음소거(mute): P2 이하만. P0·P1은 음소거하지 않는다.
 * - P0이 활성(확인 전)인 동안에는 다른 음성을 내지 않는다.
 */
export class AlertManager {
  private active = new Map<string, Active>();
  private queue: Pending[] = [];
  private speaking: { id: number; key: string; priority: Priority; startedAt: number; oneShot: Pending | null } | null =
    null;
  private nextId = 1;
  private seq = 0;
  private mutedUntil = 0;
  private sinks: AlertSink[] = [];

  constructor(private clock: Clock) {}

  addSink(s: AlertSink) {
    this.sinks.push(s);
  }

  private emit(cmd: SpeechCommand) {
    for (const s of this.sinks) s.command(cmd);
  }

  isMuted(p: Priority, now = this.clock.now()) {
    return p > MUTE_EXEMPT_MAX && now < this.mutedUntil;
  }

  get mutedUntilMs() {
    return this.mutedUntil;
  }

  /** 알림을 올린다. 이미 활성인 반복 알림이면 문구·간격만 갱신하고 다시 말하지 않는다. */
  raise(spec: AlertSpec) {
    const now = this.clock.now();
    const repeating = !!spec.repeatSec && spec.repeatSec > 0;
    if (repeating) {
      const cur = this.active.get(spec.key);
      if (cur) {
        cur.text = spec.text;
        cur.clips = spec.clips;
        cur.repeatMs = spec.repeatSec! * 1000;
        return;
      }
      this.active.set(spec.key, {
        key: spec.key,
        priority: spec.priority,
        text: spec.text,
        repeating: true,
        acked: false,
        raisedAt: now,
        repeatMs: spec.repeatSec! * 1000,
        nextAt: now,
        clips: spec.clips,
      });
      this.pump();
      return;
    }
    if (this.isMuted(spec.priority, now)) return;
    this.enqueue({
      key: spec.key,
      priority: spec.priority,
      text: spec.text,
      queuedAt: now,
      maxWaitMs: (spec.maxWaitSec ?? 15) * 1000,
      seq: 0,
      clips: spec.clips,
    });
    this.pump();
  }

  /** 상태가 사라졌다. 반복을 멈추고, 아직 말하지 않은 대기열 항목도 지운다. */
  clear(key: string) {
    this.active.delete(key);
    this.queue = this.queue.filter((q) => q.key !== key);
    // 이미 말하는 중인 문장은 끝까지 둔다(2초 안팎의 짧은 문장).
    this.pump();
  }

  clearAll() {
    this.active.clear();
    this.queue = [];
    if (this.speaking) {
      this.speaking = null;
      this.emit({ type: "cancel" });
    }
  }

  /** PiP "확인": 활성 반복 알림을 모두 확인 처리. 하위 음성 대기열은 건드리지 않는다. */
  ack() {
    let cut = false;
    for (const a of this.active.values()) {
      if (!a.acked) {
        a.acked = true;
        if (this.speaking?.key === a.key) cut = true;
      }
    }
    this.queue = this.queue.filter((q) => !this.active.get(q.key)?.acked);
    if (cut) {
      this.speaking = null;
      this.emit({ type: "cancel" });
    }
    this.pump();
  }

  mute(minutes: number) {
    const now = this.clock.now();
    this.mutedUntil = now + minutes * 60_000;
    this.queue = this.queue.filter((q) => q.priority <= MUTE_EXEMPT_MAX);
    if (this.speaking && this.speaking.priority > MUTE_EXEMPT_MAX) {
      this.speaking = null;
      this.emit({ type: "cancel" });
    }
    this.pump();
  }

  unmute() {
    this.mutedUntil = 0;
    this.pump();
  }

  /** 메인 스레드 TTS가 문장을 끝냈다(또는 오류). */
  speechEnded(id: number) {
    if (this.speaking?.id === id) {
      this.speaking = null;
      this.pump();
    }
  }

  /** 주기적으로(250ms) 부른다: 반복 알림 예약, TTS 타임아웃. */
  tick() {
    const now = this.clock.now();
    if (this.speaking && now - this.speaking.startedAt > SPEECH_TIMEOUT_MS) this.speaking = null;
    this.pump();
  }

  snapshot(): ActiveAlert[] {
    return [...this.active.values()]
      .map(({ key, priority, text, repeating, acked, raisedAt }) => ({ key, priority, text, repeating, acked, raisedAt }))
      .sort((a, b) => a.priority - b.priority);
  }

  private enqueue(p: Pending) {
    const i = this.queue.findIndex((q) => q.key === p.key);
    p.seq = this.seq++;
    if (i >= 0) this.queue[i] = { ...p, seq: this.queue[i].seq };
    else this.queue.push(p);
  }

  private p0Blocking(): boolean {
    for (const a of this.active.values()) if (a.priority === 0 && !a.acked) return true;
    return false;
  }

  private pump() {
    const now = this.clock.now();
    // 1) 반복 알림 중 때가 된 것을 대기열에 넣는다.
    for (const a of this.active.values()) {
      if (a.acked || this.isMuted(a.priority, now) || now < a.nextAt) continue;
      if (this.speaking?.key === a.key || this.queue.some((q) => q.key === a.key)) continue;
      this.enqueue({ key: a.key, priority: a.priority, text: a.text, queuedAt: now, maxWaitMs: Infinity, seq: 0, clips: a.clips });
    }
    // 2) 너무 오래 기다린 1회 알림은 버린다.
    this.queue = this.queue.filter((q) => now - q.queuedAt <= q.maxWaitMs);
    if (this.queue.length === 0) return;
    // P0이 활성이면 P0만 말한다.
    const blocking = this.p0Blocking();
    const candidates = blocking ? this.queue.filter((q) => q.priority === 0) : this.queue;
    if (candidates.length === 0) {
      if (this.speaking && this.speaking.priority > 0) this.preempt();
      return;
    }
    const best = candidates.reduce((a, b) => (b.priority < a.priority || (b.priority === a.priority && b.seq < a.seq) ? b : a));
    if (this.speaking) {
      if (best.priority >= this.speaking.priority) return;
      this.preempt();
    }
    this.queue = this.queue.filter((q) => q !== best);
    const id = this.nextId++;
    const act = this.active.get(best.key);
    if (act) act.nextAt = now + act.repeatMs;
    this.speaking = { id, key: best.key, priority: best.priority, startedAt: now, oneShot: act ? null : best };
    this.emit({ type: "speak", id, key: best.key, text: best.text, ...(best.clips ? { clips: best.clips } : {}) });
  }

  /** 재생 중인 음성을 끊는다. 1회 알림이었다면 다시 대기열로 돌려놓는다. */
  private preempt() {
    const s = this.speaking!;
    this.speaking = null;
    this.emit({ type: "cancel" });
    if (s.oneShot) this.queue.push(s.oneShot);
  }
}
