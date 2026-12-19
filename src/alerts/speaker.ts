/**
 * Web Speech API 음성 출력(FR-8.2). 메인 스레드에서만 동작한다.
 * Worker의 AlertManager가 보낸 speak/cancel 명령을 실행하고, 끝나면 onEnded(id)로 알린다.
 * - 음성 목록은 비동기로 오므로 voiceschanged를 처리한다.
 * - Chromium에서 onend가 안 오거나 멈추는 문제에 대비해 길이 기반 watchdog: cancel() 후 한 번 다시 말한다.
 * - 기본 목소리는 자연스러운 온라인 음성(SunHi). 온라인 음성이 실패하면(인터넷 끊김 등) 오프라인 음성으로 다시 말한다.
 * - 녹음 파일(clips)이 모두 등록된 문장은 녹음을 튼다. 재생에 실패하면 같은 문장을 기계 음성으로 말한다.
 */
import { pickOfflineVoice, pickVoice, rankKoreanVoices } from "./voices";
import { resolveClips } from "./clips";
import type { ClipPlayer } from "./clipPlayer";

export interface SpeakerOptions {
  rate: number;
  volume: number;
  voiceURI: string | null;
}

export class Speaker {
  private voices: SpeechSynthesisVoice[] = [];
  private current: { id: number; u: SpeechSynthesisUtterance; retried: boolean; timer: number } | null = null;
  onEnded: (id: number) => void = () => {};
  /** 진단용 기록: 요청·실제 시작·끝·오류·다시 말하기(시각은 Date.now()) */
  onLog: (e: SpeechLogEntry) => void = () => {};
  onVoices: (v: SpeechSynthesisVoice[]) => void = () => {};
  /** 지금 녹음을 트는 중인 알림 id(없으면 null) */
  private clipId: number | null = null;

  constructor(
    private opts: SpeakerOptions,
    private player: ClipPlayer | null = null,
  ) {
    if (!Speaker.supported()) return;
    const load = () => {
      this.voices = speechSynthesis.getVoices();
      this.onVoices(this.koreanVoices());
    };
    load();
    speechSynthesis.addEventListener("voiceschanged", load);
  }

  static supported() {
    return typeof window !== "undefined" && "speechSynthesis" in window;
  }

  /** Worker가 보낸 알림(id ≠ 0)을 말하거나 트는 중 */
  get busyWithAlert(): boolean {
    return (this.clipId !== null && this.clipId !== 0) || (this.current !== null && this.current.id !== 0);
  }

  setOptions(o: SpeakerOptions) {
    this.opts = o;
    if (this.player) this.player.volume = o.volume;
  }

  /** 한국어 음성(추천 순). */
  koreanVoices(): SpeechSynthesisVoice[] {
    return rankKoreanVoices(this.voices);
  }

  /**
   * "사냥 시작" 클릭(사용자 동작) 안에서 불러야 한다. 브라우저 자동 재생 정책 때문.
   * 소리 없는 짧은 발화로 음성 출력을 열어 두고, 확인 음성은 세션이 실제로 시작된 뒤에 낸다.
   */
  unlock() {
    if (!Speaker.supported()) return;
    const u = new SpeechSynthesisUtterance(" ");
    u.volume = 0;
    speechSynthesis.speak(u);
  }

  /** AlertManager를 거치지 않는 안내 음성(세션 시작 확인, 음성 테스트). */
  say(text: string, clips?: string[]) {
    this.speak(0, text, clips);
  }

  /** 설정 화면의 "들어 보기": 고른 목소리로 바로 말한다. */
  preview(voiceURI: string | null, text = "룬이 생성되었습니다") {
    const prev = this.opts.voiceURI;
    this.opts = { ...this.opts, voiceURI };
    this.cancel();
    this.speak(0, text);
    this.opts = { ...this.opts, voiceURI: prev };
  }

