import { useEffect, useState } from "preact/hooks";
import { SETTING_META, type NumericKey } from "../storage/settings";
import type { Controller } from "./controller";
import { DebugOverlay } from "./DebugOverlay";
import { openPip } from "./pip";
import { layoutText, sessionText, StatusView } from "./StatusView";
import { useStore } from "./store";

/** 큰 −/+ 버튼이 달린 숫자 칸. 손으로 입력해도 되고 버튼으로 바꿔도 된다. */
function Stepper({ c, k }: { c: Controller; k: NumericKey }) {
  const v = useStore(c.store).settings[k];
  const m = SETTING_META[k];
  const set = (x: number) => c.updateSettings({ [k]: Math.round(x / m.step) * m.step });
  const id = `set-${k}`;
  return (
    <div class="field">
      <label for={id}>{m.label}</label>
      <div class="stepper">
        <button type="button" aria-label={`${m.label} 줄이기`} disabled={v <= m.min} onClick={() => set(v - m.step)}>
          −
        </button>
        <input
          id={id}
          type="number"
          inputMode="decimal"
          min={m.min}
          max={m.max}
          step={m.step}
          value={v}
          onChange={(e) => c.updateSettings({ [k]: Number((e.target as HTMLInputElement).value) })}
        />
        <button type="button" aria-label={`${m.label} 늘리기`} disabled={v >= m.max} onClick={() => set(v + m.step)}>
          +
        </button>
        <span class="unit">{m.unit}</span>
      </div>
    </div>
  );
}

const GROUPS: { title: string; keys: NumericKey[] }[] = [
  { title: "스킬·버프 알림", keys: ["janusLeadSec", "fountainLeadSec", "couponLeadSec", "potionLeadSec", "clusterWindowSec"] },
  { title: "사냥 멈춤·룬·거짓말 탐지기", keys: ["stopThresholdSec", "stopRepeatSec", "runeRepeatSec", "lieRepeatSec", "muteMinutes"] },
];

function SettingsCard({ c }: { c: Controller }) {
  const st = useStore(c.store);
  return (
    <section class="card" aria-labelledby="settings-title">
      <h2 id="settings-title">알림 설정</h2>
      <p class="sub">바꾸면 바로 저장되고, 다음에도 그대로 씁니다.</p>
      {GROUPS.map((g) => (
        <div class="group" role="group" aria-label={g.title} key={g.title}>
          <h3>{g.title}</h3>
          {g.keys.map((k) => (
            <Stepper key={k} c={c} k={k} />
          ))}
        </div>
      ))}
      <div class="group" role="group" aria-label="목소리·글씨">
        <h3>목소리·글씨</h3>
        <div class="voice-row">
          <select
            aria-label="목소리"
            value={st.settings.ttsVoice ?? ""}
            onChange={(e) => {
              const v = (e.target as HTMLSelectElement).value || null;
              c.updateSettings({ ttsVoice: v });
              c.previewVoice(v);
            }}
          >
            <option value="">추천 목소리(자동)</option>
            {st.voices.map((v) => (
              <option key={v.uri} value={v.uri}>
                {v.name}
              </option>
            ))}
          </select>
          <button type="button" onClick={() => c.previewVoice(st.settings.ttsVoice)}>
            들어 보기
          </button>
        </div>
        <p class="hint">"자연스러움" 목소리는 인터넷이 필요합니다. 연결이 끊기면 기본 목소리로 대신 말합니다.</p>
        <Stepper c={c} k="ttsRate" />
        <Stepper c={c} k="ttsVolume" />
        <Stepper c={c} k="pipFontScale" />
      </div>
    </section>
  );
}

