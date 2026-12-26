import { describe, expect, test } from "vitest";
import { FakeClock } from "../src/core/clock";
import { LieMachine, CONFIRM_HITS, GONE_AFTER_MS, MISS_TOLERANCE, SAME_DIGITS, SAME_SPOT, similarity, spotOverlap } from "../src/detectors/lieDetector/lieMachine";
import type { LieCandidate } from "../src/detectors/lieDetector/detect";

const box = (x = 500, y = 300) => ({ left: x, top: y, right: x + 300, bottom: y + 250 });
const win = (x = 500, y = 300): LieCandidate => ({ type: "LD_WINDOW", box: box(x, y), clues: ["a", "b"], ok: true });
/** 숫자 모양 요약(10×5칸 밝기): n번째 모양은 서로 닮지 않음 */
const THUMBS = [0, 1, 2, 3].map((n) => Array.from({ length: 50 }, (_, i) => (((i * (n + 3)) % 7) * 37 + n * 11) % 256));
const thumbOf = (n: number) => THUMBS[n % THUMBS.length];
const cd = (n: number, x = 500, thumb = thumbOf(n)): LieCandidate => ({ type: "COUNTDOWN_TEXT", box: box(x), clues: ["a", "b"], ok: true, digitThumb: thumb });

function setup() {
  const c = new FakeClock(1000);
  const m = new LieMachine(c);
  m.start();
  const tick = (hits: LieCandidate[], blocked = false) => {
    c.advance(1000);
    return m.update({ hits, blocked });
  };
  return { c, m, tick };
}

