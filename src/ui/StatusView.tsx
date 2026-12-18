import type { Controller } from "./controller";
import { useStore } from "./store";
import type { StatusSnapshot } from "../worker/protocol";

const SESSION_TEXT = { idle: "정지", waiting: "대기 중", running: "판정 중" } as const;

function fmtMs(ms: number) {
  const s = Math.ceil(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function layoutText(s: StatusSnapshot | null) {
  if (!s || s.source !== "live") return { text: "공유 없음", cls: "bad" };
  if (s.layout === "ok") return { text: "찾음", cls: "ok" };
  if (s.layout === "lost") return { text: "못 찾음", cls: "bad" };
  return { text: "찾는 중", cls: "warn" };
}

/**
 * 세션 상태와 활성 알림. PiP 창과 메인 화면이 같이 쓴다.
 * 스킬·버프 남은 시간 줄은 M1에서 채운다.
 */
export function StatusView({ c, compact = false }: { c: Controller; compact?: boolean }) {
  const st = useStore(c.store);
  const s = st.status;
  const lay = layoutText(s);
  const banners = (s?.alerts ?? []).filter((a) => a.priority <= 3);
  const session = st.sessionOn ? SESSION_TEXT[s?.session ?? "waiting"] : "정지";
  return (
    <div class="status" style={{ "--scale": String(st.settings.pipFontScale) }}>
      {banners.map((a) => (
        <div key={a.key} class={`banner p${a.priority}${a.acked ? " acked" : ""}`}>
          {a.text}
          {a.acked ? " (확인함)" : ""}
        </div>
      ))}
      <div class="line">
        <span class="label">세션</span>
        <span class={`val ${session === "판정 중" ? "ok" : session === "정지" ? "" : "warn"}`}>{session}</span>
      </div>
      <div class="line">
        <span class="label">게임 화면</span>
        <span class={`val ${lay.cls}`}>{lay.text}</span>
      </div>
      <div class="line">
        <span class="label">솔 야누스</span>
        <span class="val">—</span>
      </div>
      <div class="line">
        <span class="label">에르다 파운틴</span>
        <span class="val">—</span>
      </div>
      <div class="line">
        <span class="label">버프·쿠폰</span>
        <span class="val note">M1에서 표시</span>
      </div>
      <div class="line">
        <span class="label">미니맵</span>
        <span class="val note">{s?.minimap ?? "준비 중"}</span>
      </div>
      {s && s.mutedForMs > 0 && (
        <div class="line">
          <span class="label">음소거</span>
          <span class="val warn">{fmtMs(s.mutedForMs)} 남음</span>
        </div>
      )}
      <div class="buttons">
        <button onClick={() => c.ack()}>확인</button>
        {s && s.mutedForMs > 0 ? (
          <button onClick={() => c.unmute()}>음소거 해제</button>
        ) : (
          <button onClick={() => c.mute()}>음소거</button>
        )}
        <button class="danger" onClick={() => c.stopSession()} disabled={!st.sessionOn}>
          정지
        </button>
      </div>
      {!compact && s && (
        <div class="debug">
          분석 주기 {s.tick.avgMs}ms(최대 {s.tick.maxMs}) · 프레임 {s.fps}fps · 지연 {s.latencyMs}ms
          {s.slow ? " · 처리 지연 경고" : ""}
          {s.hidden ? ` · 탭 숨김 ${fmtMs(s.hiddenForMs)}(최대 간격 ${s.tickHidden.maxMs}ms)` : ""}
        </div>
      )}
    </div>
  );
}