  /** 알림 한 문장. 녹음 조각이 모두 있으면 녹음, 아니면 기계 음성. */
  speak(id: number, text: string, clips?: string[]) {
    const r = this.player ? resolveClips(clips, this.player.available) : null;
    if (!r || !this.player) {
      this.speakTts(id, text, false);
      return;
    }
    this.finishCurrent(false);
    if (Speaker.supported()) speechSynthesis.cancel();
    this.player.stop();
    this.clipId = id;
    const log = (type: SpeechLogEntry["type"], extra: Partial<SpeechLogEntry> = {}) =>
      this.onLog({ at: Date.now(), type, id, text, voice: "녹음 파일", ...extra });
    log("request");
    this.player.play(
      r,
      (ok) => {
        if (this.clipId !== id) return;
        this.clipId = null;
        if (ok) {
          log("end");
          if (id !== 0) this.onEnded(id);
        } else {
          log("error", { error: "녹음 재생 실패 → 기계 음성" });
          this.speakTts(id, text, false);
        }
      },
      () => log("start"),
    );
  }

  private stopClip() {
    if (this.clipId === null) return;
    this.clipId = null;
    this.player?.stop();
  }

  private speakTts(id: number, text: string, retried: boolean) {
    this.stopClip();
    if (!Speaker.supported()) {
      this.onEnded(id);
      return;
    }
    this.finishCurrent(false);
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "ko-KR";
    u.rate = this.opts.rate;
    u.volume = this.opts.volume;
    // 다시 말할 때는 오프라인 음성으로(온라인 음성 실패 대비).
    const v = (retried ? pickOfflineVoice(this.voices) : null) ?? pickVoice(this.voices, this.opts.voiceURI);
    if (v) u.voice = v;
    // 취소된 이전 발화의 onerror가 늦게 와도 지금 발화를 끝내지 않도록 발화 객체로 구분한다.
    const log = (type: SpeechLogEntry["type"], extra: Partial<SpeechLogEntry> = {}) =>
      this.onLog({ at: Date.now(), type, id, text, voice: u.voice?.name ?? null, ...extra });
    log(retried ? "retry" : "request");
    const done = () => {
      if (this.current?.u === u) {
        log("end");
        this.finishCurrent(true);
      }
    };
    u.onstart = () => log("start");
    u.onend = done;
    u.onerror = (e) => {
      if (this.current?.u !== u) return;
      log("error", { error: e.error });
      // 끊기(cancel)로 난 오류는 정상 종료로 본다. 그 밖의 오류(network 등)는 오프라인 음성으로 한 번 더.
      if (!retried && e.error !== "interrupted" && e.error !== "canceled") {
        clearTimeout(this.current.timer);
        this.current = null;
        this.speakTts(id, text, true);
      } else done();
    };
    // 글자당 약 0.25초 + 여유. 넘기면 멈춘 것으로 본다.
    const limit = 2500 + (text.length * 250) / Math.max(0.5, this.opts.rate);
    const timer = window.setTimeout(() => {
      if (this.current?.u !== u) return;
      log("timeout");
      if (!this.current.retried) {
        speechSynthesis.cancel();
        this.speakTts(id, text, true);
      } else this.finishCurrent(true);
    }, limit);
    this.current = { id, u, retried, timer };
    // Chromium: 한참 쉬고 나면 paused 상태로 굳는 경우가 있어 resume을 먼저 부른다.
    speechSynthesis.resume();
    speechSynthesis.speak(u);
  }

  cancel() {
    this.stopClip();
    if (!Speaker.supported()) return;
    this.finishCurrent(false);
    speechSynthesis.cancel();
  }

  private finishCurrent(notify: boolean) {
    const c = this.current;
    if (!c) return;
    clearTimeout(c.timer);
    this.current = null;
    if (notify && c.id !== 0) this.onEnded(c.id);
  }
}

export interface SpeechLogEntry {
  at: number;
  type: "request" | "start" | "end" | "error" | "retry" | "timeout";
  id: number;
  text: string;
  voice: string | null;
  error?: string;
}
