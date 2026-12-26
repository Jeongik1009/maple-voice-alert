import type { Controller, UiState } from "./controller";
import { useStore } from "./store";
import type { BuffStatus, StatusSnapshot } from "../worker/protocol";
import { READY, buffsOf, endingBuffs, fmtRecast, fmtRemain, huntText, recastSec, runeText, timerText } from "./alertRows";
import { CLASS_NAME } from "../detectors/buffbar/matcher";
import { Icon } from "./icons";

export const SESSION_TEXT = { idle: "정지", waiting: "대기 중", running: "감시 중" } as const;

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
  return { text: t, cls: t === "감시 중" ? "ok" : t === "정지" ? "" : "warn" };
}

/** 화면에 띄울 알림(P0~P3), 우선순위 순. 확인한 알림은 같은 우선순위 안에서 뒤로. */
export function visibleAlerts(s: StatusSnapshot | null) {
  return (s?.alerts ?? [])
    .filter((a) => a.priority <= 3)
    .sort((a, b) => a.priority - b.priority || Number(a.acked) - Number(b.acked));
}

const PRIORITY_LABEL = ["긴급", "확인 필요", "알림", "알림"];

/**
 * 상태창 가운데 큰 칸. 지금 가장 중요한 것 하나만 크게 보여 준다.
 * 활성 알림 > 지금 재설치할 스킬 > 알림이 울린(곧 끝나는) 버프의 남은 초 > 재설치가 가장 가까운 스킬 > 알리미 상태.
 */
export interface Hero {
  tone: "idle" | "ok" | "warn" | "p0" | "p1" | "p2" | "p3";
  label: string;
  /** 숫자(남은 초)면 아주 크게, 글자면 조금 작게 */
  num?: string;
  unit?: string;
  word?: string;
  caption: string;
  /** 큰 칸에 띄운 스킬·버프(아래 줄에 또 쓰지 않으려고) */
  cls?: BuffStatus["cls"];
}

export function heroOf(st: Pick<UiState, "sessionOn" | "status" | "settings">): Hero {
  const top = visibleAlerts(st.status)[0];
  if (top) {
    return {
      tone: `p${top.priority}` as Hero["tone"],
      label: PRIORITY_LABEL[top.priority] ?? "알림",
      word: top.text,
      caption: top.acked ? "확인함 · 해결되면 사라집니다" : "확인을 누르면 반복을 멈춥니다",
    };
  }
  if (!st.sessionOn) return { tone: "idle", label: "알리미", word: "정지", caption: "메인 화면에서 사냥 시작을 누르세요" };
  if (st.status?.session !== "running") return { tone: "warn", label: "알리미", word: "대기 중", caption: "게임 화면을 확인하고 있습니다" };
  // 스킬은 늘 "재설치까지"(남은 지속시간 − 알림 기준)를 보여 준다. 버프는 알림이 울리는 때(알림 기준 안)부터만 띄운다:
  // 그 전부터 띄우면 야누스 시간을 가린다(2026-12-24 사용자 요청).
  const skill = (st.status.buffs ?? [])
    .filter((b) => recastSec(b, st.settings) !== null && b.precision === "second" && b.remainingSec > 0)
    .sort((a, b) => recastSec(a, st.settings)! - recastSec(b, st.settings)!)[0];
  if (skill && fmtRecast(skill, st.settings) === "지금")
    return { tone: "ok", label: CLASS_NAME[skill.cls], word: "지금 재설치", caption: "다시 설치할 때입니다", cls: skill.cls };
  const ending = endingBuffs(st.status, st.settings)[0];
  const next = ending ?? skill;
  if (next) {
    const txt = fmtRecast(next, st.settings);
    const short = txt.endsWith("초");
    return {
      tone: "ok",
      label: CLASS_NAME[next.cls],
      num: short ? txt.slice(0, -1) : txt,
      unit: short ? "초" : "",
      caption: ending ? "뒤에 꺼집니다" : "재설치까지",
      cls: next.cls,
    };
  }
  return { tone: "ok", label: "알리미", word: "감시 중", caption: "알림이 생기면 여기에 크게 표시합니다" };
}

function Tile({ label, value, tone = "" }: { label: string; value: string; tone?: string }) {
  return (
    <div class="tile">
      <span class="tile-label">{label}</span>
      <span class={`tile-value ${tone}`}>{value}</span>
    </div>
  );
}

