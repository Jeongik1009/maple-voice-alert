import type { FrameSource } from "./FrameSource";

/**
 * 메이플 창 공유(FR-1.1~1.2). 사용자는 공유 창의 "창" 탭에서 메이플 창을 골라야 한다.
 * - monitorTypeSurfaces: "exclude" → 전체 화면은 목록에서 뺀다(PiP가 게임을 덮어 인식을 방해하므로).
 * - cursor: "never" → 지원되면 커서를 빼고, 아니면 무시된다(인식기는 커서 가림을 견디게 만든다).
 * - 해상도는 지정하지 않는다. 프레임 크기로 자동 판단한다(FR-1.3).
 */
export async function startDisplaySource(): Promise<FrameSource> {
  const stream = await navigator.mediaDevices.getDisplayMedia({
    video: {
      displaySurface: "window",
      cursor: "never",
      frameRate: { ideal: 10, max: 15 },
    },
    audio: false,
    monitorTypeSurfaces: "exclude",
    selfBrowserSurface: "exclude",
    surfaceSwitching: "include",
  });
  const track = stream.getVideoTracks()[0];
  try {
    // 일부 브라우저는 contentHint로 텍스트·UI 화질을 우선한다.
    track.contentHint = "detail";
  } catch {
    /* 무시 */
  }
  return {
    kind: "display",
    label: track.label || "화면 공유",
    track,
    info: () => {
      const s = track.getSettings();
      return {
        label: track.label,
        displaySurface: s.displaySurface ?? null,
        cursor: s.cursor ?? "지원 안 함(설정값 없음)",
        width: s.width ?? null,
        height: s.height ?? null,
        frameRate: s.frameRate ?? null,
        constraintsSupported: navigator.mediaDevices.getSupportedConstraints(),
      };
    },
    stop: () => track.stop(),
  };
}

/** 전체 화면을 공유했는지(경고 표시용). */
export function isWindowSurface(src: FrameSource): boolean {
  const s = src.track.getSettings().displaySurface;
  return s === undefined || s === "window";
}
