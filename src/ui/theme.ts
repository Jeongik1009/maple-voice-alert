import type { ThemeSetting } from "../storage/settings";

const darkQuery = () => (typeof window !== "undefined" && window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null);

/** "system"이면 Windows 밝기 설정을 따른다. */
export function resolveTheme(t: ThemeSetting): "light" | "dark" {
  return t === "system" ? (darkQuery()?.matches ? "dark" : "light") : t;
}

/** 메인 창과 PiP 창 문서에 같은 테마를 건다. */
export function applyTheme(doc: Document, t: ThemeSetting) {
  const r = resolveTheme(t);
  doc.documentElement.dataset.theme = r;
  doc.documentElement.style.colorScheme = r;
}

/** Windows 테마가 바뀌면 다시 적용한다. 해제 함수를 돌려준다. */
export function onSystemThemeChange(cb: () => void): () => void {
  const q = darkQuery();
  if (!q) return () => {};
  q.addEventListener("change", cb);
  return () => q.removeEventListener("change", cb);
}
