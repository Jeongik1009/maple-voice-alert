/// <reference lib="webworker" />
import { AlertManager, type Priority } from "../alerts/AlertManager";
import { realClock } from "../core/clock";
import type { Img } from "../core/image";
import { LayoutTracker } from "../capture/layout/LayoutTracker";
import {
  HASH_H,
  HASH_W,
  HEALTH_TEXT,
  HealthMonitor,
  summarizeSmall,
  type HealthIssue,
} from "../detectors/health/HealthMonitor";
import { KIND_OF } from "../detectors/buffbar/buffAlerts";
import { BuffBarEngine } from "../detectors/buffbar/engine";
import { DEFAULT_SETTINGS, type Settings } from "../storage/settings";
import { DetectorScheduler, IntervalStats } from "./DetectorScheduler";
import type { BuffLogEntry, BuffStatus, DebugCell, DiagReport, FromWorker, SessionState, StatusSnapshot, ToWorker } from "./protocol";

/**
 * 분석 Worker. 프레임 수신, Detector 실행, 알림 대기열을 모두 여기서 돌린다.
 * 메인 스레드는 화면 공유와 음성 재생·UI만 맡는다(가려진 탭의 타이머 지연을 피하기 위함).
 */

declare const self: DedicatedWorkerGlobalScope;
const post = (m: FromWorker, transfer: Transferable[] = []) => self.postMessage(m, transfer);

type FrameLike = VideoFrame | ImageBitmap;
const frameW = (f: FrameLike) => ("displayWidth" in f ? f.displayWidth : f.width);
const frameH = (f: FrameLike) => ("displayHeight" in f ? f.displayHeight : f.height);

const now = () => realClock.now();
const startedAt = now();

// ---------- 상태 ----------
let settings: Settings = DEFAULT_SETTINGS;
let session: SessionState = "idle";
let source: StatusSnapshot["source"] = "none";
let reader: ReadableStreamDefaultReader<VideoFrame> | null = null;
let health: HealthMonitor | null = null;
let lastHealthIssues: HealthIssue[] = [];
let layoutLost = false;
let forceCalibrate = true;
let debugOn = false;
let lastDebugAt = 0;
let hidden = false;
let hiddenSince: number | null = null;
let hiddenTotal = 0;
let curFrame: { w: number; h: number } | null = null;
let fpsCount = 0;
let fps = 0;
let fpsWindowStart = now();

const tracker = new LayoutTracker();
const alerts = new AlertManager(realClock);
alerts.addSink({ command: (cmd) => post({ t: "speech", cmd }) });

const buffbar = new BuffBarEngine(realClock);
let buffCells: DebugCell[] = [];
let buffbarActive = false;
/** 마지막으로 읽은 버프창 ROI(등록 화면의 "지금 화면에서 고르기"용) */
let lastBuffRoi: Img | null = null;
const buffLog: BuffLogEntry[] = [];
const alertShots: DiagReport["alertShots"] = [];
const BUFF_LOG_MAX = 600;
const ALERT_SHOTS_MAX = 12;
function logBuff(e: Omit<BuffLogEntry, "wall" | "atMs">) {
  buffLog.push({ wall: Date.now(), atMs: Math.round(now() - startedAt), ...e });
  if (buffLog.length > BUFF_LOG_MAX) buffLog.shift();
}

const tickStats = new IntervalStats();
const tickStatsHidden = new IntervalStats();
const frameStats = new IntervalStats();
const frameStatsHidden = new IntervalStats();
const frameSizes: DiagReport["frameSizes"] = [];
const layouts: DiagReport["layouts"] = [];
const healthLog: DiagReport["healthLog"] = [];

// ---------- 캔버스 ----------
const small = new OffscreenCanvas(HASH_W, HASH_H);
const smallCtx = small.getContext("2d", { willReadFrequently: true })!;
let full = new OffscreenCanvas(1, 1);
let fullCtx = full.getContext("2d", { willReadFrequently: true })!;

function readFull(f: FrameLike): Img {
  const w = frameW(f);
  const h = frameH(f);
  if (full.width !== w || full.height !== h) {
    full = new OffscreenCanvas(w, h);
    fullCtx = full.getContext("2d", { willReadFrequently: true })!;
  }
  fullCtx.drawImage(f, 0, 0, w, h);
  return fullCtx.getImageData(0, 0, w, h);
}

// ---------- Detector 등록 ----------
interface FrameCtx {
  f: FrameLike;
  t: number;
}

const scheduler = new DetectorScheduler<FrameCtx>(now);

