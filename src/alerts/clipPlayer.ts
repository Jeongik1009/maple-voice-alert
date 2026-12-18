import { CLIP_IDS, MAX_CLIP_BYTES, MAX_CLIP_SEC } from "./clips";
import { deleteClip, listClips, putClip, type VoiceClip } from "../storage/db";
import { BUILT_IN_CLIPS } from "./builtInClips";

/**
 * 녹음 파일 재생기(메인 스레드). IndexedDB의 녹음을 object URL로 들고 있다가 조각을 차례로 튼다.
 * 재생은 <audio> 하나로 한다(브라우저 자동 재생 정책: "사냥 시작" 클릭 이후라 허용됨).
 */
export interface ClipInfo {
  id: string;
  name: string;
  durationSec: number;
  url: string;
  /** 사이트에 같이 실린 기본 녹음(내 녹음 파일이 없을 때 씀) */
  builtIn?: boolean;
}

export class ClipPlayer {
  private clips = new Map<string, ClipInfo>();
  private audio: HTMLAudioElement | null = null;
  private playing: { stop: () => void } | null = null;
  volume = 1;

  get available(): ReadonlySet<string> {
    return new Set(this.clips.keys());
  }

  list(): ClipInfo[] {
    return [...this.clips.values()];
  }

  /** 기본 녹음을 먼저 깔고, 내 녹음 파일이 있으면 그 칸을 덮는다 */
  async load() {
    for (const c of this.clips.values()) if (!c.builtIn) URL.revokeObjectURL(c.url);
    this.clips.clear();
    for (const b of BUILT_IN_CLIPS) this.clips.set(b.id, { ...b, builtIn: true });
    try {
      for (const c of await listClips()) this.add(c);
    } catch {
      /* IndexedDB 사용 불가: 기본 녹음과 기계 음성만 */
    }
  }

  private add(c: VoiceClip) {
    this.clips.set(c.id, { id: c.id, name: c.name, durationSec: c.durationSec, url: URL.createObjectURL(c.audio) });
  }

  /** 파일을 검사(크기·재생 가능·길이)하고 저장한다. 실패하면 이유를 던진다. */
  async save(id: string, file: File) {
    if (!CLIP_IDS.has(id)) throw new Error("알 수 없는 칸");
    if (file.size > MAX_CLIP_BYTES) throw new Error(`파일이 너무 큽니다(최대 ${MAX_CLIP_BYTES / 1024 / 1024}MB)`);
    const durationSec = await probeDuration(file);
    if (durationSec > MAX_CLIP_SEC) throw new Error(`녹음이 너무 깁니다(최대 ${MAX_CLIP_SEC}초, 이 파일 ${durationSec.toFixed(1)}초)`);
    const clip: VoiceClip = { id, name: file.name, durationSec, audio: file, createdAt: Date.now() };
    await putClip(clip);
    const old = this.clips.get(id);
    if (old && !old.builtIn) URL.revokeObjectURL(old.url);
    this.add(clip);
  }

  /** 내 녹음 파일을 지운다. 그 칸에 기본 녹음이 있으면 기본 녹음으로 돌아간다. */
  async remove(id: string) {
    const old = this.clips.get(id);
    if (!old || old.builtIn) return;
    await deleteClip(id);
    URL.revokeObjectURL(old.url);
    this.clips.delete(id);
    const b = BUILT_IN_CLIPS.find((x) => x.id === id);
    if (b) this.clips.set(id, { ...b, builtIn: true });
  }

  /**
   * 조각을 차례로 튼다. 끝나면 onDone(true), 재생 실패면 onDone(false)(호출한 쪽이 기계 음성으로 대신 말한다).
   * 멈춤(stop)하면 아무것도 부르지 않는다.
   */
  play(ids: readonly string[], onDone: (ok: boolean) => void, onStart?: () => void) {
    this.stop();
    const a = (this.audio ??= new Audio());
    let i = 0;
    let stopped = false;
    let timer = 0;
    const finish = (ok: boolean) => {
      if (stopped) return;
      stopped = true;
      clearTimeout(timer);
      a.onended = a.onerror = null;
      this.playing = null;
      onDone(ok);
    };
    const next = () => {
      if (stopped) return;
      if (i >= ids.length) return finish(true);
      const c = this.clips.get(ids[i++]);
      if (!c) return finish(false);
      a.src = c.url;
      a.volume = Math.max(0, Math.min(1, this.volume));
      a.onended = next;
      a.onerror = () => finish(false);
      clearTimeout(timer);
      // 끝 신호가 안 오는 경우 대비: 길이 + 2초
      timer = window.setTimeout(next, ((c.durationSec > 0 ? c.durationSec : MAX_CLIP_SEC) + 2) * 1000);
      a.play().then(
        () => i === 1 && onStart?.(),
        () => finish(false),
      );
    };
    this.playing = {
      stop: () => {
        stopped = true;
        clearTimeout(timer);
        a.onended = a.onerror = null;
        a.pause();
        this.playing = null;
      },
    };
    next();
  }

  stop() {
    this.playing?.stop();
  }

  /** 설정 화면의 "들어 보기" */
  preview(id: string) {
    this.play([id], () => {});
  }
}

function probeDuration(file: Blob): Promise<number> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const a = new Audio();
    const done = (f: () => void) => {
      URL.revokeObjectURL(url);
      f();
    };
    a.preload = "metadata";
    a.onloadedmetadata = () => done(() => resolve(Number.isFinite(a.duration) ? a.duration : 0));
    a.onerror = () => done(() => reject(new Error("재생할 수 없는 파일입니다(mp3·wav·m4a·ogg를 쓰세요)")));
    a.src = url;
  });
}
