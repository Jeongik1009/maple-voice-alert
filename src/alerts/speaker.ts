/**
 * Web Speech API 음성 출력(FR-8.2). 메인 스레드에서만 동작한다.
 * Worker의 AlertManager가 보낸 speak/cancel 명령을 실행하고, 끝나면 onEnded(id)로 알린다.
 * - 음성 목록은 비동기로 오므로 voiceschanged를 처리한다.
 * - Chromium에서 onend가 안 오거나 멈추는 문제에 대비해 길이 기반 watchdog: cancel() 후 한 번 다시 말한다.
 */
export interface SpeakerOptions {
  rate: number;
  volume: number;
  voiceURI: string | null;
}

export class Speaker {
  private voices: SpeechSynthesisVoice[] = [];
  private current: { id: number; u: SpeechSynthesisUtterance; retried: boolean; timer: number } | null = null;
  onEnded: (id: number) => void = () => {};
  onVoices: (v: SpeechSynthesisVoice[]) => void = () => {};

  constructor(private opts: SpeakerOptions) {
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

  setOptions(o: SpeakerOptions) {
    this.opts = o;
  }

  koreanVoices(): SpeechSynthesisVoice[] {
    return this.voices.filter((v) => v.lang.toLowerCase().replace("_", "-").startsWith("ko"));
  }

  private pickVoice(): SpeechSynthesisVoice | null {
    const ko = this.koreanVoices();
    return ko.find((v) => v.voiceURI === this.opts.voiceURI) ?? ko.find((v) => v.lang === "ko-KR") ?? ko[0] ?? null;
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
  say(text: string) {
    this.speak(0, text);
  }

  speak(id: number, text: string, retried = false) {
    if (!Speaker.supported()) {
      this.onEnded(id);
      return;
    }
    this.finishCurrent(false);
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "ko-KR";
    u.rate = this.opts.rate;
    u.volume = this.opts.volume;
    const v = this.pickVoice();
    if (v) u.voice = v;
    // 취소된 이전 발화의 onerror가 늦게 와도 지금 발화를 끝내지 않도록 발화 객체로 구분한다.
    const done = () => {
      if (this.current?.u === u) this.finishCurrent(true);
    };
    u.onend = done;
    u.onerror = done;
    // 글자당 약 0.25초 + 여유. 넘기면 멈춘 것으로 본다.
    const limit = 2500 + (text.length * 250) / Math.max(0.5, this.opts.rate);
    const timer = window.setTimeout(() => {
      if (this.current?.u !== u) return;
      if (!this.current.retried) {
        speechSynthesis.cancel();
        this.speak(id, text, true);
      } else this.finishCurrent(true);
    }, limit);
    this.current = { id, u, retried, timer };
    // Chromium: 한참 쉬고 나면 paused 상태로 굳는 경우가 있어 resume을 먼저 부른다.
    speechSynthesis.resume();
    speechSynthesis.speak(u);
  }

  cancel() {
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