// HealthMonitor: 가벼운 32×18 해시. 프레임마다 돌리되 최대 5Hz.
scheduler.register("health", 5, ({ f, t }) => {
  smallCtx.drawImage(f, 0, 0, HASH_W, HASH_H);
  const s = summarizeSmall(smallCtx.getImageData(0, 0, HASH_W, HASH_H));
  health?.onFrame(t, s);
});

// 게임 영역 검증·재보정: 0.5Hz(프레임 크기 변경·수동 요청 시 즉시)
function runLayout(f: FrameLike, t: number) {
  const img = readFull(f);
  const r = tracker.update(img);
  forceCalibrate = false;
  if (r.recalibrated && r.layout) {
    const { game, content, anchors } = r.layout;
    layouts.push({ atMs: Math.round(t - startedAt), game, content, anchors });
    if (layouts.length > 50) layouts.shift();
    post({ t: "log", msg: `게임 영역: ${JSON.stringify(game)}` });
  }
  layoutLost = r.lost;
  health?.setLayoutLost(r.lost);
}
scheduler.register("layout", 0.5, ({ f, t }) => runLayout(f, t));

// 버프창(FR-2~4): 4Hz, 버프창 ROI만 읽는다.
// [권장 변경] SPEC 권장 2Hz → 4Hz. 실제 게임에서 "파운틴 인식이 조금 늦다"는 피드백. 1회 약 13ms라 여유가 있고,
// 새 아이콘 확정(2번 일치)까지 최대 1초 → 0.5초로 줄어든다.
let roiCanvas = new OffscreenCanvas(1, 1);
let roiCtx = roiCanvas.getContext("2d", { willReadFrequently: true })!;
scheduler.register("buffbar", 4, ({ f }) => {
  const r = tracker.rois?.buffBar;
  if (!r || layoutLost) return;
  const w = r.right - r.left;
  const h = r.bottom - r.top;
  if (w < 40 || h < 40) return;
  if (roiCanvas.width !== w || roiCanvas.height !== h) {
    roiCanvas = new OffscreenCanvas(w, h);
    roiCtx = roiCanvas.getContext("2d", { willReadFrequently: true })!;
  }
  roiCtx.drawImage(f, r.left, r.top, w, h, 0, 0, w, h);
  const img = roiCtx.getImageData(0, 0, w, h);
  lastBuffRoi = img;
  const res = buffbar.process(img, { left: 0, top: 0, right: w, bottom: h }, settings, session === "running");
  buffbarActive = true;
  buffCells = res.cells.map((c) => ({
    x: c.x + r.left,
    y: c.y + r.top,
    w: c.w,
    h: c.h,
    cls: c.cls,
    text: c.reading?.text ?? null,
  }));
  for (const e of res.events) logBuff(e);
  if (res.alerts.length) {
    const tracks = res.tracks.map((b) => `${b.cls}=${b.remainingSec.toFixed(1)}${b.precision === "minute" ? "m" : "s"}`).join(" ");
    for (const a of res.alerts) {
      alerts.raise(a);
      logBuff({ type: "alert", text: a.text, tracks });
    }
    // 알림 순간의 버프창을 남겨 둔다(울린 시점의 실제 숫자 확인용)
    const text = res.alerts.map((a) => a.text).join(" / ");
    const wall = Date.now();
    roiCanvas.convertToBlob({ type: "image/png" }).then((png) => {
      alertShots.push({ wall, text, png });
      if (alertShots.length > ALERT_SHOTS_MAX) alertShots.shift();
    });
  }
});

// ---------- 프레임 처리 ----------
function onFrame(f: FrameLike) {
  const t = now();
  try {
    source = "live";
    fpsCount++;
    frameStats.add(t);
    if (hidden) frameStatsHidden.add(t);
    const w = frameW(f);
    const h = frameH(f);
    if (!curFrame || curFrame.w !== w || curFrame.h !== h) {
      curFrame = { w, h };
      frameSizes.push({ atMs: Math.round(t - startedAt), w, h });
      if (frameSizes.length > 50) frameSizes.shift();
      forceCalibrate = true;
    }
    const forced = forceCalibrate;
    if (forced) runLayout(f, t);
    scheduler.run({ f, t }, t, forced ? ["health"] : undefined);
    if (health) health.setLatency(scheduler.latencyLast);
    if (debugOn && t - lastDebugAt >= 1000) {
      lastDebugAt = t;
      const dw = Math.min(w, 960);
      createImageBitmap(f, { resizeWidth: dw, resizeHeight: Math.round((h * dw) / w) }).then((bmp) =>
        post(
          { t: "debugFrame", bmp, frameW: w, frameH: h, layout: tracker.layout, rois: tracker.rois, cells: buffCells },
          [bmp],
        ),
      );
    }
    if (pendingGrab.length) grab(f);
  } finally {
    f.close();
  }
}

