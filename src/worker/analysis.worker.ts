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
import { playArea } from "../detectors/huntingStop/playArea";
import {
  DEFAULT_MODEL,
  addNewStrokeColors,
  newStrokeCount,
  newStrokePoints,
  strokeMask,
  type DamageModel,
  type StrokeMask,
} from "../detectors/huntingStop/damage";
import { EXP_MIN_CHANGED, expDiff, expRect, expSignature, type ExpSignature } from "../detectors/huntingStop/exp";
import { HuntingStopMachine, type HuntEvent } from "../detectors/huntingStop/stopMachine";
import { CALIBRATE_MS, DamageCalibrator } from "../detectors/huntingStop/calibrate";
import { DetectorScheduler, IntervalStats } from "./DetectorScheduler";
import type {
  BuffLogEntry,
  BuffStatus,
  CalibStatus,
  DebugCell,
  DebugHunt,
  DiagReport,
  FromWorker,
  HuntLogEntry,
  HuntStatus,
  SessionState,
  StatusSnapshot,
  ToWorker,
} from "./protocol";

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
const ALERT_SHOTS_MAX = 18;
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

// 사냥 멈춤(FR-6): 4Hz. 판정 영역(게임 영역에서 위·아래 UI를 뺀 곳)과 EXP 줄을 한 번에 읽는다.
const hunt = new HuntingStopMachine(realClock);
let damageModel: DamageModel = DEFAULT_MODEL;
let prevStroke: StrokeMask | null = null;
let prevExp: ExpSignature | null = null;
let lastDamage = 0;
let huntDebug: DebugHunt | null = null;
let calibrator: DamageCalibrator | null = null;
let calibResult: CalibStatus["result"] = null;
const huntLog: HuntLogEntry[] = [];
const HUNT_LOG_MAX = 4000;
/** 1초 요약 */
let huntSec = { start: 0, dmg: 0, exp: false, expN: 0 };
/** 직전 판정의 무활동 초 */
let idleBefore = 0;
let expShots = 0;
const EXP_SHOTS_MAX = 6;
/** 사냥 멈춤 판정 전에 화면이 이만큼 안 바뀌었으면 '화면 멈춤' 쪽으로 넘긴다 */
const STILL_BLOCK_MS = 2000;
let huntCanvas = new OffscreenCanvas(1, 1);
let huntCtx = huntCanvas.getContext("2d", { willReadFrequently: true })!;

function logHunt(e: Omit<HuntLogEntry, "wall" | "atMs">) {
  huntLog.push({ wall: Date.now(), atMs: Math.round(now() - startedAt), ...e });
  if (huntLog.length > HUNT_LOG_MAX) huntLog.shift();
}

const huntWanted = () => session !== "idle" && settings.enabled.stop;

function resetHuntFrames() {
  prevStroke = null;
  prevExp = null;
  huntDebug = null;
}

function eventText(e: HuntEvent) {
  switch (e.type) {
    case "armed":
      return e.reason === "activity" ? "판정 시작(첫 활동)" : "판정 시작(60초 경과)";
    case "stopped":
      return `멈춤 ${e.idleSec}초`;
    case "resumed":
      return `다시 활동(${e.by === "damage" ? "데미지" : "EXP"}, ${e.after}초 만에)`;
    case "paused":
      return "판정 잠시 멈춤(화면 이상)";
    case "unpaused":
      return "판정 다시 시작";
    case "gap":
      return `판정이 ${(e.ms / 1000).toFixed(1)}초 끊김 → 처음부터 다시 셈`;
  }
}

