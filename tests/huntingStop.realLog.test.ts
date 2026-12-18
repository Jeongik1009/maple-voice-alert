import { describe, expect, test } from "vitest";
import { readFileSync } from "node:fs";
import { FakeClock } from "../src/core/clock";
import { HuntingStopMachine } from "../src/detectors/huntingStop/stopMachine";
import { DEFAULT_MODEL } from "../src/detectors/huntingStop/damage";

/**
 * 실제 게임 진단 리포트(9bad1787)의 1초 요약을 상태 기계에 다시 넣어 본다.
 * 이 리포트에서는 기준 500으로 판정해 락 상태의 효과 움직임(약 450~1400)이 "활동"으로 잡혀 멈춤 알림이 안 울렸다.
 * 1초에 4번 판정하던 것을 그 1초의 첫 판정에만 (데미지 최대값, EXP 변화)를 넣고 나머지 3번은 무활동으로 넣는다.
 * 실제보다 활동이 적게 들어가므로 "정상 사냥 중 잘못 울리지 않음"은 실제보다 엄격하게 확인된다.
 */
interface Log {
  startWall: number;
  stops: [number, number][];
  secs: [number, number, number][];
}
const log = JSON.parse(readFileSync(new URL("./data/huntlog_2026-12-18.json", import.meta.url), "utf8")) as Log;

function replay(threshold: number, thresholdSec = 9) {
  const c = new FakeClock(0);
  const m = new HuntingStopMachine(c);
  m.start();
  const raised: number[] = [];
  for (const [at, dmg, exp] of log.secs) {
    for (let k = 0; k < 4; k++) {
      c.t = at + k * 250;
      const first = k === 0;
      const r = m.update({ damage: first && dmg >= threshold, exp: first && exp === 1, blocked: false }, thresholdSec);
      if (r.alert === "raise") raised.push(c.t);
    }
  }
  return raised;
}

const inStop = (t: number) => log.stops.find(([a, b]) => t >= a && t <= b + 1000);

describe("실제 사냥 기록 재생(2026-12-18, 21분)", () => {
  test("예전 기준 500으로는 일부러 멈춘 두 구간에서도 알림이 없었다(보고된 문제 재현)", () => {
    expect(replay(500)).toEqual([]);
  });

  test("기본 기준으로는 일부러 멈춘 두 구간에서 각각 9~10초 만에 알림", () => {
    const raised = replay(DEFAULT_MODEL.threshold);
    for (const [a] of log.stops) {
      const hit = raised.find((t) => t >= a && t <= a + 12_000);
      expect(hit, `멈춤 ${a}ms`).toBeDefined();
      // 마지막 데미지(멈춘 순간 직전 초) 뒤 9~10초. 기록이 1초 단위라 1초 여유를 둔다.
      expect(hit! - a).toBeGreaterThanOrEqual(8_000);
      expect(hit! - a).toBeLessThanOrEqual(11_000);
    }
  });

  test("기본 기준으로 정상 사냥 중(멈춘 구간 밖)에는 한 번도 울리지 않는다", () => {
    const raised = replay(DEFAULT_MODEL.threshold);
    expect(raised.filter((t) => !inStop(t))).toEqual([]);
  });

  test("보정 범위 끝값(2000, 4000)에서도 같은 결과", () => {
    for (const th of [2000, 4000]) {
      const raised = replay(th);
      expect(raised.filter((t) => !inStop(t)), `기준 ${th}`).toEqual([]);
      expect(log.stops.every(([a]) => raised.some((t) => t >= a && t <= a + 12_000)), `기준 ${th}`).toBe(true);
    }
  });

  test("락 구간 점수는 기본 기준보다 충분히 낮다(최대값 × 1.5 < 기준)", () => {
    const lock = log.secs.filter(([t]) => log.stops.some(([a, b]) => t > a + 1000 && t < b - 1000));
    const max = Math.max(...lock.map(([, d]) => d));
    expect(max).toBeLessThan(1500);
    expect(max * 1.5).toBeLessThan(DEFAULT_MODEL.threshold);
  });
});
