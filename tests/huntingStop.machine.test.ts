import { describe, expect, test } from "vitest";
import { FakeClock } from "../src/core/clock";
import { FIRST_ACTIVITY_WAIT_MS, HuntingStopMachine, type HuntInput } from "../src/detectors/huntingStop/stopMachine";
import { makeModel, DamageCalibrator, MIN_ACTIVE_SAMPLES } from "../src/detectors/huntingStop/calibrate";
import { DEFAULT_MODEL, MAX_THRESHOLD, MIN_THRESHOLD } from "../src/detectors/huntingStop/damage";
import { loadDamageModel } from "../src/storage/damageModel";

const quiet: HuntInput = { damage: false, exp: false, blocked: false };
const dmg: HuntInput = { damage: true, exp: false, blocked: false };
const exp: HuntInput = { damage: false, exp: true, blocked: false };

/** 4Hz로 ms만큼 같은 입력을 넣고 결과를 모은다 */
function run(m: HuntingStopMachine, c: FakeClock, ms: number, input: HuntInput, th = 9) {
  const out: ReturnType<HuntingStopMachine["update"]>[] = [];
  for (let t = 0; t < ms; t += 250) {
    c.advance(250);
    out.push(m.update(input, th));
  }
  return out;
}
const alertsOf = (rs: { alert: string | null }[]) => rs.map((r) => r.alert).filter(Boolean);

function started() {
  const c = new FakeClock(1000);
  const m = new HuntingStopMachine(c);
  m.start();
  return { c, m };
}

describe("사냥 멈춤 상태 기계(FR-6.4)", () => {
  test("세션 시작 전(off)에는 아무것도 하지 않는다", () => {
    const c = new FakeClock();
    const m = new HuntingStopMachine(c);
    expect(alertsOf(run(m, c, 30_000, quiet))).toEqual([]);
    expect(m.current).toBe("off");
  });

  test("첫 활동 전에는 판정하지 않는다 → 60초가 지나면 그때부터 센다", () => {
    const { c, m } = started();
    const rs = run(m, c, FIRST_ACTIVITY_WAIT_MS - 250, quiet);
    expect(alertsOf(rs)).toEqual([]);
    expect(m.current).toBe("waiting");
    const more = run(m, c, 9_250, quiet);
    expect(more[0].events).toContainEqual({ type: "armed", reason: "timeout" });
    expect(alertsOf(more)).toEqual(["raise"]);
  });

  test("맵을 옮기면 새 맵의 첫 활동부터 다시 판정한다(2026-12-27 진단: 마을로 갈 때마다 울림)", () => {
    const { c, m } = started();
    run(m, c, 2000, dmg);
    run(m, c, 3000, quiet);
    expect(m.mapChanged()).toBeNull();
    expect(alertsOf(run(m, c, 50_000, quiet))).toEqual([]);
    // 새 사냥터에서 때리기 시작하면 바로 평소처럼
    run(m, c, 1000, dmg);
    expect(m.current).toBe("armed");
    expect(alertsOf(run(m, c, 9_000, quiet))).toEqual(["raise"]);
    // 멈춤 알림 중에 맵을 옮기면 알림을 끈다
    expect(m.mapChanged()).toBe("clear");
    expect(m.current).toBe("waiting");
    // 활동이 끝내 없으면 60초 + 9초 뒤에는 알린다
    expect(alertsOf(run(m, c, FIRST_ACTIVITY_WAIT_MS + 9_250, quiet))).toEqual(["raise"]);
  });

  test("맵을 옮긴 직후 3초 안의 변화는 첫 활동으로 치지 않는다(2026-12-29 진단: 마을 도착 1초 만에 세기 시작해 12초 뒤 울림)", () => {
    const { c, m } = started();
    run(m, c, 2000, dmg);
    m.mapChanged();
    run(m, c, 1000, exp);
    expect(m.current).toBe("waiting");
    expect(alertsOf(run(m, c, 30_000, quiet))).toEqual([]);
    run(m, c, 250, dmg);
    expect(m.current).toBe("armed");
  });

  test("활동 뒤 9초 무활동이면 멈춤 1번(반복은 AlertManager가 한다), 9초 전에는 울리지 않는다", () => {
    const { c, m } = started();
    run(m, c, 2000, dmg);
    expect(m.current).toBe("armed");
    const before = run(m, c, 8_750, quiet);
    expect(alertsOf(before)).toEqual([]);
    const at = run(m, c, 250, quiet);
    expect(at[0].alert).toBe("raise");
    expect(at[0].events[0]).toMatchObject({ type: "stopped" });
    expect(m.current).toBe("stopped");
    expect(alertsOf(run(m, c, 20_000, quiet))).toEqual([]);
  });

  test("데미지나 EXP 중 하나만 보여도 활동 → 멈춤이면 알림을 끈다", () => {
    const { c, m } = started();
    run(m, c, 1000, exp);
    run(m, c, 12_000, quiet);
    expect(m.current).toBe("stopped");
    const r = run(m, c, 250, exp);
    expect(r[0].alert).toBe("clear");
    expect(r[0].events[0]).toMatchObject({ type: "resumed", by: "exp" });
    expect(m.current).toBe("armed");
  });

  test("몹 리젠 대기(7~8초 공백)는 멈춤이 아니다, 가장 긴 공백을 기록한다", () => {
    const { c, m } = started();
    const all = [];
    for (let i = 0; i < 20; i++) {
      all.push(...run(m, c, 500, dmg));
      all.push(...run(m, c, 7_750, quiet));
    }
    expect(alertsOf(all)).toEqual([]);
    expect(m.snapshot().longestGapSec).toBeCloseTo(8, 0);
  });

  test("화면 이상 경고 중에는 멈춤을 내지 않고, 풀리면 처음부터 센다", () => {
    const { c, m } = started();
    run(m, c, 1000, dmg);
    const blocked = run(m, c, 30_000, { ...quiet, blocked: true });
    expect(alertsOf(blocked)).toEqual([]);
    expect(m.current).toBe("paused");
    const after = run(m, c, 8_500, quiet);
    expect(alertsOf(after)).toEqual([]);
    expect(alertsOf(run(m, c, 1_000, quiet))).toEqual(["raise"]);
  });

  test("판정이 2초 넘게 끊기면(프레임 없음) 다시 왔을 때 바로 울리지 않고 처음부터 센다", () => {
    const { c, m } = started();
    run(m, c, 1000, dmg);
    run(m, c, 3000, quiet);
    c.advance(30_000);
    const r = m.update(quiet, 9);
    expect(r.alert).toBeNull();
    expect(r.events[0]).toMatchObject({ type: "gap" });
    expect(alertsOf(run(m, c, 8_500, quiet))).toEqual([]);
    expect(alertsOf(run(m, c, 750, quiet))).toEqual(["raise"]);
  });

  test("멈춤 알림 중 화면 이상이 생기면 멈춤 알림을 끈다", () => {
    const { c, m } = started();
    run(m, c, 1000, dmg);
    run(m, c, 10_000, quiet);
    const r = run(m, c, 250, { ...quiet, blocked: true });
    expect(r[0].alert).toBe("clear");
  });

  test("거짓말 탐지기 알림 중에는 멈춤 알림을 내지 않는다", () => {
    const { c, m } = started();
    run(m, c, 1000, dmg);
    const rs = run(m, c, 15_000, { ...quiet, suppressed: true });
    expect(alertsOf(rs)).toEqual([]);
    expect(m.current).toBe("stopped");
    expect(run(m, c, 250, quiet)[0].alert).toBe("raise");
  });

  test("판정 시간 설정을 따른다(5초)", () => {
    const { c, m } = started();
    run(m, c, 1000, dmg);
    const rs = run(m, c, 5_000, quiet, 5);
    expect(alertsOf(rs)).toEqual(["raise"]);
  });

  test("stop()은 켜진 알림을 끄라고 알려 준다", () => {
    const { c, m } = started();
    run(m, c, 1000, dmg);
    run(m, c, 10_000, quiet);
    expect(m.stop()).toBe("clear");
    expect(m.current).toBe("off");
  });
});

