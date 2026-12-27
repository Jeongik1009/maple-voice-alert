/// <reference lib="webworker" />
import { AlertManager, type Priority } from "../alerts/AlertManager";
import { realClock } from "../core/clock";
import type { Img, Rect } from "../core/image";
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
import { findMinimapInner, isMapMove, manualRect, MinimapTracker, type ManualMinimap, type MinimapEvent } from "../detectors/minimap/tracker";
import { findRunes } from "../detectors/rune/detect";
import { findLieDetector, type LieCandidate, type LieType } from "../detectors/lieDetector/detect";
import { LieMachine, type LieEvent } from "../detectors/lieDetector/lieMachine";
import { RuneMachine, type RuneEvent } from "../detectors/rune/runeMachine";
import { DetectorScheduler, IntervalStats } from "./DetectorScheduler";
import type {
  BuffLogEntry,
  BuffStatus,
  CalibStatus,
  DebugCell,
  DebugHunt,
  DebugRune,
  DebugLie,
  LieLogEntry,
  LieStatus,
  DiagReport,
  FromWorker,
  HuntLogEntry,
  HuntStatus,
  RuneLogEntry,
  RuneStatus,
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
const ALERT_SHOTS_MAX = 32;
/** 같은 문장 그림은 최근 몇 장만(2026-12-20 진단: 야누스 알림 그림 25장이 칸을 채워 탐지기 근소 탈락 그림이 밀려남) */
const SAME_SHOT_MAX = 4;
const isKeptShot = (text: string) => text.includes("탐지기") || text === STOP_TEXT;
/** 알림 순간 그림을 남긴다. 같은 문장은 SAME_SHOT_MAX장까지, 칸이 차면 탐지기·사냥 멈춤 그림이 아닌 가장 오래된 것부터 지운다. */
function keepShot(shot: DiagReport["alertShots"][number]) {
  alertShots.push(shot);
  const same = alertShots.filter((a) => a.text === shot.text);
  if (same.length > SAME_SHOT_MAX) alertShots.splice(alertShots.indexOf(same[0]), 1);
  if (alertShots.length > ALERT_SHOTS_MAX) {
    const i = alertShots.findIndex((a) => !isKeptShot(a.text));
    alertShots.splice(i >= 0 ? i : 0, 1);
  }
}
/** 세션 중 바뀐 설정값을 남긴다(알림이 그때의 기준에 맞게 울렸는지 진단에서 확인하려고) */
function logSettings(a: typeof settings, b: typeof settings) {
  const diff: string[] = [];
  for (const k of Object.keys(b) as (keyof typeof b)[]) {
    if (k === "enabled") {
      for (const e of Object.keys(b.enabled) as (keyof typeof b.enabled)[]) if (a.enabled[e] !== b.enabled[e]) diff.push(`${e} ${b.enabled[e] ? "켬" : "끔"}`);
    } else if (a[k] !== b[k]) diff.push(`${k} ${a[k]} → ${b[k]}`);
  }
  if (diff.length) logBuff({ type: "settings", text: diff.join(", ") });
}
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
    const tracks = res.tracks.map((b) => `${b.cls}=${b.precision === "minute" ? `${Math.round(b.remainingSec / 60)}m` : `${b.remainingSec.toFixed(1)}s`}`).join(" ");
    for (const a of res.alerts) {
      alerts.raise(a);
      logBuff({ type: "alert", text: a.text, tracks });
    }
    // 알림 순간의 버프창을 남겨 둔다(울린 시점의 실제 숫자 확인용)
    const text = res.alerts.map((a) => a.text).join(" / ");
    const wall = Date.now();
    roiCanvas.convertToBlob({ type: "image/png" }).then((png) => {
      keepShot({ wall, text, png });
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
  // 1초 요약부터 지운다. 멈춤 알림·상태 바뀜은 몇 시간 뒤 받은 진단서에도 남아야 한다.
  if (huntLog.length > HUNT_LOG_MAX) huntLog.splice(Math.max(0, huntLog.findIndex((x) => x.type === "sec")), 1);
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
  const pa = playArea(L, rois, liveMinimap);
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

// ---------- 룬(FR-5): 2Hz, 미니맵 탐색 범위만 읽는다 ----------
const minimap = new MinimapTracker(realClock);
const rune = new RuneMachine(realClock);
let manualMinimap: ManualMinimap | null = null;
/** 지금 쓰는 미니맵 안쪽 영역(사냥 멈춤 판정 영역에서도 뺀다) */
let liveMinimap: Rect | null = null;
let runeDebug: DebugRune | null = null;
let runeStatusCache: Omit<RuneStatus, "sinceSec" | "state"> = { minimap: "none", lost: false, hasManual: false };
let minimapAlerted = false;
const runeLog: RuneLogEntry[] = [];
const RUNE_LOG_MAX = 1000;
let nearShots = 0;
const NEAR_SHOTS_MAX = 6;
let lastNearLogAt = 0;
let mmCanvas = new OffscreenCanvas(1, 1);
let mmCtx = mmCanvas.getContext("2d", { willReadFrequently: true })!;
const RUNE_TEXT = "룬이 생성되었습니다";
const MINIMAP_TEXT = "미니맵을 찾지 못했습니다";
const P3: Priority = 3;

const runeWanted = () => session !== "idle" && settings.enabled.rune;
function logRune(e: Omit<RuneLogEntry, "wall" | "atMs">) {
  runeLog.push({ wall: Date.now(), atMs: Math.round(now() - startedAt), ...e });
  if (runeLog.length > RUNE_LOG_MAX) runeLog.shift();
}
const rectText = (r: Rect) => `${r.right - r.left}×${r.bottom - r.top} @(${r.left},${r.top})`;
function minimapEventText(e: MinimapEvent) {
  switch (e.type) {
    case "found":
      return `미니맵 찾음 ${rectText(e.rect)}`;
    case "changed":
      return `미니맵 바뀜(맵 이동) ${rectText(e.from)} → ${rectText(e.to)}`;
    case "lost":
      return "미니맵을 10초 넘게 못 찾음";
    case "manual":
      return `직접 지정한 영역 사용 ${rectText(e.rect)}`;
  }
}
function runeEventText(e: RuneEvent) {
  switch (e.type) {
    case "appeared":
      return "룬 생김(2번 연속 확인)";
    case "gone":
      return `룬 사라짐(${e.afterSec}초 동안 있었음)`;
    case "paused":
      return "판정 잠시 멈춤(화면 이상)";
    case "unpaused":
      return "판정 다시 시작";
  }
}
const offRect = <T extends Rect>(r: T, dx: number, dy: number): T => ({ ...r, left: r.left + dx, top: r.top + dy, right: r.right + dx, bottom: r.bottom + dy });

scheduler.register("rune", 2, ({ f }) => {
  const L = tracker.layout;
  const rois = tracker.rois;
  if (!L || !rois || layoutLost || (!runeWanted() && !huntWanted() && !debugOn)) {
    runeDebug = null;
    return;
  }
  const sr = rois.minimapSearch;
  const w = sr.right - sr.left;
  const h = sr.bottom - sr.top;
  if (w < 40 || h < 40) return;
  if (mmCanvas.width !== w || mmCanvas.height !== h) {
    mmCanvas = new OffscreenCanvas(w, h);
    mmCtx = mmCanvas.getContext("2d", { willReadFrequently: true })!;
  }
  mmCtx.drawImage(f, sr.left, sr.top, w, h, 0, 0, w, h);
  const img = mmCtx.getImageData(0, 0, w, h);
  const local = findMinimapInner(img, { left: 0, top: 0, right: w, bottom: h });
  const mm = minimap.update(local && offRect(local, sr.left, sr.top), manualRect(manualMinimap, L.game));
  liveMinimap = mm.inner;
  runeStatusCache = { minimap: mm.source, lost: mm.lost, hasManual: !!manualMinimap };
  for (const e of mm.events) logRune({ type: "minimap", text: minimapEventText(e), rect: "rect" in e ? e.rect : "to" in e ? e.to : undefined });
  // 크기가 달라져야 맵 이동으로 본다(창 크기·위치만 바뀌면 자리만 달라진다)
  if (huntWanted() && mm.events.some((e) => e.type === "changed" && isMapMove(e.from, e.to))) {
    if (hunt.mapChanged() === "clear") alerts.clear("stop");
    logHunt({ type: "event", state: hunt.current, text: "맵 이동 → 새 맵의 첫 활동부터 다시 판정" });
  }
  const hits = mm.inner ? findRunes(img, offRect(mm.inner, -sr.left, -sr.top)).map((x) => ({ ...x, cx: x.cx + sr.left, cy: x.cy + sr.top })) : [];
  const seen = hits.some((x) => x.ok);
  if (debugOn) runeDebug = { minimap: mm.inner, source: mm.source, hits: hits.map(({ cx, cy, ok }) => ({ cx, cy, ok })) };
  if (!runeWanted()) return;

  // 미니맵을 오래 못 찾으면 한 번 알린다(직접 지정 영역이 있으면 그걸 쓰므로 알리지 않음)
  const missing = mm.lost && mm.source === "none" && session === "running";
  if (missing && !minimapAlerted) {
    minimapAlerted = true;
    alerts.raise({ key: "minimap", priority: P3, text: MINIMAP_TEXT, clips: ["minimap"] });
    logRune({ type: "alert", text: MINIMAP_TEXT });
  } else if (!mm.lost && minimapAlerted) {
    minimapAlerted = false;
    alerts.clear("minimap");
  }

  const before = rune.current;
  const res = rune.update({ seen, blocked: session !== "running" });
  const hit = hits.find((x) => x.ok);
  if (hit && before === "none") logRune({ type: "seen", state: res.snap.state, text: "룬 보임", hit });
  for (const e of res.events) logRune({ type: "event", state: res.snap.state, text: runeEventText(e) });
  if (res.alert === "raise") {
    alerts.raise({ key: "rune", priority: P3, text: RUNE_TEXT, repeatSec: settings.runeRepeatSec, clips: ["rune"] });
    logRune({ type: "alert", state: "present", text: RUNE_TEXT, hit });
    if (mm.inner) shootMinimap(img, offRect(mm.inner, -sr.left, -sr.top), RUNE_TEXT);
  } else if (res.alert === "clear") alerts.clear("rune");
  // 근소 탈락(보라 덩어리가 꽤 큰데 룬은 아님): 기록하고 그림을 몇 장 남긴다
  const near = hits.find((x) => !x.ok && x.visible >= 0.4);
  const t = now();
  if (near && !seen && t - lastNearLogAt >= 2000) {
    lastNearLogAt = t;
    logRune({ type: "near", text: `룬 비슷한 것(탈락: ${near.reason})`, hit: near });
    if (nearShots < NEAR_SHOTS_MAX && mm.inner) {
      nearShots++;
      shootMinimap(img, offRect(mm.inner, -sr.left, -sr.top), `룬 비슷한 것(${near.reason}, ${Math.round(near.visible * 100)}%)`);
    }
  }
});

/** 미니맵 안쪽(둘레 4px 포함, 원래 크기) 그림을 진단 리포트에 남긴다 */
function shootMinimap(img: ImageData, r: Rect, text: string) {
  const x = Math.max(0, r.left - 4);
  const y = Math.max(0, r.top - 4);
  const w = Math.min(img.width - x, r.right - r.left + 8);
  const h = Math.min(img.height - y, r.bottom - r.top + 8);
  if (w <= 0 || h <= 0) return;
  const c = new OffscreenCanvas(w, h);
  c.getContext("2d")!.putImageData(img, -x, -y, x, y, w, h);
  const wall = Date.now();
  c.convertToBlob({ type: "image/png" }).then((png) => {
    keepShot({ wall, text, png });
  });
}

function runeStatus(t: number): RuneStatus | null {
  if (!runeWanted() || rune.current === "off") return null;
  const s = rune.snapshot(t);
  return { state: s.state, sinceSec: s.sinceSec, ...runeStatusCache };
}

// ---------- 거짓말 탐지기(FR-7): 1Hz, 게임 화면 전체를 1/2로 줄여 알려진 유형만 본다. 풀지 않는다. ----------
const lie = new LieMachine(realClock);
const lieLog: LieLogEntry[] = [];
const LIE_LOG_MAX = 1000;
let lieDebug: DebugLie | null = null;
let lieCanvas = new OffscreenCanvas(1, 1);
let lieCtx = lieCanvas.getContext("2d", { willReadFrequently: true })!;
let lieNearShots = 0;
const LIE_NEAR_SHOTS_MAX = 6;
/** 단서가 다 맞은 후보가 보였지만 아직 알리지 않은 순간의 게임 화면(놓친 탐지기 확인용): 세션당 6장, 30초 간격 */
const LIE_CAND_SHOTS_MAX = 6;
let lieCandShots = 0;
let lastLieCandShotAt = -Infinity;
let lastLieNearLogAt = 0;
let lastLieNearShotAt = -1e9;
let prevNear: LieCandidate[] = [];
const LIE_TEXT = "거짓말 탐지기! 거짓말 탐지기!";
const P0: Priority = 0;
const LIE_NAME: Record<LieType, string> = {
  COUNTDOWN_TEXT: "클릭형(노란 글씨·카운트다운)",
  TEXT_CAPTCHA: "한글 입력형",
  BLUE_CAPTCHA: "한글 입력형(파란 판)",
  SENTENCE: "문장 고르기",
  MUSHROOM: "비올레타 찾기",
  LD_WINDOW: "LIE DETECTOR 창",
};

const lieWanted = () => session !== "idle" && settings.enabled.lie;
function logLie(e: Omit<LieLogEntry, "wall" | "atMs">) {
  lieLog.push({ wall: Date.now(), atMs: Math.round(now() - startedAt), ...e });
  if (lieLog.length > LIE_LOG_MAX) lieLog.shift();
}
function lieEventText(e: LieEvent) {
  switch (e.type) {
    case "appeared":
      return `탐지기 확인(3번 연속): ${LIE_NAME[e.lieType]}`;
    case "gone":
      return `탐지기 사라짐(${e.afterSec}초 동안 있었음)`;
    case "paused":
      return "판정 잠시 멈춤(화면 이상)";
    case "unpaused":
      return "판정 다시 시작";
  }
}
const overlapsRect = (a: Rect, b: Rect) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

scheduler.register("lie", 1, ({ f }) => {
  const L = tracker.layout;
  if (!L || layoutLost || (!lieWanted() && !debugOn)) {
    lieDebug = null;
    return;
  }
  const g = L.game;
  const W = g.right - g.left;
  const H = g.bottom - g.top;
  if (W < 160 || H < 160) return;
  if (lieCanvas.width !== W || lieCanvas.height !== H) {
    lieCanvas = new OffscreenCanvas(W, H);
    lieCtx = lieCanvas.getContext("2d", { willReadFrequently: true })!;
  }
  // 원래 크기로 읽고 인식기 안에서 2×2 평균으로 줄인다(브라우저 축소 필터와 무관하게 테스트와 같은 그림)
  lieCtx.drawImage(f, g.left, g.top, W, H, 0, 0, W, H);
  const img = lieCtx.getImageData(0, 0, W, H);
  const toFrame = (r: Rect): Rect => ({ left: g.left + r.left, top: g.top + r.top, right: g.left + r.right, bottom: g.top + r.bottom });
  const found = findLieDetector(img, { left: 0, top: 0, right: W, bottom: H }, 2).map((c) => ({ ...c, local: c.box, box: toFrame(c.box) }));
  const hits = found.filter((c) => c.ok);
  if (debugOn)
    lieDebug = {
      area: g,
      hits: found
        .filter((c) => c.clues.length > 0)
        .slice(0, 20)
        .map((c) => ({ box: c.box, ok: c.ok, type: c.type })),
    };
  if (!lieWanted()) return;

  const before = lie.current;
  const res = lie.update({ hits, blocked: session !== "running" });
  const t = now();
  if (hits.length && before === "none")
    for (const c of hits.slice(0, 3))
      logLie({ type: "seen", state: res.snap.state, lieType: c.type, clues: c.clues, box: c.box, digits: c.digits, text: `후보 ${lie.streakCount}/3` });
  for (const e of res.events) logLie({ type: "event", state: res.snap.state, text: lieEventText(e) });
  if (res.alert === "raise") {
    alerts.raise({ key: "lie", priority: P0, text: LIE_TEXT, repeatSec: settings.lieRepeatSec, clips: ["lie"] });
    const c = hits.find((x) => x.type === res.snap.type) ?? hits[0];
    logLie({ type: "alert", state: "present", text: LIE_TEXT, lieType: c?.type, clues: c?.clues, box: c?.box });
    shootLie(img, null, `거짓말 탐지기 알림: ${c ? LIE_NAME[c.type] : ""}(게임 화면 1/2)`);
  } else if (res.alert === "clear") alerts.clear("lie");
  else if (hits.length && res.snap.state === "none" && lieCandShots < LIE_CAND_SHOTS_MAX && t - lastLieCandShotAt >= 30_000) {
    lieCandShots++;
    lastLieCandShotAt = t;
    shootLie(img, null, `탐지기 후보(아직 알리지 않음 ${lie.streakCount}/3): ${hits.map((c) => LIE_NAME[c.type]).join(", ")}(게임 화면 1/2)`);
  }

  // 근소 탈락(단서 1개): 기록은 10초에 한 번. 같은 자리에 2번 연속 나온 것만 그림을 남긴다(세션당 6장, 1분 간격).
  const near = found.filter((c) => !c.ok && c.clues.length > 0);
  if (near.length && !hits.length && lie.current !== "present") {
    if (t - lastLieNearLogAt >= 10_000) {
      lastLieNearLogAt = t;
      const c = near[0];
      logLie({ type: "near", lieType: c.type, clues: c.clues, box: c.box, reason: c.reason });
    }
    const steady = near.find((c) => prevNear.some((p) => p.type === c.type && overlapsRect(p.box, c.box)));
    if (steady && lieNearShots < LIE_NEAR_SHOTS_MAX && t - lastLieNearShotAt >= 60_000) {
      lieNearShots++;
      lastLieNearShotAt = t;
      shootLie(img, (steady as { local: Rect }).local, `탐지기 비슷한 것(${LIE_NAME[steady.type]}: ${steady.clues.join(", ")} / 탈락: ${steady.reason ?? ""})`);
    }
  }
  prevNear = near;
});

/** 탐지기 판정에 쓴 그림(전체 또는 후보 둘레)을 1/2 크기로 진단 리포트에 남긴다 */
function shootLie(img: ImageData, r: Rect | null, text: string) {
  const pad = 60;
  const x = r ? Math.max(0, r.left - pad) : 0;
  const y = r ? Math.max(0, r.top - pad) : 0;
  const w = r ? Math.min(img.width - x, r.right - r.left + pad * 2) : img.width;
  const h = r ? Math.min(img.height - y, r.bottom - r.top + pad * 2) : img.height;
  if (w <= 1 || h <= 1) return;
  const full = new OffscreenCanvas(w, h);
  full.getContext("2d")!.putImageData(img, -x, -y, x, y, w, h);
  const c = new OffscreenCanvas(w >> 1, h >> 1);
  c.getContext("2d")!.drawImage(full, 0, 0, c.width, c.height);
  const wall = Date.now();
  c.convertToBlob({ type: "image/png" }).then((png) => {
    keepShot({ wall, text, png });
  });
}

function lieStatus(t: number): LieStatus | null {
  if (!lieWanted() || lie.current === "off") return null;
  const s = lie.snapshot(t);
  return { state: s.state, sinceSec: s.sinceSec, type: s.type, streak: lie.streakCount };
}

const STOP_TEXT = "사냥이 멈췄습니다";
const P2: Priority = 2;

/** 멈춤 알림 순간의 판정 영역(절반 크기)을 진단 리포트에 남긴다 */
function shootHunt(w: number, h: number, text: string) {
  const c = new OffscreenCanvas(Math.round(w / 2), Math.round(h / 2));
  c.getContext("2d")!.drawImage(huntCanvas, 0, 0, c.width, c.height);
  const wall = Date.now();
  c.convertToBlob({ type: "image/png" }).then((png) => {
    keepShot({ wall, text, png });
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
    keepShot({ wall, text: `EXP 영역 변화(${n}칸)`, png });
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
          { t: "debugFrame", bmp, frameW: w, frameH: h, layout: tracker.layout, rois: tracker.rois, cells: buffCells, hunt: huntDebug, rune: runeDebug, lie: lieDebug },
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
  if (settings.enabled.rune) rune.start();
  minimap.reset();
  minimapAlerted = false;
  nearShots = 0;
  logRune({ type: "session", text: "start" });
  if (settings.enabled.lie) lie.start();
  lieNearShots = 0;
  lieCandShots = 0;
  lastLieCandShotAt = -Infinity;
  lastLieNearShotAt = -1e9;
  prevNear = [];
  logLie({ type: "session", text: "start" });
}

function stopSession() {
  logBuff({ type: "session", text: "stop" });
  logHunt({ type: "session", text: "stop" });
  hunt.stop();
  rune.stop();
  logRune({ type: "session", text: "stop" });
  lie.stop();
  logLie({ type: "session", text: "stop" });
  alerts.clearAll();
  health = null;
  session = "idle";
}

function checkHealth(t: number) {
  if (!health) return;
  const st = health.check(t);
  if (st.stalledMs !== undefined) {
    // 분석이 통째로 멈췄던 시간은 게임 탓이 아니므로 경고하지 않고 기록만 남긴다
    healthLog.push({ atMs: Math.round(t - startedAt), issues: st.issues, note: `분석이 ${(st.stalledMs / 1000).toFixed(1)}초 멈췄다 다시 돎(브라우저·PC)` });
    if (healthLog.length > 200) healthLog.shift();
  }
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
    rune: runeStatus(t),
    lie: lieStatus(t),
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
    runeLog,
    minimapManual: manualMinimap,
    lieLog,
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
      minimap.reset();
      liveMinimap = null;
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
      logSettings(settings, m.settings);
      const wasOn = settings.enabled.stop;
      const runeWasOn = settings.enabled.rune;
      const lieWasOn = settings.enabled.lie;
      settings = m.settings;
      if (session !== "idle" && lieWasOn !== settings.enabled.lie) {
        if (settings.enabled.lie) lie.start();
        else if (lie.stop() === "clear") alerts.clear("lie");
      }
      if (session !== "idle" && runeWasOn !== settings.enabled.rune) {
        if (settings.enabled.rune) rune.start();
        else {
          if (rune.stop() === "clear") alerts.clear("rune");
          if (minimapAlerted) alerts.clear("minimap");
          minimapAlerted = false;
        }
      }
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
    case "minimapManual":
      manualMinimap = m.m;
      logRune({ type: "minimap", text: m.m ? `직접 지정 저장 ${m.m.w}×${m.m.h} (게임 왼쪽 위에서 ${m.m.dx},${m.m.dy})` : "직접 지정 지움(자동만)" });
      break;
    case "minimapShot": {
      const L = tracker.layout;
      const sr = tracker.rois?.minimapSearch;
      if (!L || !sr || source !== "live" || mmCanvas.width !== sr.right - sr.left || mmCanvas.height !== sr.bottom - sr.top) {
        post({ t: "minimapShot", reqId: m.reqId, rgba: null, w: 0, h: 0, dx: 0, dy: 0 });
        break;
      }
      const id = mmCtx.getImageData(0, 0, mmCanvas.width, mmCanvas.height);
      post(
        { t: "minimapShot", reqId: m.reqId, rgba: id.data, w: id.width, h: id.height, dx: sr.left - L.game.left, dy: sr.top - L.game.top },
        [id.data.buffer],
      );
      break;
    }
    case "testAlert":
      alerts.raise({ key: "test", priority: 4, text: "테스트 알림입니다" });
      break;
  }
};
