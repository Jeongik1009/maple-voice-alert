import { ALT } from "../../alerts/clips";
import type { AlertSpec } from "../../alerts/AlertManager";
import type { AlertKind, Settings } from "../../storage/settings";
import { CLASS_NAME, type BuffClass } from "./matcher";
import type { TrackState } from "./tracker";

/** 분류 → 알림 종류(설정의 켜기·끄기, N초) */
export const KIND_OF: Record<BuffClass, AlertKind> = {
  SOL_JANUS: "janus",
  ERDA_FOUNTAIN: "fountain",
  EXP_COUPON_3X: "coupon",
  EXP_COUPON_4X: "coupon",
  WEALTH_POTION: "potion",
  SMALL_WEALTH_POTION: "potion",
};

export const SKILLS: readonly BuffClass[] = ["SOL_JANUS", "ERDA_FOUNTAIN"];
export const isSkill = (c: BuffClass) => SKILLS.includes(c);

export function leadSec(cls: BuffClass, s: Settings) {
  switch (KIND_OF[cls]) {
    case "janus":
      return s.janusLeadSec;
    case "fountain":
      return s.fountainLeadSec;
    case "coupon":
      return s.couponLeadSec;
    default:
      return s.potionLeadSec;
  }
}

/** 스킬 1회 알림은 늦게 말하면 의미가 없다(FR-8). 버프 묶음은 조금 더 기다려도 된다. */
export const SKILL_MAX_WAIT = 3;
export const BUFF_MAX_WAIT = 10;

/**
 * 스킬(FR-3)·버프 종료(FR-4) 알림 판정. 순수 로직: 추적 상태를 받아 올릴 알림을 돌려준다.
 * - 생애(generation)마다 1회. 갱신되면 다시 알린다.
 * - 초 단위 구간에서만 판정한다(분 단위는 10분 이상이라 N ≤ 599초에 닿지 않음).
 * - 버프는 N에 닿은 것이 하나라도 있으면, 예상 종료가 가장 빠른 것부터 W초 안에 끝나는 미알림 버프를 묶어 한 번에 말한다.
 */
export class BuffAlerter {
  /** 분류 → 이미 알린 생애 번호 */
  private done = new Map<BuffClass, number>();
  private seq = 0;

  evaluate(tracks: readonly TrackState[], s: Settings): AlertSpec[] {
    // 끝난 추적은 기록도 지운다
    const live = new Set(tracks.map((t) => t.cls));
    for (const c of [...this.done.keys()]) if (!live.has(c)) this.done.delete(c);

    const eligible = tracks.filter((t) => t.confirmed && s.enabled[KIND_OF[t.cls]] && this.done.get(t.cls) !== t.generation);
    const due = (t: TrackState) => t.precision === "second" && t.remainingSec > 0 && t.remainingSec <= leadSec(t.cls, s);
    const out: AlertSpec[] = [];

    for (const t of eligible.filter((t) => isSkill(t.cls) && due(t))) {
      this.done.set(t.cls, t.generation);
      out.push({
        key: `skill:${t.cls}`,
        priority: 4,
        text: `${CLASS_NAME[t.cls]} ${Math.max(1, Math.round(t.remainingSec))}초 남았습니다`,
        maxWaitSec: SKILL_MAX_WAIT,
        clips: [`skill:${t.cls}`],
      });
    }

    const buffs = eligible.filter((t) => !isSkill(t.cls));
    const trig = buffs.filter(due).sort((a, b) => a.remainingSec - b.remainingSec)[0];
    if (trig) {
      const group = buffs
        .filter((t) => t.remainingSec > 0 && t.remainingSec - trig.remainingSec <= s.clusterWindowSec)
        .sort((a, b) => a.remainingSec - b.remainingSec);
      for (const t of group) this.done.set(t.cls, t.generation);
      out.push({
        key: `buffs:${this.seq++}`,
        priority: 5,
        text: `${group.map((t) => CLASS_NAME[t.cls]).join(", ")} 곧 종료됩니다`,
        maxWaitSec: BUFF_MAX_WAIT,
        // 이름 조각을 모두 녹음해 두었으면 그걸로, 아니면 "버프 꺼져가요" 한 문장(기본 녹음)
        clips: [...group.map((t) => `name:${t.cls}`), "buffs:end", ALT, "buffs"],
      });
    }
    return out;
  }

  reset() {
    this.done.clear();
  }
}
