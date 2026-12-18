import { describe, it, expect, beforeEach } from "vitest";
import { FakeClock } from "../src/core/clock";
import { AlertManager, SPEECH_TIMEOUT_MS, type SpeechCommand } from "../src/alerts/AlertManager";

let clock: FakeClock;
let am: AlertManager;
let log: SpeechCommand[];
const spoken = () => log.filter((c) => c.type === "speak").map((c) => (c as { text: string }).text);
const lastSpeak = () => [...log].reverse().find((c) => c.type === "speak") as Extract<SpeechCommand, { type: "speak" }>;
const finish = () => am.speechEnded(lastSpeak().id);
/** 시간을 흘리며 250ms마다 tick. 말이 시작되면 durMs 뒤에 끝났다고 알린다. */
function run(ms: number, durMs = 1500) {
  const end = clock.t + ms;
  let startedAt = -1;
  let curId = -1;
  while (clock.t < end) {
    clock.advance(250);
    const s = lastSpeak();
    if (s && s.id !== curId) {
      curId = s.id;
      startedAt = clock.t;
    }
    if (s && startedAt >= 0 && clock.t - startedAt >= durMs) {
      am.speechEnded(s.id);
      startedAt = -1;
    }
    am.tick();
  }
}

beforeEach(() => {
  clock = new FakeClock(0);
  am = new AlertManager(clock);
  log = [];
  am.addSink({ command: (c) => log.push(c) });
});

describe("AlertManager", () => {
  it("1회 알림을 말하고, 끝나면 다음 대기열을 말한다", () => {
    am.raise({ key: "janus", priority: 4, text: "솔 야누스 10초 남았습니다" });
    am.raise({ key: "buff", priority: 5, text: "재물 획득의 비약 곧 종료됩니다" });
    expect(spoken()).toEqual(["솔 야누스 10초 남았습니다"]);
    finish();
    expect(spoken()).toEqual(["솔 야누스 10초 남았습니다", "재물 획득의 비약 곧 종료됩니다"]);
  });

  it("대기 중에는 높은 우선순위가 먼저 나온다", () => {
    am.raise({ key: "a", priority: 5, text: "A" });
    finish();
    am.raise({ key: "a2", priority: 5, text: "A2" });
    am.raise({ key: "b", priority: 5, text: "B" });
    // A2를 말하는 중에 P4가 오면 A2를 끊고 C를 먼저, 끊긴 A2는 다시 말한 뒤 B
    am.raise({ key: "c", priority: 4, text: "C" });
    finish();
    finish();
    finish();
    expect(spoken()).toEqual(["A", "A2", "C", "A2", "B"]);
  });

  it("같은 key는 대기열에 하나만 쌓인다", () => {
    am.raise({ key: "x", priority: 3, text: "first" });
    am.raise({ key: "y", priority: 4, text: "Y1" });
    am.raise({ key: "y", priority: 4, text: "Y2" });
    finish();
    finish();
    expect(spoken()).toEqual(["first", "Y2"]);
    finish();
    expect(spoken()).toEqual(["first", "Y2"]);
  });

  it("상위 알림은 재생 중인 하위 음성을 끊고, 끊긴 1회 알림은 다시 말한다", () => {
    am.raise({ key: "buff", priority: 5, text: "버프" });
    am.raise({ key: "health:shareEnded", priority: 1, text: "화면 공유가 끊겼습니다", repeatSec: 10 });
    expect(log.map((c) => c.type)).toEqual(["speak", "cancel", "speak"]);
    expect(lastSpeak().text).toBe("화면 공유가 끊겼습니다");
    finish();
    expect(lastSpeak().text).toBe("버프");
  });

  it("반복 알림은 clear 전까지 간격마다 반복한다", () => {
    am.raise({ key: "stop", priority: 2, text: "사냥이 멈췄습니다", repeatSec: 5 });
    run(16000);
    // 0, 5, 10, 15초
    expect(spoken().filter((t) => t === "사냥이 멈췄습니다")).toHaveLength(4);
    am.clear("stop");
    run(20000);
    expect(spoken()).toHaveLength(4);
  });

  it("이미 활성인 반복 알림을 다시 raise해도 곧바로 또 말하지 않는다", () => {
    am.raise({ key: "rune", priority: 3, text: "룬이 생성되었습니다", repeatSec: 15 });
    run(2000);
    am.raise({ key: "rune", priority: 3, text: "룬이 생성되었습니다", repeatSec: 15 });
    run(2000);
    expect(spoken()).toHaveLength(1);
  });

  it("확인을 누르면 반복이 멈추고, clear 후 다시 생기면 다시 울린다", () => {
    am.raise({ key: "rune", priority: 3, text: "룬", repeatSec: 3 });
    run(1000);
    am.ack();
    run(10000);
    expect(spoken()).toEqual(["룬"]);
    expect(am.snapshot()[0].acked).toBe(true);
    am.clear("rune");
    am.raise({ key: "rune", priority: 3, text: "룬", repeatSec: 3 });
    expect(spoken()).toEqual(["룬", "룬"]);
  });

  it("음소거는 P2 이하만 끄고 P0·P1은 계속 말한다. 시간이 지나면 풀린다", () => {
    am.raise({ key: "stop", priority: 2, text: "사냥이 멈췄습니다", repeatSec: 5 });
    run(1000);
    am.mute(5);
    am.raise({ key: "janus", priority: 4, text: "야누스" });
    am.raise({ key: "health:frozen", priority: 1, text: "게임 화면이 멈췄습니다", repeatSec: 10 });
    run(60_000);
    const s = spoken();
    expect(s.filter((t) => t === "사냥이 멈췄습니다")).toHaveLength(1);
    expect(s).not.toContain("야누스");
    expect(s.filter((t) => t === "게임 화면이 멈췄습니다").length).toBeGreaterThanOrEqual(6);
    am.clear("health:frozen");
    run(5 * 60_000);
    expect(spoken().filter((t) => t === "사냥이 멈췄습니다").length).toBeGreaterThan(1);
  });

  it("P0(거짓말 탐지기)이 활성인 동안 다른 음성은 나오지 않는다", () => {
    am.raise({ key: "stop", priority: 2, text: "사냥이 멈췄습니다", repeatSec: 5 });
    am.raise({ key: "lie", priority: 0, text: "거짓말 탐지기! 거짓말 탐지기!", repeatSec: 3 });
    expect(lastSpeak().text).toBe("거짓말 탐지기! 거짓말 탐지기!");
    run(12000);
    expect(spoken().slice(1).every((t) => t.startsWith("거짓말"))).toBe(true);
    am.clear("lie");
    run(6000);
    expect(spoken()).toContain("사냥이 멈췄습니다");
  });

  it("오래 기다린 1회 알림은 버린다", () => {
    am.raise({ key: "lie", priority: 0, text: "거짓말", repeatSec: 3 });
    am.raise({ key: "janus", priority: 4, text: "야누스" });
    run(20000);
    am.clear("lie");
    run(3000);
    expect(spoken()).not.toContain("야누스");
  });

  it("TTS가 끝 신호를 안 줘도 타임아웃 뒤 다음 알림으로 넘어간다", () => {
    am.raise({ key: "a", priority: 4, text: "A" });
    am.raise({ key: "b", priority: 5, text: "B" });
    clock.advance(SPEECH_TIMEOUT_MS + 1);
    am.tick();
    expect(spoken()).toEqual(["A", "B"]);
  });
});
