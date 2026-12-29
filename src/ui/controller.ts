import { connectSource, type FrameSource } from "../capture/FrameSource";
import { isWindowSurface, startDisplaySource } from "../capture/displaySource";
import { startImageReplay, startVideoReplay, type ReplaySource } from "../capture/replaySource";
import { Speaker, type SpeechLogEntry } from "../alerts/speaker";
import { ClipPlayer, type ClipInfo } from "../alerts/clipPlayer";
import { describeVoice } from "../alerts/voices";
import { addFrame, clearFrames, countFrames, listFrames } from "../storage/db";
import { DEFAULT_SETTINGS, loadSettings, saveSettings, type Settings } from "../storage/settings";
import { makeZip, type ZipEntry } from "../storage/zip";
import type { CellSample, DebugCell, DebugHunt, DebugLie, DebugRune, DiagReport, FromWorker, StatusSnapshot, ToWorker } from "../worker/protocol";
import { loadDamageModel, saveDamageModel } from "../storage/damageModel";
import { loadMinimapManual, sanitizeManual, saveMinimapManual } from "../storage/minimapManual";
import type { ManualMinimap } from "../detectors/minimap/tracker";
import { moduleScripts } from "./update";
import type { DamageModel } from "../detectors/huntingStop/damage";
import { loadAllTemplates, removeUserTemplate, resetUserTemplates, saveUserTemplate, toMsg, type TemplateEntry } from "../storage/templates";
import type { BuffClass } from "../detectors/buffbar/matcher";
import { createStore } from "./store";
import type { Layout } from "../capture/layout/calibrate";
import type { Rois } from "../capture/layout/roi";

export interface DebugFrame {
  bmp: ImageBitmap;
  frameW: number;
  frameH: number;
  layout: Layout | null;
  rois: Rois | null;
  cells: DebugCell[];
  hunt: DebugHunt | null;
  rune: DebugRune | null;
  lie: DebugLie | null;
}

/** 미니맵 직접 지정 화면에 보여 줄 그림(게임 왼쪽 위). dx·dy: 그림 왼쪽 위가 게임 영역 왼쪽 위에서 떨어진 거리 */
export interface MinimapShot {
  image: ImageData;
  dx: number;
  dy: number;
}

export interface UiState {
  settings: Settings;
  status: StatusSnapshot | null;
  source: { kind: FrameSource["kind"]; label: string; mode: "processor" | "fallback"; warning: string | null } | null;
  sessionOn: boolean;
  pipOpen: boolean;
  voices: { uri: string; name: string }[];
  debug: boolean;
  savedFrames: number;
  replayPaused: boolean;
  message: string | null;
  log: string[];
  /** 버프 아이콘 견본(기본 + 사용자) */
  templates: TemplateEntry[];
  /** 등록 화면: "지금 화면에서 고르기"로 받은 칸들(null이면 아직 안 누름) */
  picked: CellSample[] | null;
  /** 등록된 녹음 파일 */
  clips: ClipInfo[];
  /** 데미지 스킨 보정값(null = 기본값) */
  damageModel: DamageModel | null;
  /** 미니맵 직접 지정 영역(null = 자동만) */
  minimapManual: ManualMinimap | null;
  /** 배포된 새 버전이 있음(탭을 오래 열어 두면 옛 버전으로 계속 돌기 때문) */
  updateAvailable: boolean;
  /** 알림이 울린 횟수. 바뀔 때마다 상태창이 한 번 깜빡인다(0이면 아직 없음). */
  flash: number;
}

/** 앱 전체 동작. UI 컴포넌트는 이 객체의 메서드만 부른다. */
export class Controller {
  readonly store = createStore<UiState>({
    settings: loadSettings(localStorage),
    status: null,
    source: null,
    sessionOn: false,
    pipOpen: false,
    voices: [],
    debug: false,
    savedFrames: 0,
    replayPaused: false,
    message: null,
    log: [],
    templates: [],
    picked: null,
    clips: [],
    damageModel: loadDamageModel(localStorage),
    minimapManual: loadMinimapManual(localStorage),
    updateAvailable: false,
    flash: 0,
  });
  private worker: Worker;
  private speaker: Speaker;
  readonly clipPlayer = new ClipPlayer();
  private src: FrameSource | null = null;
  private disconnect: (() => void) | null = null;
  private reqId = 1;
  private pending = new Map<number, (m: FromWorker) => void>();
  onDebugFrame: (f: DebugFrame) => void = (f) => f.bmp.close();
  pipWindow: Window | null = null;
  /** 음성 기록(진단 리포트용, 최근 400건) */
  private speechLog: SpeechLogEntry[] = [];

