import type { ActiveAlert, SpeechCommand } from "../alerts/AlertManager";
import type { Rect } from "../core/image";
import type { Layout } from "../capture/layout/calibrate";
import type { Rois } from "../capture/layout/roi";
import type { HealthIssue } from "../detectors/health/HealthMonitor";
import type { Settings } from "../storage/settings";
import type { DetectorStats } from "./DetectorScheduler";

/** 메인 → Worker */
export type ToWorker =
  | { t: "source"; readable: ReadableStream<VideoFrame> }
  /** MediaStreamTrackProcessor가 없을 때의 대체 경로 */
  | { t: "bitmap"; bmp: ImageBitmap }
  | { t: "sourceEnded" }
  | { t: "session"; on: boolean; settings: Settings }
  | { t: "settings"; settings: Settings }
  | { t: "ack" }
  | { t: "mute" }
  | { t: "unmute" }
  | { t: "speechEnded"; id: number }
  | { t: "visibility"; hidden: boolean }
  | { t: "recalibrate" }
  | { t: "debug"; on: boolean }
  | { t: "grabFrame"; reason: string; reqId: number }
  | { t: "getDiag"; reqId: number }
  | { t: "testAlert" };

export interface TickStatsJSON {
  count: number;
  avgMs: number;
  maxMs: number;
  over1s: number;
}

export type SessionState = "idle" | "waiting" | "running";

export interface StatusSnapshot {
  session: SessionState;
  source: "none" | "live" | "ended";
  frameSize: { w: number; h: number } | null;
  fps: number;
  layout: "none" | "ok" | "lost";
  game: Rect | null;
  minimap: "준비 중";
  health: HealthIssue[];
  slow: boolean;
  latencyMs: number;
  alerts: ActiveAlert[];
  mutedForMs: number;
  tick: TickStatsJSON;
  tickHidden: TickStatsJSON;
  hidden: boolean;
  hiddenForMs: number;
}

export interface DiagReport {
  generatedAt: string;
  uptimeMs: number;
  frameSizes: { atMs: number; w: number; h: number }[];
  layouts: { atMs: number; game: Rect; content: Rect; anchors: Layout["anchors"] }[];
  tick: TickStatsJSON;
  tickHidden: TickStatsJSON;
  hiddenTotalMs: number;
  frameInterval: TickStatsJSON;
  frameIntervalHidden: TickStatsJSON;
  detectors: Record<string, DetectorStats>;
  latencyMaxMs: number;
  healthLog: { atMs: number; issues: HealthIssue[] }[];
}

/** Worker → 메인 */
export type FromWorker =
  | { t: "speech"; cmd: SpeechCommand }
  | { t: "status"; s: StatusSnapshot }
  | { t: "debugFrame"; bmp: ImageBitmap; frameW: number; frameH: number; layout: Layout | null; rois: Rois | null }
  | { t: "frame"; reqId: number; reason: string; blob: Blob | null; w: number; h: number }
  | { t: "diag"; reqId: number; diag: DiagReport }
  | { t: "log"; msg: string };
