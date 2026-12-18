import { useState } from "preact/hooks";
import { SETTING_META, type NumericKey } from "../storage/settings";
import type { Controller } from "./controller";
import { DebugOverlay } from "./DebugOverlay";
import { openPip } from "./pip";
import { StatusView } from "./StatusView";
import { useStore } from "./store";

const SETTING_ORDER: NumericKey[] = [
  "janusLeadSec",
  "fountainLeadSec",
  "couponLeadSec",
  "potionLeadSec",
  "clusterWindowSec",
  "stopThresholdSec",
  "stopRepeatSec",
  "runeRepeatSec",
  "lieRepeatSec",
  "muteMinutes",
  "ttsRate",
  "ttsVolume",
  "pipFontScale",
];

function SettingsTable({ c }: { c: Controller }) {
  const st = useStore(c.store);
  const s = st.settings;
  return (
    <table class="settings">
      <tbody>
        {SETTING_ORDER.map((k) => {
          const m = SETTING_META[k];
          return (
            <tr key={k}>
              <td>{m.label}</td>
              <td>
                <input
                  type="number"
                  aria-label={m.label}
                  min={m.min}
                  max={m.max}
                  step={m.step}
                  value={s[k]}
                  onChange={(e) => c.updateSettings({ [k]: Number((e.target as HTMLInputElement).value) })}
                />{" "}
                {m.unit}
              </td>
            </tr>
          );
        })}
        <tr>
          <td>목소리</td>
          <td>
            <select
              aria-label="목소리"
              value={s.ttsVoice ?? ""}
              onChange={(e) => c.updateSettings({ ttsVoice: (e.target as HTMLSelectElement).value || null })}
            >
              <option value="">첫 한국어 음성</option>
              {st.voices.map((v) => (
                <option key={v.uri} value={v.uri}>
                  {v.name}
                </option>
              ))}
            </select>
          </td>
        </tr>
      </tbody>
    </table>
  );
}

function ReplayPanel({ c }: { c: Controller }) {
  const st = useStore(c.store);
  const [hold, setHold] = useState(3);
  return (
    <details>
      <summary>재생 모드(개발·점검용): 녹화 영상이나 스크린샷으로 분석</summary>
      <p class="note">
        mp4/webm 영상 하나, 또는 PNG/JPG 여러 장을 고르세요. 이미지는 몇 초마다 넘어가며, 크기가 다른 이미지를 섞으면 해상도
        변경을 흉내 냅니다.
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
          <input type="number" min={1} max={60} value={hold} onChange={(e) => setHold(Number((e.target as HTMLInputElement).value))} />초
        </label>
        <button disabled={st.source?.kind !== "replay"} onClick={() => c.setReplayPaused(!st.replayPaused)}>
          {st.replayPaused ? "재생 계속" : "재생 멈춤(화면 멈춤 흉내)"}
        </button>
      </div>
    </details>
  );
}

export function App({ c }: { c: Controller }) {
  const st = useStore(c.store);
  const [pipErr, setPipErr] = useState<string | null>(null);
  return (
    <main>
      <h1>메이플 사냥 음성 알리미</h1>
      <p class="lead">메이플 창을 공유하면 화면을 읽어 음성과 상태창으로 알려 드립니다. 게임에는 아무 입력도 보내지 않습니다.</p>

      <section class="card">
        <h2>1. 메이플 창 공유</h2>
        <div class="row">
          <button class="primary" onClick={() => c.startShare()}>
            {st.source?.kind === "display" ? "다른 창으로 바꾸기" : "메이플 창 공유하기"}
          </button>
          <button disabled={!st.source} onClick={() => c.stopSource()}>
            공유 끝내기
          </button>
          <span class="note" data-testid="source-label">
            {st.source ? `공유 중: ${st.source.label}${st.source.mode === "fallback" ? " (대체 경로)" : ""}` : "공유 안 함"}
          </span>
        </div>
        <p class="note">공유 창이 뜨면 <b>"창"</b> 탭에서 <b>MapleStory</b> 창을 고르세요. 전체 화면은 고르지 마세요.</p>
        {st.source?.warning && <div class="warnbox">{st.source.warning}</div>}
        <ReplayPanel c={c} />
      </section>

      <section class="card">
        <h2>2. 설정 확인 후 사냥 시작</h2>
        <p class="note">바꾸지 않고 시작하면 마지막으로 저장한 값을 그대로 씁니다.</p>
        <SettingsTable c={c} />
        <div class="row" style={{ marginTop: "12px" }}>
          <button class="primary" data-testid="start" disabled={st.sessionOn} onClick={() => c.startSession()}>
            사냥 시작
          </button>
          <button class="danger" disabled={!st.sessionOn} onClick={() => c.stopSession()}>
            정지
          </button>
          <button
            onClick={() => openPip(c).then(() => setPipErr(null), (e: Error) => setPipErr(e.message))}
            disabled={st.pipOpen}
          >
            상태창(PiP) 열기
          </button>
          <button onClick={() => c.testAlert()}>음성 테스트</button>
        </div>
        {pipErr && <div class="warnbox">{pipErr}</div>}
      </section>

      <section class="card">
        <h2>상태</h2>
        <StatusView c={c} />
      </section>

      <section class="card">
        <h2>점검·진단</h2>
        <div class="row">
          <label>
            <input type="checkbox" data-testid="debug" checked={st.debug} onChange={(e) => c.setDebug((e.target as HTMLInputElement).checked)} />{" "}
            디버그 오버레이 보기
          </label>
          <button onClick={() => c.recalibrate()}>게임 영역 다시 찾기</button>
          <button onClick={() => c.saveCurrentFrame()}>현재 프레임 저장</button>
          <button onClick={() => c.downloadFrames()} disabled={st.savedFrames === 0}>
            저장된 프레임 내려받기({st.savedFrames}장)
          </button>
          <button onClick={() => c.clearSavedFrames()} disabled={st.savedFrames === 0}>
            저장된 프레임 지우기
          </button>
          <button class="primary" onClick={() => c.downloadDiagnostics()}>
            진단 리포트 내려받기
          </button>
        </div>
        {st.debug && <DebugOverlay c={c} />}
        {st.status && (
          <div class="kv note" style={{ marginTop: "10px" }} data-testid="diag">
            <span class="k">프레임 크기</span>
            <span>{st.status.frameSize ? `${st.status.frameSize.w}×${st.status.frameSize.h}` : "—"}</span>
            <span class="k">게임 영역</span>
            <span data-testid="game-rect">{st.status.game ? JSON.stringify(st.status.game) : "—"}</span>
            <span class="k">경고</span>
            <span data-testid="health">{st.status.health.join(", ") || "없음"}</span>
          </div>
        )}
        {st.log.length > 0 && <div class="log">{st.log.join("\n")}</div>}
      </section>

      <section class="card">
        <h2>Edge 설정(처음 한 번)</h2>
        <ul class="note">
          <li>
            설정 → 시스템 및 성능 → <b>효율 모드 끄기</b>
          </li>
          <li>
            설정 → 시스템 및 성능 → "이러한 사이트를 절전 모드로 전환하지 않음"에 <b>이 사이트 주소 추가</b>
          </li>
          <li>메이플 창을 최소화하면 화면을 읽을 수 없습니다. 다른 창 뒤에 두는 것은 괜찮습니다.</li>
        </ul>
      </section>
      {st.message && <div class="msg" data-testid="message">{st.message}</div>}
    </main>
  );
}