function ReplayPanel({ c }: { c: Controller }) {
  const st = useStore(c.store);
  const [hold, setHold] = useState(3);
  return (
    <details class="inner">
      <summary>재생 모드(개발·점검용)</summary>
      <p class="hint">
        녹화 영상(mp4/webm) 하나 또는 스크린샷 여러 장을 고르면 실제 공유처럼 분석합니다. 크기가 다른 이미지를 섞으면 해상도 변경을
        흉내 냅니다.
      </p>
      <div class="row">
        <input
          type="file"
          data-testid="replay-files"
          multiple
          accept="image/*,video/*"
          onChange={(e) => c.startReplay([...((e.target as HTMLInputElement).files ?? [])], hold)}
        />
        <label>
          이미지당{" "}
          <input
            type="number"
            min={1}
            max={60}
            value={hold}
            style={{ width: "64px" }}
            onChange={(e) => setHold(Number((e.target as HTMLInputElement).value))}
          />
          초
        </label>
        <button disabled={st.source?.kind !== "replay"} onClick={() => c.setReplayPaused(!st.replayPaused)}>
          {st.replayPaused ? "재생 계속" : "재생 멈춤(화면 멈춤 흉내)"}
        </button>
      </div>
    </details>
  );
}

function Diagnostics({ c }: { c: Controller }) {
  const st = useStore(c.store);
  return (
    <details class="fold">
      <summary>점검·진단</summary>
      <div class="body">
        <div class="row">
          <label class="check">
            <input type="checkbox" data-testid="debug" checked={st.debug} onChange={(e) => c.setDebug((e.target as HTMLInputElement).checked)} />
            인식 영역 보기
          </label>
          <button onClick={() => c.recalibrate()}>게임 화면 다시 찾기</button>
        </div>
        {st.debug && <DebugOverlay c={c} />}
        {st.status && (
          <div class="kv" data-testid="diag">
            <span>프레임 크기</span>
            <span>{st.status.frameSize ? `${st.status.frameSize.w}×${st.status.frameSize.h}` : "—"}</span>
            <span>게임 영역</span>
            <span data-testid="game-rect">{st.status.game ? JSON.stringify(st.status.game) : "—"}</span>
            <span>경고</span>
            <span data-testid="health">{st.status.health.join(", ") || "없음"}</span>
          </div>
        )}
        <div class="row" style={{ marginTop: "14px" }}>
          <button onClick={() => c.saveCurrentFrame()}>현재 화면 저장</button>
          <button onClick={() => c.downloadFrames()} disabled={st.savedFrames === 0}>
            저장한 화면 받기({st.savedFrames}장)
          </button>
          <button class="ghost" onClick={() => c.clearSavedFrames()} disabled={st.savedFrames === 0}>
            모두 지우기
          </button>
          <button class="primary" onClick={() => c.downloadDiagnostics()}>
            진단 리포트 받기
          </button>
        </div>
        {st.log.length > 0 && <div class="log">{st.log.join("\n")}</div>}
        <ReplayPanel c={c} />
      </div>
    </details>
  );
}

function Toast({ c }: { c: Controller }) {
  const msg = useStore(c.store).message;
  useEffect(() => {
    if (!msg) return;
    const t = setTimeout(() => c.store.set({ message: null }), 12000);
    return () => clearTimeout(t);
  }, [msg]);
  if (!msg) return null;
  return (
    <div class="toast" role="status" data-testid="message">
      <span>{msg}</span>
      <button onClick={() => c.store.set({ message: null })}>닫기</button>
    </div>
  );
}

