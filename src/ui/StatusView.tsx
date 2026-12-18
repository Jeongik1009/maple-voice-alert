import type { Controller } from "./controller";
import { useStore } from "./store";
import type { StatusSnapshot } from "../worker/protocol";

export const SESSION_TEXT = { idle: "정지", waiting: "대기 중", running: "판정 중" } as const;

export function fmtMs(ms: number) {
  const s = Math.ceil(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export function layoutText(s: StatusSnapshot | null) {
  if (!s || s.source !== "live") return { text: "공유 안 됨", cls: "bad" };
  if (s.layout === "ok") return { text: "찾음", cls: "ok" };
  if (s.layout === "lost") return { text: "못 찾음", cls: "bad" };
  return { text: "찾는 중", cls: "warn" };
}

export function sessionText(sessionOn: boolean, s: StatusSnapshot | null) {
  const t = sessionOn ? SESSION_TEXT[s?.session ?? "waiting"] : "정지";
  return { text: t, cls: t === "판정 중" ? "ok" : t === "정지" ? "" : "warn" };
}

/**
 * 세션 상태와 활성 알림. PiP 창과 메인 화면이 같이 쓴다.
 * 스킬·버프 남은 시간 줄은 M1에서 채운다.
 */
export function StatusView({ c }: { c: Controller }) {
  const st = useStore(c.store);
  const s = st.status;
  const lay = layoutText(s);
  const ses = sessionText(st.sessionOn, s);
  const banners = (s?.alerts ?? []).filter((a) => a.priority <= 3);
  const muted = !!s && s.mutedForMs > 0;
  return (
    <div class="status" style={{ "--scale": String(st.settings.pipFontScale) }}>
      {banners.map((a) => (
        <div key={a.key} class={`banner p${a.priority}${a.acked ? " acked" : ""}`} role="alert">
          {a.text}
          {a.acked && <small>확인함</small>}
        </div>
      ))}
      <div class="line">
        <span class="label">세션</span>
        <span class={`val ${ses.cls}`}>{ses.text}</span>
      </div>
      <div class="line">
        <span class="label">게임 화면</span>
        <span class={`val ${lay.cls}`}>{lay.text}</span>
      </div>
      <div class="line">
        <span class="label">솔 야누스</span>
        <span class="val muted">—</span>
      </div>
      <div class="line">
        <span class="label">에르다 파운틴</span>
        <span class="val muted">—</span>
      </div>
      <div class="line">
        <span class="label">버프·쿠폰</span>
        <span class="val muted">다음 단계에서 표시</span>
      </div>
      <div class="line">
        <span class="label">미니맵</span>
        <span class="val muted">{s?.minimap ?? "준비 중"}</span>
      </div>
      {muted && (
        <div class="line">
          <span class="label">음소거</span>
          <span class="val warn">{fmtMs(s.mutedForMs)} 남음</span>
        </div>
      )}
      <div class="buttons">
        <button onClick={() => c.ack()} title="지금 반복 중인 알림을 멈춥니다">
          확인
        </button>
        {muted ? (
          <button onClick={() => c.unmute()}>음소거 해제</button>
        ) : (
          <button onClick={() => c.mute()} title="사냥 멈춤·룬·스킬·버프 음성을 잠시 끕니다">
            음소거
          </button>
        )}
        <button class="danger" onClick={() => c.stopSession()} disabled={!st.sessionOn}>
          정지
        </button>
      </div>
      {s && st.sessionOn && (
        <div class="debug">
          분석 {s.tick.avgMs}ms 간격 · {s.fps}fps · 지연 {s.latencyMs}ms
          {s.slow ? " · 처리 지연" : ""}
          {s.hidden ? ` · 탭 숨김 ${fmtMs(s.hiddenForMs)}` : ""}
        </div>
      )}
    </div>
  );
}
