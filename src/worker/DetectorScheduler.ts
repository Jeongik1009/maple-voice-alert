/** 시간 간격 통계(분석 주기 실측용). */
export class IntervalStats {
  count = 0;
  private sum = 0;
  max = 0;
  /** 1초보다 길게 벌어진 횟수 */
  over1s = 0;
  private last: number | null = null;

  add(now: number) {
    if (this.last !== null) {
      const gap = now - this.last;
      this.count++;
      this.sum += gap;
      if (gap > this.max) this.max = gap;
      if (gap > 1000) this.over1s++;
    }
    this.last = now;
  }

  /** 측정 구간이 끊겼을 때(예: 숨김→보임) 다음 간격을 새로 시작한다. */
  restart() {
    this.last = null;
  }

  get avg() {
    return this.count ? this.sum / this.count : 0;
  }

  toJSON() {
    return { count: this.count, avgMs: Math.round(this.avg), maxMs: Math.round(this.max), over1s: this.over1s };
  }
}

export interface DetectorStats {
  hz: number;
  runs: number;
  avgMs: number;
  maxMs: number;
  /** 실제 실행 간격 */
  interval: ReturnType<IntervalStats["toJSON"]>;
}

interface Entry<C> {
  name: string;
  hz: number;
  fn: (ctx: C) => void;
  nextAt: number;
  runs: number;
  totalMs: number;
  maxMs: number;
  interval: IntervalStats;
}

/**
 * Detector별 주기 관리(SPEC §6 권장 주기). 프레임이 올 때마다 due()로 실행할 것을 고르고 run()한다.
 * M1 이후 Detector는 register만 추가하면 된다.
 */
export class DetectorScheduler<C> {
  private entries: Entry<C>[] = [];
  /** 프레임 시각 → 판정 완료까지 걸린 시간(ms) */
  latencyLast = 0;
  latencyMax = 0;

  constructor(private now: () => number) {}

  register(name: string, hz: number, fn: (ctx: C) => void) {
    this.entries.push({ name, hz, fn, nextAt: 0, runs: 0, totalMs: 0, maxMs: 0, interval: new IntervalStats() });
  }

  setHz(name: string, hz: number) {
    const e = this.entries.find((x) => x.name === name);
    if (e) e.hz = hz;
  }

  /** 지금 실행할 Detector 이름 목록. */
  due(t = this.now()): string[] {
    return this.entries.filter((e) => e.hz > 0 && t >= e.nextAt).map((e) => e.name);
  }

  /** 예정된 Detector를 실행한다. frameTime은 프레임이 도착한 시각. */
  run(ctx: C, frameTime: number, only?: string[]) {
    const t = this.now();
    for (const e of this.entries) {
      if (e.hz <= 0 || t < e.nextAt || (only && !only.includes(e.name))) continue;
      const period = 1000 / e.hz;
      // 밀렸으면 따라잡지 않고 지금부터 다시 센다.
      e.nextAt = Math.max(e.nextAt + period, t + period * 0.5);
      const s = this.now();
      try {
        e.fn(ctx);
      } finally {
        const dur = this.now() - s;
        e.runs++;
        e.totalMs += dur;
        if (dur > e.maxMs) e.maxMs = dur;
        e.interval.add(t);
      }
    }
    this.latencyLast = this.now() - frameTime;
    if (this.latencyLast > this.latencyMax) this.latencyMax = this.latencyLast;
  }

  stats(): Record<string, DetectorStats> {
    const out: Record<string, DetectorStats> = {};
    for (const e of this.entries)
      out[e.name] = {
        hz: e.hz,
        runs: e.runs,
        avgMs: e.runs ? Math.round((e.totalMs / e.runs) * 100) / 100 : 0,
        maxMs: Math.round(e.maxMs * 100) / 100,
        interval: e.interval.toJSON(),
      };
    return out;
  }
}
