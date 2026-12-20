import { useEffect, useRef } from "preact/hooks";
import type { Rect } from "../core/image";
import type { Controller, DebugFrame } from "./controller";
import type { MatchClass } from "../detectors/buffbar/matcher";

const CELL_LABEL: Record<MatchClass, string> = {
  SOL_JANUS: "야누스",
  ERDA_FOUNTAIN: "파운틴",
  EXP_COUPON_3X: "3배",
  EXP_COUPON_4X: "4배",
  WEALTH_POTION: "재획비",
  SMALL_WEALTH_POTION: "소형",
  UNKNOWN: "",
};

/**
 * 화면 공유 미리보기 + 디버그 오버레이(FR-11.3): 분석 중인 프레임 축소본(1초에 한 장)을 보여 주고,
 * boxes가 켜져 있으면 게임 영역·앵커·ROI를 그린다.
 * 버프창 칸: 분류한 아이콘은 색 상자 + 이름·판독 숫자, 모르는 아이콘(UNKNOWN)은 옅은 상자.
 * 사냥 멈춤(M2): 판정 영역(흰 점선), 빼는 영역, EXP 글자 줄, 새로 생긴 데미지 획 픽셀(빨간 점).
 * 룬(M3): 미니맵 영역과 룬 후보. 거짓말 탐지기(M4): 단서 2개 이상 후보(빨강), 단서 1개(옅은 점선).
 */
export function DebugOverlay({ c, boxes }: { c: Controller; boxes: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const boxesRef = useRef(boxes);
  boxesRef.current = boxes;
  useEffect(() => {
    c.onDebugFrame = (f) => {
      const cv = ref.current;
      if (cv) drawOverlay(cv, f, boxesRef.current);
      f.bmp.close();
    };
    return () => {
      c.onDebugFrame = (f) => f.bmp.close();
    };
  }, [c]);
  return <canvas ref={ref} class="overlay" data-testid="overlay" width={960} height={540} />;
}

export function drawOverlay(cv: HTMLCanvasElement, f: DebugFrame, boxes = true) {
  cv.width = f.bmp.width;
  cv.height = f.bmp.height;
  const ctx = cv.getContext("2d")!;
  ctx.drawImage(f.bmp, 0, 0);
  const k = f.bmp.width / f.frameW;
  const box = (
    r: Rect | null | undefined,
    color: string,
    label: string,
    dash: number[] = [],
    at: "top" | "bottom" = "top",
  ) => {
    if (!r) return;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.setLineDash(dash);
    ctx.strokeRect(r.left * k, r.top * k, (r.right - r.left) * k, (r.bottom - r.top) * k);
    ctx.font = "bold 13px sans-serif";
    ctx.fillStyle = color;
    // 위쪽에 자리가 없으면 상자 안쪽에, "bottom"이면 아래쪽 안쪽에 쓴다.
    const y = at === "bottom" ? r.bottom * k - 5 : r.top * k >= 16 ? r.top * k - 3 : r.top * k + 15;
    ctx.fillText(label, r.left * k + 4, Math.min(cv.height - 4, y));
    ctx.restore();
  };
  if (!boxes) return;
  const L = f.layout;
  if (!L) {
    ctx.fillStyle = "rgba(0,0,0,0.6)";
    ctx.fillRect(0, 0, cv.width, 34);
    ctx.fillStyle = "#f87171";
    ctx.font = "bold 20px sans-serif";
    ctx.fillText(`게임 영역을 찾는 중… (${f.frameW}×${f.frameH})`, 10, 24);
    return;
  }
  box(L.content, "#9ca3af", "", [6, 4]);
  box(L.game, "#4ade80", `게임 영역 ${L.game.right - L.game.left}×${L.game.bottom - L.game.top}`, [], "bottom");
  // 미니맵: 룬 판정이 지금 보는 영역(자동은 하늘색, 직접 지정은 주황). 아직 없으면 처음 찾은 테두리.
  const live = f.rune?.minimap;
  if (live) box(live, f.rune!.source === "manual" ? "#f59e0b" : "#22d3ee", f.rune!.source === "manual" ? "미니맵(직접 지정)" : "미니맵");
  else {
    const mm = L.anchors.minimap;
    box(
      { left: mm.left ?? L.game.left, top: mm.top, right: mm.right ?? L.game.left + 200, bottom: mm.bottom },
      "#22d3ee",
      "미니맵 테두리",
    );
  }
  for (const h of f.rune?.hits ?? [])
    box({ left: h.cx - 6, top: h.cy - 6, right: h.cx + 7, bottom: h.cy + 7 }, h.ok ? "#ff3bf5" : "rgba(255,255,255,0.6)", h.ok ? "룬" : "", h.ok ? [] : [2, 2]);
  const LIE_LABEL: Record<string, string> = { COUNTDOWN_TEXT: "클릭형", TEXT_CAPTCHA: "한글 입력", BLUE_CAPTCHA: "한글 입력(파란 판)", SENTENCE: "문장", MUSHROOM: "비올레타", LD_WINDOW: "LIE DETECTOR" };
  for (const h of f.lie?.hits ?? [])
    box(h.box, h.ok ? "#ef4444" : "rgba(255,180,180,0.55)", h.ok ? `탐지기? ${LIE_LABEL[h.type] ?? h.type}` : "", h.ok ? [] : [3, 3]);
  const sb = L.anchors.statusBars;
  box({ left: sb.left, top: sb.hpTop, right: sb.left + 190, bottom: sb.mpBottom }, "#f87171", "HP/MP");
  if (f.rois) {
    box(f.rois.buffBar, "#fbbf24", "버프창 ROI", [4, 3]);
    box(f.rois.minimapSearch, "#60a5fa", "미니맵 탐색", [4, 3], "bottom");
  }
  if (f.hunt) {
    box(f.hunt.area, "rgba(255,255,255,0.7)", "사냥 판정 영역", [2, 4], "bottom");
    box(f.hunt.exp, "#e879f9", "EXP", [4, 3]);
    ctx.save();
    ctx.fillStyle = "#ff3b3b";
    const p = f.hunt.points;
    for (let i = 0; i < p.length; i += 2) ctx.fillRect(p[i] * k - 1, p[i + 1] * k - 1, 3, 3);
    ctx.restore();
  }
  // 버프창 칸
  ctx.save();
  ctx.font = "bold 11px sans-serif";
  for (const cell of f.cells ?? []) {
    const known = cell.cls !== "UNKNOWN";
    ctx.strokeStyle = known ? "#34d399" : "rgba(255,255,255,0.35)";
    ctx.lineWidth = known ? 2 : 1;
    ctx.strokeRect(cell.x * k, cell.y * k, cell.w * k, cell.h * k);
    if (!known) continue;
    const label = `${CELL_LABEL[cell.cls]} ${cell.text ?? "?"}`;
    const tw = ctx.measureText(label).width + 6;
    const lx = Math.min(cv.width - tw, Math.max(0, cell.x * k));
    const ly = (cell.y + cell.h) * k + 1;
    ctx.fillStyle = "rgba(6,40,30,0.85)";
    ctx.fillRect(lx, ly, tw, 15);
    ctx.fillStyle = "#a7f3d0";
    ctx.fillText(label, lx + 3, ly + 12);
  }
  ctx.restore();
}
