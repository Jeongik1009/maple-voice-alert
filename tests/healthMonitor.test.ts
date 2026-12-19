import { describe, it, expect, beforeAll } from "vitest";
import { HealthMonitor, summarizeFrame, HEALTH_TEXT } from "../src/detectors/health/HealthMonitor";
import { loadFixture, FULLSCREEN } from "./helpers/loadPng";
import { solid } from "./helpers/synth";
import type { Img } from "../src/core/image";

let a: Img, b: Img;
beforeAll(async () => {
  a = await loadFixture(FULLSCREEN.f02);
  b = await loadFixture(FULLSCREEN.f03);
});

/** 0.2초마다 프레임을 넣으며 시간을 흘린다. */
function feed(h: HealthMonitor, from: number, to: number, frame: () => Img) {
  for (let t = from; t <= to; t += 200) h.onFrame(t, summarizeFrame(frame()));
}

describe("HealthMonitor", () => {
  it("정상 사냥(화면이 계속 바뀜)에서는 문제 없음", () => {
    const h = new HealthMonitor(0);
    let k = 0;
    feed(h, 0, 30000, () => (k++ % 2 ? a : b));
    expect(h.check(30000).issues).toEqual([]);
  });

  it("공유 트랙이 끝나면 즉시 '화면 공유가 끊겼습니다'만 남긴다", () => {
    const h = new HealthMonitor(0);
    feed(h, 0, 1000, () => a);
    h.onTrackEnded();
    expect(h.check(1000).issues).toEqual(["shareEnded"]);
    expect(HEALTH_TEXT.shareEnded).toBe("화면 공유가 끊겼습니다");
  });

  it("프레임이 5초 동안 안 오면 noFrames, 다시 오면 해제", () => {
    const h = new HealthMonitor(0);
    let k = 0;
    feed(h, 0, 2000, () => (k++ % 2 ? a : b));
    expect(h.check(6900).issues).toEqual([]);
    expect(h.check(7000).issues).toEqual(["noFrames"]);
    h.onFrame(7100, summarizeFrame(a));
    expect(h.check(7100).issues).toEqual([]);
  });

  it("세션 시작 후 프레임이 한 장도 없으면 5초 뒤 noFrames", () => {
    const h = new HealthMonitor(1000);
    expect(h.check(5900).issues).toEqual([]);
    expect(h.check(6000).issues).toEqual(["noFrames"]);
  });

  it("같은 화면이 10초 이어지면 frozen, 화면이 바뀌면 해제", () => {
    const h = new HealthMonitor(0);
    feed(h, 0, 9800, () => a);
    expect(h.check(9800).issues).toEqual([]);
    feed(h, 10000, 10200, () => a);
    expect(h.check(10200).issues).toEqual(["frozen"]);
    h.onFrame(10400, summarizeFrame(b));
    expect(h.check(10400).issues).toEqual([]);
  });

  it("검은 화면(최소화)이 4초 이어지면 dark → 10초 수용 기준 안", () => {
    const black = solid(1366, 768, [0, 0, 0]);
    const h = new HealthMonitor(0);
    feed(h, 0, 1000, () => a);
    let n = 0;
    // 검은 화면도 프레임 잡음이 있다고 가정하지 않아도 4초면 걸린다.
    feed(h, 1200, 5000, () => (n++ % 2 ? black : solid(1366, 768, [3, 3, 3])));
    expect(h.check(5000).issues).toEqual([]);
    feed(h, 5200, 5400, () => black);
    expect(h.check(5400).issues).toEqual(["dark"]);
  });

  it("게임 영역을 잃으면 layoutLost, 화면 멈춤이 있으면 그쪽만 말한다", () => {
    const h = new HealthMonitor(0);
    let k = 0;
    feed(h, 0, 2000, () => (k++ % 2 ? a : b));
    h.setLayoutLost(true);
    expect(h.check(2000).issues).toEqual(["layoutLost"]);
    for (let t = 2250; t < 8000; t += 250) h.check(t);
    expect(h.check(8000).issues).toEqual(["noFrames"]);
  });

  it("분석 자체가 25초 굳었다 풀리면(브라우저·PC 멈칫) 바로 '멈췄습니다'라고 하지 않고 시간을 새로 잰다", () => {
    // 2026-12-19 진단: 틱·프레임·판정이 함께 25.6초 끊겼다가, 풀리자마자 noFrames를 말하고 0.2초 뒤 프레임이 다시 옴
    const h = new HealthMonitor(0);
    let k = 0;
    feed(h, 0, 2000, () => (k++ % 2 ? a : b));
    for (let t = 0; t <= 2000; t += 250) h.check(t);
    const resumed = h.check(27600);
    expect(resumed.issues).toEqual([]);
    expect(resumed.stalledMs).toBe(25600);
    h.onFrame(27800, summarizeFrame(a));
    for (let t = 27850; t <= 30000; t += 250) expect(h.check(t).issues).toEqual([]);
  });

  it("다시 돈 뒤에도 프레임이 계속 안 오면 그때부터 5초 뒤 noFrames", () => {
    const h = new HealthMonitor(0);
    feed(h, 0, 2000, () => a);
    for (let t = 0; t <= 2000; t += 250) h.check(t);
    h.check(27600);
    let first = -1;
    for (let t = 27850; t <= 34000 && first < 0; t += 250) if (h.check(t).issues.includes("noFrames")) first = t;
    expect(first).toBe(32600);
  });

  it("처리 지연이 1초를 넘으면 slow 표시", () => {
    const h = new HealthMonitor(0);
    h.setLatency(1200);
    expect(h.check(0).slow).toBe(true);
  });
});