describe("데미지 스킨 보정", () => {
  test("데미지가 거의 없으면 실패", () => {
    const r = makeModel(new Array(120).fill(30), new Array(13).fill(0), 0);
    expect(r.ok).toBe(false);
    expect(r.activeSamples).toBe(0);
  });

  test("정상 사냥 점수로 임계값을 만든다(2000~4000 안), 많이 나온 색만 남긴다", () => {
    const scores = [...new Array(60).fill(10_000), ...new Array(60).fill(0)];
    const hist = new Array(13).fill(0);
    hist[6] = 900; // 하늘색
    hist[9] = 300; // 보라
    hist[1] = 5; // 주황 조금
    hist[12] = 4000; // 흰색
    const r = makeModel(scores, hist, 123);
    expect(r.ok).toBe(true);
    expect(r.model!.threshold).toBe(3000);
    // 아주 많아도 4000을 넘지 않는다
    expect(makeModel(new Array(60).fill(50_000), hist, 0).model!.threshold).toBe(MAX_THRESHOLD);
    expect(r.model!.hues![6]).toBe(true);
    expect(r.model!.hues![9]).toBe(true);
    expect(r.model!.hues![1]).toBe(false);
    expect(r.model!.calibratedAt).toBe(123);
    const low = makeModel(new Array(MIN_ACTIVE_SAMPLES).fill(DEFAULT_MODEL.threshold), hist, 0);
    expect(low.model!.threshold).toBe(MIN_THRESHOLD);
  });

  test("DamageCalibrator 진행률", () => {
    const k = new DamageCalibrator(1000, 30_000);
    expect(k.progress(16_000)).toBeCloseTo(0.5);
    expect(k.done(30_999)).toBe(false);
    expect(k.done(31_000)).toBe(true);
  });
});

describe("저장된 보정값 불러오기", () => {
  const kv = (v: unknown) => ({ getItem: () => JSON.stringify(v), setItem() {} });
  test("예전 판의 낮은 기준(500~1200)은 2000으로 올리고 색 보정은 살린다", () => {
    const hues = new Array(12).fill(false).map((_, i) => i === 6);
    const m = loadDamageModel(kv({ threshold: 800, hues, calibratedAt: 5 }))!;
    expect(m.threshold).toBe(MIN_THRESHOLD);
    expect(m.hues).toEqual(hues);
  });
  test("너무 높은 값은 4000으로, 이상한 값은 기본값(null)", () => {
    expect(loadDamageModel(kv({ threshold: 9000 }))!.threshold).toBe(MAX_THRESHOLD);
    expect(loadDamageModel(kv({ threshold: "x" }))).toBeNull();
    expect(loadDamageModel(kv(null))).toBeNull();
  });
});
