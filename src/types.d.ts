// 표준 lib.dom에 아직 없는 API의 최소 선언.

interface MediaStreamTrackProcessorInit {
  track: MediaStreamTrack;
  maxBufferSize?: number;
}
declare class MediaStreamTrackProcessor {
  constructor(init: MediaStreamTrackProcessorInit);
  readonly readable: ReadableStream<VideoFrame>;
}

interface DocumentPictureInPictureOptions {
  width?: number;
  height?: number;
  disallowReturnToOpener?: boolean;
}
interface DocumentPictureInPicture extends EventTarget {
  requestWindow(options?: DocumentPictureInPictureOptions): Promise<Window>;
  readonly window: Window | null;
}
interface Window {
  documentPictureInPicture?: DocumentPictureInPicture;
}

interface DisplayMediaStreamOptions {
  monitorTypeSurfaces?: "include" | "exclude";
  selfBrowserSurface?: "include" | "exclude";
  surfaceSwitching?: "include" | "exclude";
  systemAudio?: "include" | "exclude";
}
interface MediaTrackConstraintSet {
  cursor?: ConstrainDOMString;
  displaySurface?: ConstrainDOMString;
}
interface MediaTrackSettings {
  cursor?: string;
  displaySurface?: string;
}

interface HTMLCanvasElement {
  captureStream(frameRate?: number): MediaStream;
}
interface HTMLMediaElement {
  captureStream(): MediaStream;
}