const pendingGrab: { reqId: number; reason: string }[] = [];
function grab(f: FrameLike) {
  const reqs = pendingGrab.splice(0);
  const w = frameW(f);
  const h = frameH(f);
  const c = new OffscreenCanvas(w, h);
  c.getContext("2d")!.drawImage(f, 0, 0);
  c.convertToBlob({ type: "image/png" }).then((blob) => {
    for (const r of reqs) post({ t: "frame", reqId: r.reqId, reason: r.reason, blob, w, h });
  });
}

async function readLoop(r: ReadableStreamDefaultReader<VideoFrame>) {
  try {
    for (;;) {
      const { value, done } = await r.read();
      if (done) break;
      if (reader !== r) {
        value.close();
        break;
      }
      onFrame(value);
    }
  } catch (e) {
    post({ t: "log", msg: `프레임 읽기 오류: ${String(e)}` });
  }
  if (reader === r) sourceEnded();
}

function sourceEnded() {
  reader = null;
  // 프레임이 없으면 버프 남은 시간도 알 수 없다(멈춘 예측값을 보여 주지 않음)
  resetBuffs();
  lastBuffRoi = null;
  source = "ended";
  curFrame = null;
  health?.onTrackEnded();
}

// ---------- 세션·알림 ----------
const HEALTH_KEY: Record<HealthIssue, string> = {
  shareEnded: "health:share",
  noFrames: "health:frozen",
  frozen: "health:frozen",
  dark: "health:frozen",
  layoutLost: "health:layout",
};
const P1: Priority = 1;
const HEALTH_REPEAT_SEC = 10;

function resetBuffs() {
  buffbar.reset();
  buffCells = [];
}

function startSession() {
  alerts.clearAll();
  resetBuffs();
  logBuff({ type: "session", text: "start" });
  alerts.unmute();
  health = new HealthMonitor(now());
  if (source === "ended" || source === "none") health.onTrackEnded();
  lastHealthIssues = [];
  session = "waiting";
}

function stopSession() {
  logBuff({ type: "session", text: "stop" });
  alerts.clearAll();
  health = null;
  session = "idle";
}

function checkHealth(t: number) {
  if (!health) return;
  const st = health.check(t);
  const keys = new Set(st.issues.map((i) => HEALTH_KEY[i]));
  // 녹음 조각 이름은 알림 key와 같다(health:share / health:frozen / health:layout)
  for (const i of st.issues)
    alerts.raise({ key: HEALTH_KEY[i], priority: P1, text: HEALTH_TEXT[i], repeatSec: HEALTH_REPEAT_SEC, clips: [HEALTH_KEY[i]] });
  for (const k of new Set(Object.values(HEALTH_KEY))) if (!keys.has(k)) alerts.clear(k);
  if (st.issues.join() !== lastHealthIssues.join()) {
    healthLog.push({ atMs: Math.round(t - startedAt), issues: st.issues });
    if (healthLog.length > 200) healthLog.shift();
    lastHealthIssues = st.issues;
  }
  // 게임 영역을 찾고 화면이 정상이면 '판정 중'
  session = tracker.layout && st.issues.length === 0 ? "running" : "waiting";
}

// ---------- 주기 tick ----------
let lastStatusAt = 0;
setInterval(() => {
  const t = now();
  tickStats.add(t);
  if (hidden) tickStatsHidden.add(t);
  if (t - fpsWindowStart >= 1000) {
    fps = (fpsCount * 1000) / (t - fpsWindowStart);
    fpsCount = 0;
    fpsWindowStart = t;
  }
  checkHealth(t);
  alerts.tick();
  if (t - lastStatusAt >= 200) {
    lastStatusAt = t;
    post({ t: "status", s: snapshot(t) });
  }
}, 250);

function buffStatus(): BuffStatus[] {
  if (!tracker.layout || !buffbarActive || source !== "live") return [];
  return buffbar.tracker
    .states()
    // 처음 본 값도 바로 보여 준다(알림은 확정된 추적만)
    .filter((b) => settings.enabled[KIND_OF[b.cls]])
    .map((b) => ({ cls: b.cls, remainingSec: Math.round(b.remainingSec * 10) / 10, precision: b.precision, visible: b.visible }))
    .sort((a, b) => a.remainingSec - b.remainingSec);
}