scheduler.register("hunting", 4, ({ f, t }) => {
  const L = tracker.layout;
  const rois = tracker.rois;
  if (!L || !rois || layoutLost || (!huntWanted() && !calibrator && !debugOn)) {
    resetHuntFrames();
    return;
  }
  const pa = playArea(L, rois);
  const er = expRect(L);
  const band = {
    left: Math.min(pa.area.left, er.left),
    top: pa.area.top,
    right: Math.max(pa.area.right, er.right),
    bottom: Math.max(pa.area.bottom, er.bottom),
  };
  const w = band.right - band.left;
  const h = band.bottom - band.top;
  if (w < 100 || h < 100) return;
  if (huntCanvas.width !== w || huntCanvas.height !== h) {
    huntCanvas = new OffscreenCanvas(w, h);
    huntCtx = huntCanvas.getContext("2d", { willReadFrequently: true })!;
    resetHuntFrames();
  }
  huntCtx.drawImage(f, band.left, band.top, w, h, 0, 0, w, h);
  const img = huntCtx.getImageData(0, 0, w, h);
  const off = (r: { left: number; top: number; right: number; bottom: number }) => ({
    left: r.left - band.left,
    top: r.top - band.top,
    right: r.right - band.left,
    bottom: r.bottom - band.top,
  });
  const cur = strokeMask(img, off(pa.area), damageModel, pa.excludes.map(off));
  const score = newStrokeCount(cur, prevStroke);
  // 첫 판정(비교할 직전 프레임 없음)은 데미지로 치지 않는다
  const damage = prevStroke !== null && score >= damageModel.threshold;
  const sig = expSignature(img, er, { x: band.left, y: band.top });
  const expN = prevExp ? expDiff(prevExp, sig) : -1;
  const exp = expN >= EXP_MIN_CHANGED;
  if (calibrator) {
    // 보정은 기본 모델(모든 색)로 센다
    const base = damageModel === DEFAULT_MODEL ? cur : strokeMask(img, off(pa.area), DEFAULT_MODEL, pa.excludes.map(off));
    if (calibPrev) {
      calibrator.add(newStrokeCount(base, calibPrev));
      addNewStrokeColors(img, base, calibPrev, calibrator.hist);
    }
    calibPrev = base;
    if (calibrator.done(t)) finishCalibration();
  }
  if (debugOn) {
    const pts = newStrokePoints(cur, prevStroke, 600);
    for (let i = 0; i < pts.length; i += 2) {
      pts[i] += band.left;
      pts[i + 1] += band.top;
    }
    huntDebug = { area: pa.area, excludes: pa.excludes, exp: er, points: pts };
  }
  prevStroke = cur;
  prevExp = sig;
  lastDamage = score;

  if (!huntWanted()) return;
  const still = health ? health.stillMs(t) >= STILL_BLOCK_MS : false;
  const res = hunt.update({ damage, exp, blocked: session !== "running" || still }, settings.stopThresholdSec);
  for (const e of res.events) logHunt({ type: "event", state: res.snap.state, text: eventText(e) });
  if (res.alert === "raise") {
    alerts.raise({ key: "stop", priority: P2, text: STOP_TEXT, repeatSec: settings.stopRepeatSec, clips: ["stop"] });
    logHunt({ type: "alert", state: "stopped", idle: Math.round(res.snap.idleSec * 10) / 10, text: STOP_TEXT });
    shootHunt(w, h, STOP_TEXT);
  } else if (res.alert === "clear") alerts.clear("stop");
  // 데미지 없이 EXP만 바뀐 순간(무활동이 2초 넘게 이어지던 중)은 EXP 영역 그림을 남긴다. 락 중 EXP가 왜 바뀌는지 보려는 것.
  if (exp && !damage && idleBefore >= 2 && expShots < EXP_SHOTS_MAX) {
    expShots++;
    shootExp(er, band, expN);
  }
  idleBefore = res.snap.idleSec;
  // 1초 요약
  if (t - huntSec.start >= 1000) {
    if (huntSec.start > 0)
      logHunt({
        type: "sec",
        state: res.snap.state,
        dmg: huntSec.dmg,
        exp: huntSec.exp,
        expN: huntSec.expN,
        idle: Math.round(res.snap.idleSec * 10) / 10,
      });
    huntSec = { start: t, dmg: 0, exp: false, expN: 0 };
  }
  huntSec.dmg = Math.max(huntSec.dmg, score);
  huntSec.exp ||= exp;
  huntSec.expN = Math.max(huntSec.expN, expN);
});
let calibPrev: StrokeMask | null = null;
const STOP_TEXT = "사냥이 멈췄습니다";
const P2: Priority = 2;

/** 멈춤 알림 순간의 판정 영역(절반 크기)을 진단 리포트에 남긴다 */
function shootHunt(w: number, h: number, text: string) {
  const c = new OffscreenCanvas(Math.round(w / 2), Math.round(h / 2));
  c.getContext("2d")!.drawImage(huntCanvas, 0, 0, c.width, c.height);
  const wall = Date.now();
  c.convertToBlob({ type: "image/png" }).then((png) => {
    alertShots.push({ wall, text, png });
    if (alertShots.length > ALERT_SHOTS_MAX) alertShots.shift();
  });
}