describe("LieMachine", () => {
  test("3번 연속 보여야 알린다(1·2번째는 알리지 않음)", () => {
    const { tick, m } = setup();
    expect(CONFIRM_HITS).toBe(3);
    expect(tick([win()]).alert).toBeNull();
    expect(tick([win()]).alert).toBeNull();
    const r = tick([win()]);
    expect(r.alert).toBe("raise");
    expect(m.current).toBe("present");
    expect(r.events.some((e) => e.type === "appeared")).toBe(true);
  });

  test("3번이 서로 다른 자리면 알리지 않는다(2026-12-26 실제 오탐의 상자: 3번째가 조금만 겹치는 다른 곳)", () => {
    const { tick } = setup();
    const at = (left: number, top: number, right: number, bottom: number): LieCandidate => ({ type: "BLUE_CAPTCHA", box: { left, top, right, bottom }, clues: ["a", "b"], ok: true });
    expect(tick([at(535, 233, 815, 407)]).alert).toBeNull();
    expect(tick([at(535, 233, 819, 403)]).alert).toBeNull();
    expect(tick([]).alert).toBeNull();
    expect(tick([at(719, 367, 869, 479), at(721, 379, 867, 467)]).alert).toBeNull();
  });

  test("같은 창인데 초 숫자를 못 봐 상자 높이만 달라지면 같은 자리로 센다", () => {
    const { tick } = setup();
    // 실제 파란 판: 띠 196×44, 숫자를 보면 위로 띠 폭의 0.95배, 못 보면 0.55배
    const at = (top: number): LieCandidate => ({ type: "BLUE_CAPTCHA", box: { left: 403, top, right: 631, bottom: 298 }, clues: ["a", "b"], ok: true });
    tick([at(134)]);
    tick([at(146)]);
    expect(tick([at(134)]).alert).toBe("raise");
    expect(spotOverlap(at(68).box, at(146).box)).toBeGreaterThan(SAME_SPOT);
  });

  test("사이에 한 번 놓친 검사는 봐준다(2026-12-20 실제 탐지기: 보임·놓침·보임·보임)", () => {
    const { tick } = setup();
    expect(MISS_TOLERANCE).toBe(1);
    tick([win()]);
    tick([]);
    expect(tick([win()]).alert).toBeNull();
    expect(tick([win()]).alert).toBe("raise");
  });

  test("두 번 연달아 놓치면 처음부터 다시 센다", () => {
    const { tick } = setup();
    tick([win()]);
    tick([win()]);
    tick([]);
    tick([]);
    expect(tick([win()]).alert).toBeNull();
    expect(tick([win()]).alert).toBeNull();
    expect(tick([win()]).alert).toBe("raise");
  });

  test("실제 기록 재현: 카운트다운형이 보임·놓침·보임·보임(숫자 바뀜)이면 알린다", () => {
    const { tick } = setup();
    tick([cd(0)]);
    tick([]);
    tick([cd(2)]);
    expect(tick([cd(3)]).alert).toBe("raise");
  });

  test("매번 다른 곳에 뜨면(상자가 안 겹침) 연속으로 치지 않는다", () => {
    const { tick } = setup();
    tick([win(100, 100)]);
    tick([win(800, 400)]);
    expect(tick([win(100, 100)]).alert).toBeNull();
  });

  test("카운트다운형만 보일 때는 숫자가 한 번이라도 바뀌어야 알린다(가만히 있는 노란 글씨 장식 제외)", () => {
    const { tick } = setup();
    tick([cd(0)]);
    tick([cd(0)]);
    expect(tick([cd(0)]).alert).toBeNull();
    expect(tick([cd(0)]).alert).toBeNull();
    expect(tick([cd(1)]).alert).toBe("raise");
  });

  test("한 화면에 카운트다운 후보가 둘(값이 다름)이어도 그림이 그대로면 바뀐 것으로 치지 않는다", () => {
    const { tick } = setup();
    for (let i = 0; i < 5; i++) expect(tick([cd(0), cd(1)]).alert).toBeNull();
  });

  test("밝기가 흔들리는 것(±2%)은 숫자가 바뀐 것으로 치지 않는다", () => {
    const { tick } = setup();
    const a = thumbOf(0);
    for (const k of [0.98, 1.02, 0.98, 1.02, 0.98]) expect(tick([cd(0, 500, a.map((v) => Math.round(v * k)))]).alert).toBeNull();
  });

  test("서로 다른 모양은 닮음이 기준보다 낮다", () => {
    for (let i = 0; i < 4; i++) for (let j = i + 1; j < 4; j++) expect(similarity(THUMBS[i], THUMBS[j])).toBeLessThan(SAME_DIGITS);
  });

  test("카운트다운 숫자가 1초마다 바뀌면 3번째에 알린다", () => {
    const { tick } = setup();
    tick([cd(0)]);
    tick([cd(1)]);
    expect(tick([cd(2)]).alert).toBe("raise");
  });

  test(`사라지고 ${GONE_AFTER_MS / 1000}초가 지나면 해제한다(1~2초 가림은 유지)`, () => {
    const { tick, c, m } = setup();
    tick([win()]);
    tick([win()]);
    tick([win()]);
    expect(tick([]).alert).toBeNull();
    expect(tick([]).alert).toBeNull();
    expect(m.current).toBe("present");
    const r = tick([]);
    expect(r.alert).toBe("clear");
    expect(m.current).toBe("none");
    expect(r.events.find((e) => e.type === "gone")).toBeTruthy();
    void c;
  });

  test("떠 있는 동안 위치가 바뀌어도(시작 안내 → 미니게임 창) 계속 present", () => {
    const { tick, m } = setup();
    tick([win()]);
    tick([win()]);
    tick([win()]);
    expect(tick([win(100, 100)]).alert).toBeNull();
    expect(m.current).toBe("present");
    expect(m.snapshot().type).toBe("LD_WINDOW");
  });

  test("화면 이상 경고 중에는 멈추고(알림 해제) 풀리면 처음부터 센다", () => {
    const { tick, m } = setup();
    tick([win()]);
    tick([win()]);
    tick([win()]);
    const r = tick([win()], true);
    expect(r.alert).toBe("clear");
    expect(m.current).toBe("paused");
    expect(tick([win()]).alert).toBeNull();
    expect(tick([win()]).alert).toBeNull();
    expect(tick([win()]).alert).toBe("raise");
  });

  test("꺼져 있으면 아무것도 하지 않는다", () => {
    const c = new FakeClock();
    const m = new LieMachine(c);
    for (let i = 0; i < 5; i++) {
      c.advance(1000);
      expect(m.update({ hits: [win()], blocked: false }).alert).toBeNull();
    }
    expect(m.current).toBe("off");
  });

  test("stop()은 present였으면 clear를 돌려준다", () => {
    const { tick, m } = setup();
    tick([win()]);
    tick([win()]);
    tick([win()]);
    expect(m.stop()).toBe("clear");
    expect(m.stop()).toBeNull();
  });
});