function snapshot(t: number): StatusSnapshot {
  const st = health?.check(t);
  return {
    session,
    source,
    frameSize: curFrame,
    fps: Math.round(fps * 10) / 10,
    layout: tracker.layout ? (layoutLost ? "lost" : "ok") : "none",
    game: tracker.layout?.game ?? null,
    minimap: "준비 중",
    health: st?.issues ?? [],
    slow: st?.slow ?? false,
    latencyMs: Math.round(scheduler.latencyLast),
    alerts: alerts.snapshot(),
    mutedForMs: Math.max(0, alerts.mutedUntilMs - t),
    tick: tickStats.toJSON(),
    tickHidden: tickStatsHidden.toJSON(),
    hidden,
    hiddenForMs: hiddenSince !== null ? t - hiddenSince : 0,
    buffs: buffStatus(),
    templatesMissing: buffbar.missing(),
    buffbarActive,
  };
}

function diag(): DiagReport {
  const t = now();
  return {
    generatedAt: new Date().toISOString(),
    uptimeMs: Math.round(t - startedAt),
    frameSizes,
    layouts,
    tick: tickStats.toJSON(),
    tickHidden: tickStatsHidden.toJSON(),
    hiddenTotalMs: Math.round(hiddenTotal + (hiddenSince !== null ? t - hiddenSince : 0)),
    frameInterval: frameStats.toJSON(),
    frameIntervalHidden: frameStatsHidden.toJSON(),
    detectors: scheduler.stats(),
    latencyMaxMs: Math.round(scheduler.latencyMax),
    healthLog,
    buffLog,
    alertShots,
  };
}

// ---------- 메시지 ----------
self.onmessage = (e: MessageEvent<ToWorker>) => {
  const m = e.data;
  switch (m.t) {
    case "source": {
      const old = reader;
      reader = m.readable.getReader();
      old?.cancel().catch(() => {});
      source = "live";
      forceCalibrate = true;
      tracker.reset();
      resetBuffs();
      lastBuffRoi = null;
      if (health) health = new HealthMonitor(now());
      readLoop(reader);
      break;
    }
    case "bitmap":
      onFrame(m.bmp);
      break;
    case "sourceEnded":
      if (reader) reader.cancel().catch(() => {});
      sourceEnded();
      break;
    case "session":
      settings = m.settings;
      if (m.on) startSession();
      else stopSession();
      break;
    case "settings":
      settings = m.settings;
      break;
    case "ack":
      alerts.ack();
      break;
    case "mute":
      alerts.mute(settings.muteMinutes);
      break;
    case "unmute":
      alerts.unmute();
      break;
    case "speechEnded":
      alerts.speechEnded(m.id);
      break;
    case "visibility": {
      const t = now();
      if (m.hidden && !hidden) {
        hiddenSince = t;
        tickStatsHidden.restart();
        frameStatsHidden.restart();
      } else if (!m.hidden && hidden && hiddenSince !== null) {
        hiddenTotal += t - hiddenSince;
        hiddenSince = null;
      }
      hidden = m.hidden;
      break;
    }
    case "recalibrate":
      tracker.reset();
      forceCalibrate = true;
      break;
    case "debug":
      debugOn = m.on;
      lastDebugAt = 0;
      break;
    case "grabFrame":
      if (source !== "live") post({ t: "frame", reqId: m.reqId, reason: m.reason, blob: null, w: 0, h: 0 });
      else pendingGrab.push({ reqId: m.reqId, reason: m.reason });
      break;
    case "getDiag":
      post({ t: "diag", reqId: m.reqId, diag: diag() });
      break;
    case "templates":
      buffbar.setTemplates(m.list);
      logBuff({ type: "templates", text: m.list.map((x) => `${x.cls}${x.user ? "(내 견본)" : ""}`).join(" ") });
      break;
    case "listCells": {
      const img = lastBuffRoi;
      const cells = img
        ? buffbar.scan(img, { left: 0, top: 0, right: img.width, bottom: img.height }).map((c) => ({
            rgba: new Uint8ClampedArray(c.inner.data),
            cls: c.cls,
            best: c.best,
            score: Math.round(c.score * 100) / 100,
          }))
        : [];
      post({ t: "cells", reqId: m.reqId, cells }, cells.map((c) => c.rgba.buffer));
      break;
    }
    case "testAlert":
      alerts.raise({ key: "test", priority: 4, text: "테스트 알림입니다" });
      break;
  }
};
