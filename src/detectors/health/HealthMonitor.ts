import { luma, type Img } from "../../core/image";

/** 프레임 요약: 32×18 휘도 축소본과 평균 휘도. 매 프레임 계산해도 가볍다. */
export interface FrameSummary {
  hash: Uint8Array;
  meanLuma: number;
}

export const HASH_W = 32;
export const HASH_H = 18;

/** 각 칸에서 4점을 뽑아 평균 낸다(전체 평균보다 훨씬 싸고 정지 판정에는 충분). */
export function summarizeFrame(img: Img): FrameSummary {
  const hash = new Uint8Array(HASH_W * HASH_H);
  const d = img.data;
  const cw = img.width / HASH_W;
  const ch = img.height / HASH_H;
  let total = 0;
  for (let cy = 0; cy < HASH_H; cy++) {
    for (let cx = 0; cx < HASH_W; cx++) {
      let s = 0;
      for (const [fx, fy] of [
        [0.25, 0.25],
        [0.75, 0.25],
        [0.25, 0.75],
        [0.75, 0.75],
      ]) {
        const x = Math.min(img.width - 1, Math.floor((cx + fx) * cw));
        const y = Math.min(img.height - 1, Math.floor((cy + fy) * ch));
        const i = (y * img.width + x) * 4;
        s += luma(d[i], d[i + 1], d[i + 2]);
      }
      const v = s >> 2;
      hash[cy * HASH_W + cx] = v;
      total += v;
    }
  }
  return { hash, meanLuma: total / hash.length };
}

/** 이미 32×18로 줄인 RGBA(Worker에서 OffscreenCanvas로 축소한 것)를 요약한다. */
export function summarizeSmall(img: Img): FrameSummary {
  if (img.width !== HASH_W || img.height !== HASH_H) return summarizeFrame(img);
  const hash = new Uint8Array(HASH_W * HASH_H);
  let total = 0;
  for (let k = 0; k < hash.length; k++) {
    const i = k * 4;
    hash[k] = luma(img.data[i], img.data[i + 1], img.data[i + 2]);
    total += hash[k];
  }
  return { hash, meanLuma: total / hash.length };
}

export function hashDiff(a: Uint8Array, b: Uint8Array): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]);
  return s / a.length;
}

export type HealthIssue = "shareEnded" | "noFrames" | "frozen" | "dark" | "layoutLost";

export const HEALTH_TEXT: Record<HealthIssue, string> = {
  shareEnded: "화면 공유가 끊겼습니다",
  noFrames: "게임 화면이 멈췄습니다",
  frozen: "게임 화면이 멈췄습니다",
  dark: "게임 화면이 멈췄습니다",
  layoutLost: "게임 화면을 찾지 못했습니다",
};

export interface HealthConfig {
  noFrameMs: number;
  frozenMs: number;
  darkMs: number;
  darkLuma: number;
  /** 이 값보다 작은 평균 차이는 '같은 화면'으로 본다(캡처 잡음 대비). */
  sameDiff: number;
  slowLatencyMs: number;
  /**
   * 판정(check) 사이가 이보다 길면 분석 자체가 멈췄던 것(브라우저·PC가 잠깐 굳음)으로 본다.
   * 그 사이 프레임이 없던 것은 게임 탓이 아니므로, 다시 돌기 시작한 때부터 시간을 새로 잰다.
   */
  stallMs: number;
}

export const DEFAULT_HEALTH: HealthConfig = {
  noFrameMs: 5000,
  frozenMs: 10000,
  darkMs: 4000,
  darkLuma: 10,
  sameDiff: 0.5,
  slowLatencyMs: 1000,
  stallMs: 2000,
};

export interface HealthState {
  /** 지금 경고해야 하는 문제. 공유가 끊기면 그것만 남긴다. */
  issues: HealthIssue[];
  /** 처리 지연 경고(PiP 표시만) */
  slow: boolean;
  lastFrameAt: number | null;
  /** 이번 판정에서 분석이 멈췄다 다시 돈 것을 알았으면 멈춰 있던 시간(ms). 진단 기록용 */
  stalledMs?: number;
}

/**
 * 분석이 조용히 멈추는 상황을 잡는 상태 기계(FR-11.1). 시각은 ms.
 * 창 공유는 화면이 안 바뀌면 프레임을 거의 보내지 않는다. 메이플은 항상 움직이므로
 * 프레임 미수신도 '게임 화면이 멈췄습니다'로 본다.
 */
export class HealthMonitor {
  private startedAt: number;
  private lastFrameAt: number | null = null;
  private lastHash: Uint8Array | null = null;
  private lastChangeAt: number;
  private darkSince: number | null = null;
  private ended = false;
  private layoutLost = false;
  private latency = 0;
  private lastCheckAt: number | null = null;
  /** 분석이 멈췄다 다시 돈 시각(그 전 시간은 세지 않는다) */
  private resumedAt = -Infinity;

  constructor(
    now: number,
    private cfg: HealthConfig = DEFAULT_HEALTH,
  ) {
    this.startedAt = now;
    this.lastChangeAt = now;
  }

  onFrame(now: number, s: FrameSummary) {
    this.lastFrameAt = now;
    if (!this.lastHash || hashDiff(this.lastHash, s.hash) >= this.cfg.sameDiff) {
      this.lastChangeAt = now;
      this.lastHash = s.hash;
    }
    if (s.meanLuma < this.cfg.darkLuma) this.darkSince ??= now;
    else this.darkSince = null;
  }

  onTrackEnded() {
    this.ended = true;
  }

  setLayoutLost(lost: boolean) {
    this.layoutLost = lost;
  }

  setLatency(ms: number) {
    this.latency = ms;
  }

  /**
   * 화면이 바뀌지 않은 시간(ms). 프레임이 안 와도 늘어난다. 어두운 화면이면 Infinity.
   * 사냥 멈춤 판정이 "게임 화면이 멈췄습니다"(10초)보다 먼저 울리지 않게 하는 데 쓴다.
   */
  stillMs(now: number): number {
    if (this.ended || this.darkSince !== null) return Infinity;
    return now - this.lastChangeAt;
  }

  check(now: number): HealthState {
    const issues: HealthIssue[] = [];
    let stalledMs: number | undefined;
    if (this.lastCheckAt !== null && now - this.lastCheckAt > this.cfg.stallMs) {
      stalledMs = now - this.lastCheckAt;
      this.resumedAt = now;
    }
    this.lastCheckAt = Math.max(this.lastCheckAt ?? now, now);
    if (this.ended) return { issues: ["shareEnded"], slow: false, lastFrameAt: this.lastFrameAt, stalledMs };
    const from = (t: number) => Math.max(t, this.resumedAt);
    const since = from(this.lastFrameAt ?? this.startedAt);
    if (now - since >= this.cfg.noFrameMs) issues.push("noFrames");
    else if (this.darkSince !== null && now - from(this.darkSince) >= this.cfg.darkMs) issues.push("dark");
    else if (this.lastFrameAt !== null && now - from(this.lastChangeAt) >= this.cfg.frozenMs) issues.push("frozen");
    // 화면이 멈췄으면 게임 영역을 못 찾는 건 당연하므로 따로 말하지 않는다.
    if (issues.length === 0 && this.layoutLost) issues.push("layoutLost");
    return { issues, slow: this.latency > this.cfg.slowLatencyMs, lastFrameAt: this.lastFrameAt, stalledMs };
  }
}