  constructor() {
    this.worker = new Worker(new URL("../worker/analysis.worker.ts", import.meta.url), { type: "module" });
    this.worker.onmessage = (e: MessageEvent<FromWorker>) => this.onWorker(e.data);
    const s = this.store.get().settings;
    this.speaker = new Speaker({ rate: s.ttsRate, volume: s.ttsVolume, voiceURI: s.ttsVoice }, this.clipPlayer);
    this.clipPlayer.volume = s.ttsVolume;
    this.speaker.onEnded = (id) => this.post({ t: "speechEnded", id });
    this.speaker.onLog = (e) => {
      this.speechLog.push(e);
      if (this.speechLog.length > 400) this.speechLog.shift();
    };
    const listVoices = (v: SpeechSynthesisVoice[]) => v.map((x) => ({ uri: x.voiceURI, name: describeVoice(x) }));
    this.speaker.onVoices = (v) => this.store.set({ voices: listVoices(v) });
    this.store.set({ voices: listVoices(this.speaker.koreanVoices()) });
    document.addEventListener("visibilitychange", () => this.post({ t: "visibility", hidden: document.hidden }));
    this.post({ t: "visibility", hidden: document.hidden });
    void this.refreshFrameCount();
    void this.reloadTemplates();
    void this.clipPlayer.load().then(() => this.store.set({ clips: this.clipPlayer.list() }));
    this.post({ t: "damageModel", model: this.store.get().damageModel });
    this.post({ t: "minimapManual", m: this.store.get().minimapManual });
    setInterval(() => void this.checkUpdate(), UPDATE_CHECK_MS);
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) void this.checkUpdate();
    });
  }

  /**
   * 새 버전 확인: 지금 페이지의 스크립트 파일 이름(빌드마다 바뀜)과 서버의 index.html 속 이름을 비교한다.
   * 자동으로 새로고침하지는 않는다(화면 공유가 끊기므로). 개발 서버에서는 하지 않는다.
   */
  async checkUpdate() {
    if (this.store.get().updateAvailable) return;
    const cur = moduleScripts(document.documentElement.outerHTML);
    if (!cur.includes("/assets/")) return;
    try {
      const res = await fetch(location.href.split("#")[0], { cache: "no-store" });
      if (!res.ok) return;
      const next = moduleScripts(await res.text());
      if (next && next !== cur) this.store.set({ updateAvailable: true });
    } catch {
      /* 오프라인 등: 다음에 다시 */
    }
  }

  private post(m: ToWorker, transfer: Transferable[] = []) {
    this.worker.postMessage(m, transfer);
  }

  private onWorker(m: FromWorker) {
    switch (m.t) {
      case "speech":
        if (m.cmd.type === "speak") {
          this.speaker.speak(m.cmd.id, m.cmd.text, m.cmd.clips);
          this.store.set({ flash: this.store.get().flash + 1 });
        } else this.speaker.cancel();
        break;
      case "status":
        this.store.set({ status: m.s });
        break;
      case "debugFrame":
        this.onDebugFrame(m);
        break;
      case "frame":
      case "diag":
      case "cells":
      case "minimapShot":
        this.pending.get(m.reqId)?.(m);
        this.pending.delete(m.reqId);
        break;
      case "calibrated":
        if (m.result.ok && m.result.model) {
          saveDamageModel(localStorage, m.result.model);
          this.store.set({ damageModel: m.result.model });
        }
        this.speaker.say(m.result.ok ? "보정이 끝났습니다" : "보정에 실패했습니다. 사냥 중에 다시 눌러 주세요");
        break;
      case "log":
        this.store.set({ log: [...this.store.get().log.slice(-19), `${new Date().toLocaleTimeString()} ${m.msg}`] });
        break;
    }
  }

  private request<T extends FromWorker>(make: (reqId: number) => ToWorker): Promise<T> {
    const reqId = this.reqId++;
    return new Promise((res) => {
      this.pending.set(reqId, res as (m: FromWorker) => void);
      this.post(make(reqId));
    });
  }

  // ---------- 설정 ----------
  updateSettings(patch: Partial<Settings>) {
    const settings = saveSettings(localStorage, { ...this.store.get().settings, ...patch });
    this.store.set({ settings });
    this.speaker.setOptions({ rate: settings.ttsRate, volume: settings.ttsVolume, voiceURI: settings.ttsVoice });
    this.post({ t: "settings", settings });
  }

  // ---------- 소스 ----------
  private attach(src: FrameSource) {
    this.detach();
    this.src = src;
    const { mode, disconnect } = connectSource(src, (m, tr) => this.post(m as ToWorker, tr));
    this.disconnect = disconnect;
    // 공유 중에는 화면 공유 칸에 1초에 한 장 미리보기를 보여 준다(≤960px, 가벼움).
    this.post({ t: "debug", on: true });
    const warning =
      src.kind === "display" && !isWindowSurface(src)
        ? "전체 화면을 공유했습니다. PiP 창이 게임을 가릴 수 있으니 '창' 탭에서 메이플 창만 공유해 주세요."
        : null;
    this.store.set({ source: { kind: src.kind, label: src.label, mode, warning }, replayPaused: false, message: null });
    src.track.addEventListener("ended", () => {
      if (this.src === src) this.store.set({ source: null });
    });
  }

  private detach() {
    this.disconnect?.();
    this.disconnect = null;
    if (this.src) {
      this.post({ t: "debug", on: false });
      const s = this.src;
      this.src = null;
      s.stop();
      this.post({ t: "sourceEnded" });
    }
  }

  async startShare(): Promise<boolean> {
    try {
      this.attach(await startDisplaySource());
      return true;
    } catch (e) {
      this.store.set({ message: `화면 공유를 시작하지 못했습니다: ${(e as Error).message}` });
      return false;
    }
  }

  async startReplay(files: File[], holdSec: number) {
    if (files.length === 0) return;
    const video = files.find((f) => f.type.startsWith("video/"));
    try {
      this.attach(video ? await startVideoReplay(video) : await startImageReplay(files, holdSec));
    } catch (e) {
      this.store.set({ message: `재생 파일을 열지 못했습니다: ${(e as Error).message}` });
    }
  }

  setReplayPaused(p: boolean) {
    const s = this.src as ReplaySource | null;
    if (s?.kind !== "replay") return;
    s.setPaused(p);
    this.store.set({ replayPaused: p });
  }

  stopSource() {
    this.detach();
    this.store.set({ source: null });
  }

  // ---------- 세션 ----------
  /** 반드시 클릭 핸들러에서 부른다(첫 음성은 사용자 동작이 필요). */
  async startSession() {
    this.speaker.unlock();
    if (!this.src && !(await this.startShare())) {
      // 공유를 못 했으면 세션을 시작하지 않는다. "시작합니다"라고 말하지 않도록 확인 음성은 이 뒤에서만 낸다.
      this.store.set({ message: `${this.store.get().message ?? ""} 사냥을 시작하지 않았습니다. 메이플 창을 공유한 뒤 다시 눌러 주세요.`.trim() });
      return;
    }
    this.post({ t: "session", on: true, settings: this.store.get().settings });
    this.store.set({ sessionOn: true });
    this.speaker.say("알리미를 시작합니다", ["start"]);
  }

  stopSession() {
    this.post({ t: "session", on: false, settings: this.store.get().settings });
    this.speaker.cancel();
    this.store.set({ sessionOn: false });
  }

  ack() {
    this.post({ t: "ack" });
  }

  mute() {
    this.post({ t: "mute" });
  }

  unmute() {
    this.post({ t: "unmute" });
  }

  // ---------- 데미지 스킨 보정(FR-6.3) ----------
  /** 정상 사냥 중에 누른다. durationMs는 테스트용. */
  startCalibration(durationMs?: number) {
    this.speaker.unlock();
    if (!this.src) {
      this.store.set({ message: "먼저 메이플 창을 공유하고 사냥하는 중에 눌러 주세요." });
      return;
    }
    this.post({ t: "calibrate", on: true, durationMs });
    this.speaker.say("보정을 시작합니다");
  }

  cancelCalibration() {
    this.post({ t: "calibrate", on: false });
  }

  resetDamageModel() {
    saveDamageModel(localStorage, null);
    this.store.set({ damageModel: null });
    this.post({ t: "damageModel", model: null });
  }

  // ---------- 미니맵 직접 지정(FR-5.1 예비 수단) ----------
  /** 지금 게임 왼쪽 위(미니맵 탐색 범위) 그림. 공유 중이 아니거나 게임 영역을 못 찾았으면 null */
  async minimapShot(): Promise<MinimapShot | null> {
    const m = await this.request<Extract<FromWorker, { t: "minimapShot" }>>((reqId) => ({ t: "minimapShot", reqId }));
    if (!m.rgba) {
      this.store.set({ message: "먼저 메이플 창을 공유해 주세요. 게임 화면을 찾은 뒤에 고를 수 있습니다." });
      return null;
    }
    return { image: new ImageData(new Uint8ClampedArray(m.rgba), m.w, m.h), dx: m.dx, dy: m.dy };
  }

  /** 그림 위에서 고른 사각형(그림 좌표)을 게임 영역 기준으로 바꿔 저장한다 */
  saveMinimapManual(shot: Pick<MinimapShot, "dx" | "dy">, r: { x: number; y: number; w: number; h: number } | null) {
    const m = r ? sanitizeManual({ dx: shot.dx + r.x, dy: shot.dy + r.y, w: r.w, h: r.h }) : null;
    if (r && !m) {
      this.store.set({ message: "영역이 너무 작습니다. 미니맵 지도 전체를 덮도록 다시 끌어 주세요." });
      return false;
    }
    saveMinimapManual(localStorage, m);
    this.store.set({ minimapManual: m });
    this.post({ t: "minimapManual", m });
    return true;
  }

  testAlert() {
    this.speaker.say("테스트 음성입니다");
  }

  previewVoice(voiceURI: string | null) {
    this.speaker.preview(voiceURI);
  }

  /** 알림 음량 "들어 보기": 기본 녹음 "룬 떴어요"를 지금 음량으로 튼다. 알림을 말하는 중이면 끊지 않는다. */
  previewVolume(): boolean {
    if (this.speaker.busyWithAlert) return false;
    this.speaker.say("룬이 생성되었습니다", ["rune"]);
    return true;
  }

  recalibrate() {
    this.post({ t: "recalibrate" });
  }

  /** 미리보기 위에 게임 영역·ROI 상자를 그릴지(미리보기 자체는 공유 중이면 항상 보인다). */
  setDebug(on: boolean) {
    this.store.set({ debug: on });
  }

  /** 알림 설정을 처음 값으로. 화면 테마와 고른 목소리는 그대로 둔다. */
  resetSettings() {
    const { theme, ttsVoice } = this.store.get().settings;
    this.updateSettings({ ...DEFAULT_SETTINGS, enabled: { ...DEFAULT_SETTINGS.enabled }, theme, ttsVoice });
  }

  // ---------- 녹음 파일 ----------
  async saveClip(id: string, file: File) {
    try {
      await this.clipPlayer.save(id, file);
      this.store.set({ clips: this.clipPlayer.list(), message: null });
      return true;
    } catch (e) {
      this.store.set({ message: `녹음 파일을 넣지 못했습니다: ${(e as Error).message}` });
      return false;
    }
  }

  async removeClip(id: string) {
    await this.clipPlayer.remove(id);
    this.store.set({ clips: this.clipPlayer.list() });
  }

  previewClip(id: string) {
    this.speaker.cancel();
    this.clipPlayer.preview(id);
  }

  // ---------- 버프 아이콘 견본 ----------
  async reloadTemplates() {
    const templates = await loadAllTemplates();
    this.store.set({ templates });
    this.post({ t: "templates", list: toMsg(templates) });
  }

  /** 지금 버프창의 칸을 모두 받아 등록 화면에 보여 준다. */
  async pickCells() {
    const m = await this.request<Extract<FromWorker, { t: "cells" }>>((reqId) => ({ t: "listCells", reqId }));
    this.store.set({
      picked: m.cells,
      message: m.cells.length ? null : "버프창에서 아이콘 칸을 찾지 못했습니다. 메이플 창을 공유하고 버프를 켠 뒤 다시 눌러 주세요.",
    });
  }

  closePicker() {
    this.store.set({ picked: null });
  }

  async saveTemplate(cls: BuffClass, rgba: Uint8ClampedArray) {
    try {
      await saveUserTemplate(cls, rgba);
      await this.reloadTemplates();
      return true;
    } catch (e) {
      this.store.set({ message: `견본을 저장하지 못했습니다: ${(e as Error).message}` });
      return false;
    }
  }

  async removeTemplate(id: string) {
    await removeUserTemplate(id);
    await this.reloadTemplates();
  }

  async resetTemplates(cls: BuffClass) {
    await resetUserTemplates(cls);
    await this.reloadTemplates();
  }

  // ---------- 프레임·진단 ----------
  async refreshFrameCount() {
    try {
      this.store.set({ savedFrames: await countFrames() });
    } catch {
      /* IndexedDB 사용 불가 */
    }
  }

  private grab(reason: string) {
    return this.request<Extract<FromWorker, { t: "frame" }>>((reqId) => ({ t: "grabFrame", reason, reqId }));
  }

  async saveCurrentFrame() {
    const f = await this.grab("수동 저장");
    if (!f.blob) {
      this.store.set({ message: "저장할 프레임이 없습니다. 먼저 화면을 공유해 주세요." });
      return;
    }
    await addFrame({ ts: Date.now(), reason: f.reason, width: f.w, height: f.h, png: f.blob });
    await this.refreshFrameCount();
    this.store.set({ message: `현재 프레임을 저장했습니다(${f.w}×${f.h}).` });
  }

  async downloadFrames() {
    const frames = await listFrames();
    if (frames.length === 0) {
      this.store.set({ message: "저장된 프레임이 없습니다." });
      return;
    }
    const entries: ZipEntry[] = [];
    for (const f of frames) {
      const name = `frames/${new Date(f.ts).toISOString().replace(/[:.]/g, "-")}_${f.reason}_${f.width}x${f.height}.png`;
      entries.push({ name, data: new Uint8Array(await f.png.arrayBuffer()), date: new Date(f.ts) });
    }
    download(makeZip(entries), `maple-frames-${stamp()}.zip`);
  }

  async clearSavedFrames() {
    await clearFrames();
    await this.refreshFrameCount();
  }

  /** §11 미결 사항 확인용 진단 리포트(report.json + 현재 프레임 PNG). */
  async downloadDiagnostics() {
    const { alertShots, ...diag } = (await this.request<Extract<FromWorker, { t: "diag" }>>((reqId) => ({ t: "getDiag", reqId }))).diag;
    const frame = this.src ? await this.grab("진단") : null;
    const report = {
      app: "maple-voice-alert M4 (ui v0.8.10)",
      templates: this.store.get().templates.map((t) => ({ cls: t.cls, user: t.user })),
      buffs: this.store.get().status?.buffs ?? [],
      userAgent: navigator.userAgent,
      devicePixelRatio: window.devicePixelRatio,
      screen: { w: screen.width, h: screen.height },
      support: {
        mediaStreamTrackProcessor: typeof MediaStreamTrackProcessor !== "undefined",
        documentPictureInPicture: !!window.documentPictureInPicture,
        speechSynthesis: Speaker.supported(),
        koreanVoices: this.store.get().voices,
      },
      source: this.src ? { kind: this.src.kind, ...this.src.info(), mode: this.store.get().source?.mode } : null,
      settings: this.store.get().settings,
      worker: diag as Omit<DiagReport, "alertShots">,
      // 음성 기록: request(알림이 메인에 도착) → start(실제 소리 시작) → end. buffLog의 alert와 wall 시각으로 맞춰 본다.
      speech: this.speechLog,
      clips: this.clipPlayer.list().map(({ id, name, durationSec }) => ({ id, name, durationSec: Math.round(durationSec * 10) / 10 })),
      alertShots: alertShots.map((a) => ({ wall: a.wall, text: a.text, file: shotName(a.wall) })),
    };
    const entries: ZipEntry[] = [{ name: "report.json", data: new TextEncoder().encode(JSON.stringify(report, null, 2)) }];
    if (frame?.blob) entries.push({ name: `frame_${frame.w}x${frame.h}.png`, data: new Uint8Array(await frame.blob.arrayBuffer()) });
    for (const a of alertShots) entries.push({ name: shotName(a.wall), data: new Uint8Array(await a.png.arrayBuffer()), date: new Date(a.wall) });
    download(makeZip(entries), `maple-diagnostics-${stamp()}.zip`);
  }
}

const UPDATE_CHECK_MS = 10 * 60 * 1000;

/** 알림 순간 버프창 그림 파일 이름(한국 시간 기준 시:분:초.밀리초) */
function shotName(wall: number) {
  const d = new Date(wall);
  const p = (n: number, w = 2) => String(n).padStart(w, "0");
  return `alerts/${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}.png`;
}

function stamp() {
  return new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
}

function download(data: Uint8Array, name: string) {
  const url = URL.createObjectURL(new Blob([data as BlobPart], { type: "application/zip" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
