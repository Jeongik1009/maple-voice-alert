import { DEFAULT_MODEL, MAX_THRESHOLD, MIN_THRESHOLD, type DamageModel } from "../detectors/huntingStop/damage";
import type { KV } from "./settings";

/** 데미지 스킨 보정값(FR-6.3). 작은 JSON이라 localStorage에 둔다. */
export const DAMAGE_MODEL_KEY = "mva.damageModel";

/** 저장된 값을 검사해 돌려준다. 없거나 이상하면 null(= 기본값). */
export function loadDamageModel(kv: KV): DamageModel | null {
  try {
    const raw = JSON.parse(kv.getItem(DAMAGE_MODEL_KEY) ?? "null") as Partial<DamageModel> | null;
    if (!raw || typeof raw !== "object") return null;
    const th = Number(raw.threshold);
    if (!Number.isFinite(th) || th <= 0 || th > 100_000) return null;
    const hues = Array.isArray(raw.hues) && raw.hues.length === 12 ? raw.hues.map(Boolean) : undefined;
    const at = Number(raw.calibratedAt);
    // 예전 판(M2.1)의 보정값은 500~1200이라 실제 락 잡음에 속는다. 색 보정은 살리고 기준만 범위 안으로 올린다.
    const threshold = Math.round(Math.min(MAX_THRESHOLD, Math.max(MIN_THRESHOLD, th)));
    return { ...DEFAULT_MODEL, threshold, hues, calibratedAt: Number.isFinite(at) ? at : Date.now() };
  } catch {
    return null;
  }
}

export function saveDamageModel(kv: KV & { removeItem?(k: string): void }, m: DamageModel | null) {
  if (m) kv.setItem(DAMAGE_MODEL_KEY, JSON.stringify({ threshold: m.threshold, hues: m.hues, calibratedAt: m.calibratedAt }));
  else if (kv.removeItem) kv.removeItem(DAMAGE_MODEL_KEY);
  else kv.setItem(DAMAGE_MODEL_KEY, "null");
}
