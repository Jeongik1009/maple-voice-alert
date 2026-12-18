/**
 * 프레임 소스. 실제 화면 공유와 재생(녹화 영상·이미지)이 모두 MediaStreamTrack 하나를 내놓으므로
 * Worker 쪽은 어떤 소스인지 모른 채 같은 경로로 분석한다(SPEC §4 [필수]).
 */
export interface FrameSource {
  kind: "display" | "replay";
  label: string;
  track: MediaStreamTrack;
  /** 진단 리포트용 정보(트랙 설정 등) */
  info(): Record<string, unknown>;
  stop(): void;
}

export type ToWorkerPoster = (msg: unknown, transfer?: Transferable[]) => void;

/**
 * 소스를 Worker에 연결한다.
 * - MediaStreamTrackProcessor가 있으면(Edge·Chrome) 프레임 스트림을 Worker로 넘긴다. 가려진 탭에서도 멈추지 않는다.
 * - 없으면 <video>에서 일정 간격으로 ImageBitmap을 떠서 보낸다(가려진 탭에서 느려질 수 있음).
 * 반환값: 연결 해제 함수와 사용한 경로.
 */
export function connectSource(src: FrameSource, post: ToWorkerPoster): { mode: "processor" | "fallback"; disconnect: () => void } {
  const onEnded = () => post({ t: "sourceEnded" });
  src.track.addEventListener("ended", onEnded);
  if (typeof MediaStreamTrackProcessor !== "undefined") {
    const p = new MediaStreamTrackProcessor({ track: src.track, maxBufferSize: 2 });
    post({ t: "source", readable: p.readable }, [p.readable as unknown as Transferable]);
    return { mode: "processor", disconnect: () => src.track.removeEventListener("ended", onEnded) };
  }
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.srcObject = new MediaStream([src.track]);
  void video.play();
  const timer = window.setInterval(async () => {
    if (video.readyState < 2 || src.track.readyState === "ended") return;
    try {
      const bmp = await createImageBitmap(video);
      post({ t: "bitmap", bmp }, [bmp]);
    } catch {
      /* 프레임이 아직 없음 */
    }
  }, 200);
  return {
    mode: "fallback",
    disconnect: () => {
      clearInterval(timer);
      video.srcObject = null;
      src.track.removeEventListener("ended", onEnded);
    },
  };
}
