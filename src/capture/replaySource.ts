import type { FrameSource } from "./FrameSource";

/**
 * 재생 모드(FR-11.3, 개발용). 녹화 영상이나 이미지를 MediaStreamTrack으로 바꿔
 * 실제 화면 공유와 똑같은 경로로 분석한다.
 */
export interface ReplayControls {
  /** 프레임 공급을 멈춘다(=게임 화면 멈춤 흉내) / 다시 시작 */
  setPaused(p: boolean): void;
  paused(): boolean;
  /** 이미지 재생: 같은 이미지를 미세하게 흔들어 '움직이는 화면'처럼 보낼지 */
  setJitter(on: boolean): void;
}

export type ReplaySource = FrameSource & ReplayControls;

async function loadImage(file: File): Promise<ImageBitmap> {
  return createImageBitmap(file);
}

/** 이미지 여러 장을 holdSec마다 넘기며 보낸다. 크기가 다른 이미지를 섞으면 해상도 변경 흉내가 된다. */
export async function startImageReplay(files: File[], holdSec = 3, fps = 5): Promise<ReplaySource> {
  const images = await Promise.all(files.map(loadImage));
  const canvas = document.createElement("canvas");
  canvas.width = images[0].width;
  canvas.height = images[0].height;
  const ctx = canvas.getContext("2d")!;
  const stream = canvas.captureStream(fps);
  const track = stream.getVideoTracks()[0];
  let paused = false;
  let jitter = true;
  let tick = 0;
  const started = performance.now();
  const draw = () => {
    if (paused) return;
    const idx = Math.floor((performance.now() - started) / (holdSec * 1000)) % images.length;
    const img = images[idx];
    if (canvas.width !== img.width || canvas.height !== img.height) {
      canvas.width = img.width;
      canvas.height = img.height;
    }
    // 밝기를 아주 조금씩 바꿔 정지 화면 판정(10초 동일)에 걸리지 않게 한다. 앵커 색 허용 오차 안.
    ctx.filter = jitter ? `brightness(${tick++ % 2 ? 1.02 : 0.98})` : "none";
    ctx.drawImage(img, 0, 0);
  };
  draw();
  const timer = window.setInterval(draw, 1000 / fps);
  return {
    kind: "replay",
    label: files.map((f) => f.name).join(", "),
    track,
    info: () => ({ files: files.map((f) => ({ name: f.name, size: f.size })), holdSec, fps }),
    stop: () => {
      clearInterval(timer);
      track.stop();
    },
    setPaused: (p) => {
      paused = p;
    },
    paused: () => paused,
    setJitter: (on) => {
      jitter = on;
    },
  };
}

/** 녹화 영상(mp4/webm)을 반복 재생하며 보낸다. */
export async function startVideoReplay(file: File): Promise<ReplaySource> {
  const video = document.createElement("video");
  video.muted = true;
  video.loop = true;
  video.playsInline = true;
  video.src = URL.createObjectURL(file);
  await video.play();
  const track = video.captureStream().getVideoTracks()[0];
  return {
    kind: "replay",
    label: file.name,
    track,
    info: () => ({ file: file.name, size: file.size, duration: video.duration }),
    stop: () => {
      video.pause();
      track.stop();
      URL.revokeObjectURL(video.src);
    },
    setPaused: (p) => void (p ? video.pause() : video.play()),
    paused: () => video.paused,
    setJitter: () => {},
  };
}