/** EXP 영역(위아래 여유 포함, 원래 크기)을 진단 리포트에 남긴다 */
function shootExp(er: { left: number; top: number; right: number; bottom: number }, band: { left: number; top: number }, n: number) {
  const pad = 20;
  const x = Math.max(0, er.left - band.left - pad);
  const y = Math.max(0, er.top - band.top - pad);
  const w = Math.min(huntCanvas.width - x, er.right - er.left + 2 * pad);
  const h = Math.min(huntCanvas.height - y, er.bottom - er.top + 2 * pad);
  if (w <= 0 || h <= 0) return;
  const c = new OffscreenCanvas(w, h);
  c.getContext("2d")!.drawImage(huntCanvas, x, y, w, h, 0, 0, w, h);
  const wall = Date.now();
  logHunt({ type: "event", state: hunt.current, text: `데미지 없이 EXP 영역 변화(${n}칸)` });
  c.convertToBlob({ type: "image/png" }).then((png) => {
    alertShots.push({ wall, text: `EXP 영역 변화(${n}칸)`, png });
    if (alertShots.length > ALERT_SHOTS_MAX) alertShots.shift();
  });
}

function startCalibration(durationMs = CALIBRATE_MS) {
  calibrator = new DamageCalibrator(now(), durationMs);
  calibPrev = null;
  calibResult = null;
  logHunt({ type: "calib", text: "보정 시작" });
}

function finishCalibration() {
  if (!calibrator) return;
  const r = calibrator.finish(Date.now());
  calibrator = null;
  calibPrev = null;
  calibResult = { ...r, at: Date.now() };
  logHunt({ type: "calib", text: `${r.message} (판정 ${r.samples}회, 기준 ${r.model?.threshold ?? "-"})` });
  if (r.ok && r.model) {
    damageModel = r.model;
    resetHuntFrames();
  }
  post({ t: "calibrated", result: r });
}

function huntStatus(t: number): HuntStatus | null {
  if (!huntWanted() || hunt.current === "off") return null;
  const s = hunt.snapshot(t);
  return {
    state: s.state,
    active: session === "running" && s.state !== "paused",
    idleSec: Math.round(s.idleSec * 10) / 10,
    sinceActivitySec: s.sinceActivitySec === null ? null : Math.round(s.sinceActivitySec * 10) / 10,
    lastActivity: s.lastActivity,
    damage: lastDamage,
    threshold: damageModel.threshold,
    longestGapSec: Math.round(s.longestGapSec * 10) / 10,
    calibrated: damageModel.calibratedAt !== undefined,
  };
}

function calibStatus(t: number): CalibStatus {
  return { running: !!calibrator, progress: calibrator ? Math.round(calibrator.progress(t) * 100) / 100 : 0, result: calibResult };
}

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
          { t: "debugFrame", bmp, frameW: w, frameH: h, layout: tracker.layout, rois: tracker.rois, cells: buffCells, hunt: huntDebug },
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
  resetHuntFrames();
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
  if (settings.enabled.stop) hunt.start();
  resetHuntFrames();
  huntSec = { start: 0, dmg: 0, exp: false, expN: 0 };
  idleBefore = 0;
  expShots = 0;
  logHunt({ type: "session", text: "start" });
}

function stopSession() {
  logBuff({ type: "session", text: "stop" });
  logHunt({ type: "session", text: "stop" });
  hunt.stop();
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
    hunting: huntStatus(t),
    calib: calibStatus(t),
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
    huntLog,
    damageModel,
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
    case "settings": {
      const wasOn = settings.enabled.stop;
      settings = m.settings;
      // 세션 중에 사냥 멈춤을 켜거나 끄면 바로 반영한다
      if (session !== "idle" && wasOn !== settings.enabled.stop) {
        if (settings.enabled.stop) hunt.start();
        else if (hunt.stop() === "clear") alerts.clear("stop");
      }
      break;
    }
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
    case "damageModel":
      damageModel = m.model ?? DEFAULT_MODEL;
      resetHuntFrames();
      logHunt({ type: "calib", text: m.model ? `보정값 적용(기준 ${m.model.threshold})` : "기본값 사용" });
      break;
    case "calibrate":
      if (m.on) startCalibration(m.durationMs);
      else if (calibrator) {
        calibrator = null;
        calibPrev = null;
        logHunt({ type: "calib", text: "보정 취소" });
      }
      break;
    case "testAlert":
      alerts.raise({ key: "test", priority: 4, text: "테스트 알림입니다" });
      break;
  }
};
