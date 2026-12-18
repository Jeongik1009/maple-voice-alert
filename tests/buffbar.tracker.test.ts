import { describe, it, expect } from "vitest";
import { FakeClock } from "../src/core/clock";
import { BuffTracker, GONE_MS, type Observation } from "../src/detectors/buffbar/tracker";
import { BuffAlerter } from "../src/detectors/buffbar/buffAlerts";
import { DEFAULT_SETTINGS, type Settings } from "../src/storage/settings";
import { findCells, cellInner } from "../src/detectors/buffbar/parser";
import { readCell } from "../src/detectors/buffbar/number";
import type { BuffClass } from "../src/detectors/buffbar/matcher";
import { loadWithBuffRoi, CELL_CLASS, type FixtureKey } from "./helpers/buffbar";

const sec = (cls: BuffClass, s: number): Observation => {
  const text = s >= 60 ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}` : String(s);
  return { cls, reading: { sec: s, precision: "second", text } };
};
const min = (cls: BuffClass, m: number): Observation => ({ cls, reading: { min: m, precision: "minute", text: String(m) } });
const hidden = (cls: BuffClass): Observation => ({ cls, reading: null });

/** 실제 게임처럼 500ms마다 정수(올림) 표시값을 넣는다 */
function run(tr: BuffTracker, clock: FakeClock, cls: BuffClass, from: number, seconds: number, step = 500) {
  const start = clock.now();
  let st = tr.update([sec(cls, from)]);
  for (let t = step; t <= seconds * 1000; t += step) {
    clock.t = start + t;
    st = tr.update([sec(cls, Math.ceil(from - t / 1000))]);
  }
  return st;
}

describe("BuffTracker", () => {
  it("처음 본 값은 한 번 더 맞아야 확정, 이후 예측이 시간에 맞게 줄어든다", () => {
    const c = new FakeClock(0);
    const tr = new BuffTracker(c);
    expect(tr.update([sec("SOL_JANUS", 81)])[0]).toMatchObject({ confirmed: false, remainingSec: 81 });
    c.t = 500;
    expect(tr.update([sec("SOL_JANUS", 81)])[0].confirmed).toBe(true);
    const st = run(tr, c, "SOL_JANUS", 81, 20);
    expect(st[0].remainingSec).toBeGreaterThan(60.4);
    expect(st[0].remainingSec).toBeLessThan(62.6);
  });

  it("튀는 오독 한 번은 무시한다", () => {
    const c = new FakeClock(0);
    const tr = new BuffTracker(c);
    run(tr, c, "ERDA_FOUNTAIN", 43, 3);
    c.t += 500;
    const g = tr.states()[0].generation;
    const st = tr.update([sec("ERDA_FOUNTAIN", 13)])[0]; // 43→13 같은 오독
    expect(st.remainingSec).toBeGreaterThan(38);
    expect(st.generation).toBe(g);
    c.t += 500;
    expect(tr.update([sec("ERDA_FOUNTAIN", 39)])[0].remainingSec).toBeGreaterThan(38);
  });

  it("숫자가 가려져도 아이콘이 보이면 예측으로 이어 가고, 5초 넘게 안 보이면 끝낸다", () => {
    const c = new FakeClock(0);
    const tr = new BuffTracker(c);
    run(tr, c, "SOL_JANUS", 30, 2);
    for (let i = 0; i < 8; i++) {
      c.t += 500;
      tr.update([hidden("SOL_JANUS")]);
    }
    expect(tr.states()[0].remainingSec).toBeCloseTo(24, 0);
    c.t += GONE_MS - 100;
    expect(tr.update([]).length).toBe(1); // 잠깐 사라짐: 이어 감
    c.t += 200;
    expect(tr.update([]).length).toBe(0);
  });

  it("갱신(값이 크게 늘어남)은 두 번 확인 후 생애 번호를 바꾼다", () => {
    const c = new FakeClock(0);
    const tr = new BuffTracker(c);
    run(tr, c, "SOL_JANUS", 12, 4);
    const g = tr.states()[0].generation;
    c.t += 500;
    expect(tr.update([sec("SOL_JANUS", 120)])[0].generation).toBe(g);
    c.t += 500;
    const st = tr.update([sec("SOL_JANUS", 120)])[0];
    expect(st.generation).not.toBe(g);
    expect(st.remainingSec).toBe(120);
  });

  it("화면이 멈춰 같은 숫자만 보이면 갱신으로 보지 않는다", () => {
    const c = new FakeClock(0);
    const tr = new BuffTracker(c);
    run(tr, c, "SOL_JANUS", 81, 1);
    const g = tr.states()[0].generation;
    for (let i = 0; i < 40; i++) {
      c.t += 500;
      tr.update([sec("SOL_JANUS", 80)]);
    }
    expect(tr.states()[0].generation).toBe(g);
  });

  it("분 단위 → 초 단위로 자연스럽게 넘어간다", () => {
    const c = new FakeClock(0);
    const tr = new BuffTracker(c);
    tr.update([min("WEALTH_POTION", 10)]);
    c.t = 500;
    let st = tr.update([min("WEALTH_POTION", 10)])[0];
    expect(st).toMatchObject({ precision: "minute", remainingSec: 600, confirmed: true });
    const g = st.generation;
    c.t = 1000;
    st = tr.update([sec("WEALTH_POTION", 599)])[0];
    expect(st).toMatchObject({ precision: "second", remainingSec: 599, generation: g });
  });

  it("분 단위 값이 줄면 받고, 늘면(새로 먹음) 갱신", () => {
    const c = new FakeClock(0);
    const tr = new BuffTracker(c);
    tr.update([min("WEALTH_POTION", 65)]);
    c.t = 500;
    const g = tr.update([min("WEALTH_POTION", 65)])[0].generation;
    c.t = 1000;
    expect(tr.update([min("WEALTH_POTION", 64)])[0]).toMatchObject({ remainingSec: 3840, generation: g });
    c.t = 1500;
    tr.update([min("WEALTH_POTION", 120)]);
    c.t = 2000;
    expect(tr.update([min("WEALTH_POTION", 120)])[0].generation).not.toBe(g);
  });
});

describe("fixture 02 → 03 (약 6초 차이) 이어 가기", () => {
  async function observe(k: FixtureKey) {
    const { img, roi } = await loadWithBuffRoi(k);
    const cells = findCells(img, roi);
    return Object.entries(CELL_CLASS[k]).map(([i, cls]) => ({ cls: cls as BuffClass, reading: readCell(cellInner(img, cells[+i])) }));
  }

  it("같은 생애로 이어지고 03의 값으로 맞춰진다", async () => {
    const o2 = await observe("f02");
    const o3 = await observe("f03");
    const c = new FakeClock(0);
    const tr = new BuffTracker(c);
    tr.update(o2);
    c.t = 500;
    const s2 = tr.update(o2);
    // 02 화면이 6초 동안 떠 있었다고 치지 않고, 바로 6초 뒤 03을 본다(두 번 확인)
    c.t = 6500;
    tr.update(o3);
    c.t = 7000;
    const s3 = tr.update(o3);
    const by = (s: typeof s2) => Object.fromEntries(s.map((t) => [t.cls, t]));
    const a = by(s2);
    const b = by(s3);
    for (const cls of ["SOL_JANUS", "ERDA_FOUNTAIN", "EXP_COUPON_3X", "WEALTH_POTION"]) expect(b[cls].generation).toBe(a[cls].generation);
    expect(Math.round(b.SOL_JANUS.remainingSec)).toBeGreaterThanOrEqual(74);
    expect(Math.round(b.SOL_JANUS.remainingSec)).toBeLessThanOrEqual(76);
    expect(b.WEALTH_POTION).toMatchObject({ precision: "minute", remainingSec: 3840 });
  });
});

describe("BuffAlerter", () => {
  const S = (p: Partial<Settings> = {}): Settings => ({ ...DEFAULT_SETTINGS, ...p, enabled: { ...DEFAULT_SETTINGS.enabled, ...(p.enabled ?? {}) } });

  it("스킬: N초 이하가 되면 생애당 1회, 갱신 뒤 다시 1회", () => {
    const c = new FakeClock(0);
    const tr = new BuffTracker(c);
    const al = new BuffAlerter();
    const said: string[] = [];
    let atSec = -1;
    tr.update([sec("SOL_JANUS", 20)]);
    for (let t = 500; t <= 19000; t += 500) {
      c.t = t;
      const st = tr.update([sec("SOL_JANUS", Math.ceil(20 - t / 1000))]);
      for (const a of al.evaluate(st, S({ janusLeadSec: 10 }))) {
        said.push(a.text);
        if (atSec < 0) atSec = t / 1000;
        expect(a.priority).toBe(4);
      }
    }
    expect(said).toEqual(["솔 야누스 10초 남았습니다"]);
    expect(Math.abs(atSec - 10)).toBeLessThanOrEqual(2); // 수용 기준: N초 ±2초
    // 갱신
    c.t += 500;
    tr.update([sec("SOL_JANUS", 120)]);
    for (let t = 500; t <= 115000; t += 500) {
      c.t += 500;
      const st = tr.update([sec("SOL_JANUS", Math.ceil(120 - t / 1000))]);
      for (const a of al.evaluate(st, S({ janusLeadSec: 10 }))) said.push(a.text);
    }
    expect(said.length).toBe(2);
  });

  it("버프: W초 안에 끝나는 것들을 묶어 한 번만 말한다", () => {
    const c = new FakeClock(0);
    const tr = new BuffTracker(c);
    const al = new BuffAlerter();
    const said: string[] = [];
    const frame = (t: number) => [sec("EXP_COUPON_4X", Math.ceil(40 - t)), sec("WEALTH_POTION", Math.ceil(50 - t)), sec("SMALL_WEALTH_POTION", Math.ceil(200 - t))];
    for (let t = 0; t <= 39; t += 0.5) {
      c.t = t * 1000;
      for (const a of al.evaluate(tr.update(frame(t)), S({ couponLeadSec: 30, potionLeadSec: 30, clusterWindowSec: 20 }))) {
        said.push(`${t}:${a.text}`);
        expect(a.priority).toBe(5);
      }
    }
    expect(said).toEqual(["10:경험치 4배 쿠폰, 재물 획득의 비약 곧 종료됩니다"]);
  });

  it("꺼진 종류·미확정·분 단위는 알리지 않는다", () => {
    const al = new BuffAlerter();
    const base = { generation: 1, confirmed: true, visible: true, text: "" };
    expect(al.evaluate([{ ...base, cls: "SOL_JANUS", remainingSec: 5, precision: "second" }], S({ enabled: { janus: false } as Settings["enabled"] }))).toEqual([]);
    expect(al.evaluate([{ ...base, cls: "SOL_JANUS", remainingSec: 5, precision: "second", confirmed: false }], S())).toEqual([]);
    expect(al.evaluate([{ ...base, cls: "WEALTH_POTION", remainingSec: 600, precision: "minute" }], S({ potionLeadSec: 599 }))).toEqual([]);
    expect(al.evaluate([{ ...base, cls: "SOL_JANUS", remainingSec: 5, precision: "second" }], S())).toHaveLength(1);
  });
});

describe("추적 사건 기록(진단용)", () => {
  it("처음 봄 → 확정 → 오독 거름 → 갱신 → 끝", () => {
    const c = new FakeClock(0);
    const tr = new BuffTracker(c);
    tr.update([sec("SOL_JANUS", 20)]);
    c.t = 500;
    tr.update([sec("SOL_JANUS", 20)]);
    c.t = 1000;
    tr.update([sec("SOL_JANUS", 5)]);
    c.t = 1500;
    tr.update([sec("SOL_JANUS", 120)]);
    c.t = 2000;
    tr.update([sec("SOL_JANUS", 120)]);
    c.t = 8000;
    tr.update([]);
    expect(tr.drainEvents().map((e) => e.type)).toEqual(["seen", "confirmed", "reject", "reject", "renew", "end"]);
    expect(tr.drainEvents()).toEqual([]);
  });
});
