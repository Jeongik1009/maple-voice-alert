import { describe, it, expect } from "vitest";
import { DetectorScheduler, IntervalStats } from "../src/worker/DetectorScheduler";
import { FakeClock } from "../src/core/clock";

describe("DetectorScheduler", () => {
  it("10fps 프레임에서 Detector별 주기(4Hz, 2Hz, 0.5Hz)를 지킨다", () => {
    const c = new FakeClock(0);
    const s = new DetectorScheduler<null>(() => c.now());
    const runs: Record<string, number> = { a: 0, b: 0, c: 0 };
    s.register("a", 4, () => runs.a++);
    s.register("b", 2, () => runs.b++);
    s.register("c", 0.5, () => runs.c++);
    for (let t = 0; t < 10_000; t += 100) {
      c.t = t;
      s.run(null, t);
    }
    expect(runs.a).toBeGreaterThanOrEqual(39);
    expect(runs.a).toBeLessThanOrEqual(41);
    expect(runs.b).toBeGreaterThanOrEqual(19);
    expect(runs.b).toBeLessThanOrEqual(21);
    expect(runs.c).toBe(5);
  });

  it("due()는 실행할 Detector만 알려 준다(필요 없을 때 프레임 복사를 건너뛰기 위함)", () => {
    const c = new FakeClock(0);
    const s = new DetectorScheduler<null>(() => c.now());
    s.register("slow", 1, () => {});
    expect(s.due()).toEqual(["slow"]);
    s.run(null, 0);
    c.t = 500;
    expect(s.due()).toEqual([]);
    c.t = 1000;
    expect(s.due()).toEqual(["slow"]);
  });

  it("실행 시간과 프레임 지연을 잰다", () => {
    const c = new FakeClock(1000);
    const s = new DetectorScheduler<null>(() => c.now());
    s.register("heavy", 1, () => c.advance(30));
    s.run(null, 900);
    expect(s.stats().heavy.avgMs).toBe(30);
    expect(s.latencyLast).toBe(130);
  });
});

describe("IntervalStats", () => {
  it("평균·최대 간격과 1초 초과 횟수", () => {
    const st = new IntervalStats();
    for (const t of [0, 250, 500, 1800, 2050]) st.add(t);
    expect(st.toJSON()).toEqual({ count: 4, avgMs: 513, maxMs: 1300, over1s: 1 });
  });
});
