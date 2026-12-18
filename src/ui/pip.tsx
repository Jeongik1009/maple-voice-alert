import { render } from "preact";
import type { Controller } from "./controller";
import { StatusView } from "./StatusView";
import css from "./style.css?inline";
import { applyTheme } from "./theme";

/**
 * 항상 위에 떠 있는 상태창(FR-9). Document Picture-in-Picture가 없으면 일반 팝업 창으로 대신한다.
 * 반드시 클릭 핸들러에서 불러야 한다.
 */
export async function openPip(c: Controller): Promise<void> {
  if (c.pipWindow && !c.pipWindow.closed) {
    c.pipWindow.focus();
    return;
  }
  const width = Math.round(340 * c.store.get().settings.pipFontScale);
  const height = Math.round(520 * c.store.get().settings.pipFontScale);
  let win: Window | null = null;
  if (window.documentPictureInPicture) {
    win = await window.documentPictureInPicture.requestWindow({ width, height });
  } else {
    win = window.open("", "mva-status", `popup,width=${width},height=${height}`);
  }
  if (!win) throw new Error("상태창을 열지 못했습니다(팝업 차단 확인).");
  const doc = win.document;
  doc.title = "사냥 알리미";
  const style = doc.createElement("style");
  style.textContent = css;
  doc.head.appendChild(style);
  doc.body.className = "pip-body";
  applyTheme(doc, c.store.get().settings.theme);
  doc.body.innerHTML = "";
  const root = doc.createElement("div");
  doc.body.appendChild(root);
  render(<StatusView c={c} />, root);
  c.pipWindow = win;
  c.store.set({ pipOpen: true });
  win.addEventListener("pagehide", () => {
    render(null, root);
    c.pipWindow = null;
    c.store.set({ pipOpen: false });
  });
}