/** PiP 상태창(FR-9). */
export function StatusView({ c }: { c: Controller }) {
  const st = useStore(c.store);
  const s = st.status;
  const hero = heroOf(st);
  const rest = visibleAlerts(s).slice(1);
  // 알림이 울린 버프가 여럿이거나 큰 칸을 다른 것이 쓰고 있으면 한 줄로 남은 초를 보여 준다
  const ending = st.sessionOn && s?.session === "running" ? endingBuffs(s, st.settings).filter((b) => b.cls !== hero.cls) : [];
  const muted = !!s && s.mutedForMs > 0;
  const en = st.settings.enabled;
  const pending = (k: keyof typeof READY) => (READY[k] ? "—" : "준비 중");
  const remain = (k: keyof typeof READY) => (READY[k] ? (buffsOf(k, s).length ? timerText(k, s, st.settings) : "—") : "준비 중");
  const hunt = st.sessionOn ? huntText(s?.hunting ?? null, st.settings.stopThresholdSec) : { text: "대기", tone: "" as const };
  const rn = st.sessionOn ? runeText(s?.rune ?? null) : { text: "대기", tone: "" as const };
  const tileTone = (t: string) => (t === "ok" ? "" : t === "bad" || t === "warn" ? t : "muted");
  // 쿠폰·비약 칸: 둘 중 먼저 끝나는 것
  const cp = [...(en.coupon ? buffsOf("coupon", s) : []), ...(en.potion ? buffsOf("potion", s) : [])].sort((a, b) => a.remainingSec - b.remainingSec)[0];
  return (
    <div class={`pip tone-${hero.tone}`} style={{ "--scale": String(st.settings.pipFontScale) }}>
      {/* 알림이 울릴 때마다 베이지의 보색(푸른색)으로 살짝 깜빡인다. key가 바뀌면 애니메이션을 처음부터 다시 튼다. */}
      {st.flash > 0 && <div key={st.flash} class="pip-flash" data-testid="pip-flash" aria-hidden="true" />}
      <div class="pip-top">
        <span class="eyebrow">사냥 알리미</span>
        {/* 사냥 중에는 앱 탭을 보지 않으므로 상태창에도 알린다(옛 버전으로 계속 돌던 진단, 2026-12-26) */}
        {st.updateAvailable && (
          <span class="pip-update" data-testid="pip-update" title="사냥을 정지한 뒤 앱 탭을 새로고침하면 적용됩니다">
            새 버전 있음
          </span>
        )}
        {muted && (
          <span class="pip-muted">
            <Icon name="mute" size={14} /> {fmtMs(s.mutedForMs)}
          </span>
        )}
        <button class="icon-btn" aria-label="상태창 닫기" onClick={() => c.pipWindow?.close()}>
          <Icon name="x" />
        </button>
      </div>

      <div class="hero" role={hero.tone.startsWith("p") ? "alert" : "status"}>
        <div class="hero-label">{hero.label}</div>
        {hero.num !== undefined ? (
          <div class="hero-num">
            {hero.num}
            <span class="hero-unit">{hero.unit}</span>
          </div>
        ) : (
          <div class="hero-word">{hero.word}</div>
        )}
        <div class="hero-caption">{hero.caption}</div>
      </div>

      {rest.map((a) => (
        <div key={a.key} class={`mini-alert p${a.priority}`}>
          {a.text}
        </div>
      ))}
      {ending.map((b) => (
        <div key={b.cls} class="mini-alert ending" data-testid="pip-ending">
          {CLASS_NAME[b.cls]} <b>{fmtRemain(b)}</b>
        </div>
      ))}

      <div class="tiles">
        {/* 남은 시간·상태가 있는 것만 칸으로 둔다. 게임 화면을 못 찾으면 경고가 가운데 큰 칸에 뜨므로 따로 칸을 두지 않는다(v0.8.1 사용자 요청). 사냥 멈춤·거짓말 탐지기 경고는 생기면 가운데 큰 칸에 뜬다. */}
        {en.janus && <Tile label="야누스 재설치까지" value={remain("janus")} tone={buffsOf("janus", s).length ? "" : "muted"} />}
        {en.fountain && <Tile label="파운틴 재설치까지" value={remain("fountain")} tone={buffsOf("fountain", s).length ? "" : "muted"} />}
        {(en.coupon || en.potion) && (
          <Tile label={cp ? CLASS_NAME[cp.cls].replace("재물 획득의 비약", "재획비").replace("경험치 ", "") : "쿠폰·비약"} value={cp ? fmtRemain(cp) : "—"} tone={cp ? "" : "muted"} />
        )}
        {en.stop && <Tile label="사냥" value={hunt.text} tone={tileTone(hunt.tone)} />}
        {en.rune && <Tile label="룬" value={READY.rune ? rn.text.replace(" · 직접 지정", "") : pending("rune")} tone={tileTone(rn.tone)} />}
      </div>

      <div class="pip-actions">
        <button onClick={() => c.ack()} title="지금 반복 중인 알림을 멈춥니다">
          <Icon name="check" size={15} />
          확인
        </button>
        {muted ? (
          <button onClick={() => c.unmute()}>
            <Icon name="volume" size={15} />
            소리 켜기
          </button>
        ) : (
          <button onClick={() => c.mute()} title="사냥 멈춤·룬·스킬·버프 음성을 잠시 끕니다">
            <Icon name="mute" size={15} />
            음소거
          </button>
        )}
        <button class="danger" onClick={() => c.stopSession()} disabled={!st.sessionOn}>
          <Icon name="stop" size={15} />
          정지
        </button>
      </div>

      {s && st.sessionOn && (
        <div class="pip-debug">
          분석 {s.tick.avgMs}ms · {s.fps}fps · 지연 {s.latencyMs}ms
          {s.slow ? " · 처리 지연" : ""}
          {s.hidden ? ` · 탭 숨김 ${fmtMs(s.hiddenForMs)}` : ""}
          {s.hunting ? ` · 최장 공백 ${s.hunting.longestGapSec.toFixed(1)}초` : ""}
        </div>
      )}
    </div>
  );
}
