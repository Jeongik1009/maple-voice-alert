/** 시간 소스. 실제로는 performance.now(), 테스트에서는 FakeClock을 넣는다. 단위는 ms. */
export interface Clock {
  now(): number;
}

export const realClock: Clock = { now: () => performance.now() };

export class FakeClock implements Clock {
  constructor(public t = 0) {}
  now() {
    return this.t;
  }
  advance(ms: number) {
    this.t += ms;
    return this.t;
  }
}