export function App({ c }: { c: Controller }) {
  const st = useStore(c.store);
  const [pipErr, setPipErr] = useState<string | null>(null);
  const shared = !!st.source;
  const ses = sessionText(st.sessionOn, st.status);
  const lay = layoutText(st.status);
  // 지금 할 단계만 강조한다.
  const current = !shared ? 1 : !st.sessionOn ? 2 : !st.pipOpen ? 3 : 0;
  const stepClass = (n: number, done: boolean) => `step${done ? " done" : ""}${current === n ? " current" : ""}`;
  return (
    <>
      <header class="top">
        <div class="inner">
          <h1>메이플 사냥 음성 알리미</h1>
          <div class="pills">
            <span class={`pill ${lay.cls}`}>
              <span class="dot" />
              게임 화면 {lay.text}
            </span>
            <span class={`pill ${ses.cls}`}>
              <span class="dot" />
              {ses.text}
            </span>
          </div>
        </div>
      </header>
      <main>
        <p class="lead">메이플 창을 공유하면 화면을 읽어 음성과 상태창으로 알려 드립니다. 게임에는 아무 입력도 보내지 않습니다.</p>

        <div class="steps">
          <section class={stepClass(1, shared)}>
            <div class="num">{shared ? "✓" : "1"}</div>
            <h3>메이플 창 공유</h3>
            <p class="help">
              공유 창의 <b>"창"</b> 탭에서 <b>MapleStory</b>를 고르세요.
            </p>
            <div class="actions">
              <button class={current === 1 ? "primary" : ""} onClick={() => c.startShare()}>
                {st.source?.kind === "display" ? "다른 창으로" : "창 공유하기"}
              </button>
              {shared && (
                <button class="ghost" onClick={() => c.stopSource()}>
                  공유 끝내기
                </button>
              )}
            </div>
            <div class="state" data-testid="source-label">
              {st.source ? `공유 중${st.source.kind === "replay" ? "(재생)" : ""}${st.source.mode === "fallback" ? " · 대체 경로" : ""}` : "아직 공유 안 함"}
            </div>
            {st.source?.warning && <div class="notice">{st.source.warning}</div>}
          </section>

          <section class={stepClass(2, st.sessionOn)}>
            <div class="num">{st.sessionOn ? "✓" : "2"}</div>
            <h3>사냥 시작</h3>
            <p class="help">"알리미를 시작합니다"가 들리면 준비 완료입니다.</p>
            <div class="actions">
              {st.sessionOn ? (
                <button class="danger" onClick={() => c.stopSession()}>
                  정지
                </button>
              ) : (
                <button class={current === 2 ? "primary" : ""} data-testid="start" onClick={() => c.startSession()}>
                  사냥 시작
                </button>
              )}
            </div>
          </section>

          <section class={stepClass(3, st.pipOpen)}>
            <div class="num">{st.pipOpen ? "✓" : "3"}</div>
            <h3>상태창 띄우기</h3>
            <p class="help">게임 옆에 항상 떠 있는 작은 창입니다. 이 탭은 뒤로 보내도 됩니다.</p>
            <div class="actions">
              <button
                class={current === 3 ? "primary" : ""}
                disabled={st.pipOpen}
                onClick={() => openPip(c).then(() => setPipErr(null), (e: Error) => setPipErr(e.message))}
              >
                {st.pipOpen ? "열려 있음" : "상태창 열기"}
              </button>
            </div>
            {pipErr && <div class="notice">{pipErr}</div>}
          </section>
        </div>

        <div class="columns">
          <div class="status-col">
            <section class="card" aria-labelledby="status-title">
              <h2 id="status-title">지금 상태</h2>
              <p class="sub">상태창에도 같은 내용이 보입니다.</p>
              <StatusView c={c} />
            </section>
          </div>
          <div>
            <SettingsCard c={c} />
            <details class="fold">
              <summary>처음 한 번: Edge 설정</summary>
              <div class="body">
                <ol class="guide">
                  <li>
                    주소창에 <code>edge://settings/system</code>을 입력합니다.
                  </li>
                  <li>
                    <b>효율 모드</b>를 끕니다.
                  </li>
                  <li>
                    "이러한 사이트를 절전 모드로 전환하지 않음"에 <b>이 사이트 주소</b>를 추가합니다.
                  </li>
                </ol>
                <p class="hint">메이플 창을 최소화하면 화면을 읽을 수 없습니다. 다른 창 뒤에 두는 것은 괜찮습니다.</p>
              </div>
            </details>
            <Diagnostics c={c} />
          </div>
        </div>
      </main>
      <Toast c={c} />
    </>
  );
}
