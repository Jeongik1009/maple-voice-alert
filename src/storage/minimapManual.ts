import type { ManualMinimap } from "../detectors/minimap/tracker";
import type { KV } from "./settings";

/** 미니맵 직접 지정 영역(FR-5.1 예비 수단). 게임 영역 왼쪽 위 기준 오프셋이라 창 위치가 바뀌어도 그대로 쓴다. */
export const MINIMAP_MANUAL_KEY = "mva.minimapManual";

const MIN_SIDE = 20;
const MAX_SIDE = 800;

export function sanitizeManual(raw: unknown): ManualMinimap | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const [dx, dy, w, h] = [r.dx, r.dy, r.w, r.h].map((v) => Math.round(Number(v)));
  if (![dx, dy, w, h].every(Number.isFinite)) return null;
  if (dx < 0 || dy < 0 || dx > 2000 || dy > 2000) return null;
  if (w < MIN_SIDE || h < MIN_SIDE || w > MAX_SIDE || h > MAX_SIDE) return null;
  return { dx, dy, w, h };
}

export function loadMinimapManual(kv: KV): ManualMinimap | null {
  try {
    return sanitizeManual(JSON.parse(kv.getItem(MINIMAP_MANUAL_KEY) ?? "null"));
  } catch {
    return null;
  }
}

export function saveMinimapManual(kv: KV & { removeItem?(k: string): void }, m: ManualMinimap | null) {
  if (m) kv.setItem(MINIMAP_MANUAL_KEY, JSON.stringify(m));
  else if (kv.removeItem) kv.removeItem(MINIMAP_MANUAL_KEY);
  else kv.setItem(MINIMAP_MANUAL_KEY, "null");
}
