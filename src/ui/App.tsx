import { useEffect, useRef, useState } from "preact/hooks";
import { BUFF_CLASSES, CLASS_NAME, isBuffClass, type BuffClass } from "../detectors/buffbar/matcher";
import { GUIDE_URL } from "../storage/templates";
import { CLIP_SLOTS, MAX_CLIP_SEC } from "../alerts/clips";
import type { CellSample } from "../worker/protocol";
import { SETTING_META, type NumericKey, type ThemeSetting } from "../storage/settings";
import { BUFF_ROWS, rowStatus, SKILL_ROWS, timerText, WATCH_ROWS, type AlertRow } from "./alertRows";
import type { Controller, MinimapShot } from "./controller";
import { DebugOverlay } from "./DebugOverlay";
import { Icon, type IconName } from "./icons";
import { openPip } from "./pip";
import { fmtMs, layoutText, sessionText, visibleAlerts } from "./StatusView";
import { useStore } from "./store";
import { applyTheme, onSystemThemeChange } from "./theme";

/**
 * 화면을 단순하게: 아이콘 등록, 목소리·상태창(내 녹음 파일 포함), 사용 가이드는 기능은 그대로 두고 화면에서 숨긴다.
 * 주소 뒤에 ?advanced 를 붙이면 보인다(점검·개발용).
 */
export const ADVANCED = typeof location !== "undefined" && new URLSearchParams(location.search).has("advanced");

// ---------------------------------------------------------------- 작은 부품

/**
 * 슬라이더 + 숫자 칸. 슬라이더는 끌거나 방향키로, 숫자 칸은 키보드로 숫자를 쳐서 Enter(또는 칸을 벗어나면) 바뀐다.
 * 숫자 칸은 입력하는 동안 고친 글자를 그대로 두고(상태창 갱신으로 되돌아가지 않게), 끝나면 범위에 맞춰 저장한다.
 */
function NumField({ c, k, after, label }: { c: Controller; k: NumericKey; after?: string; label?: string }) {
  const v = useStore(c.store).settings[k];
  const m = SETTING_META[k];
  const scale = m.scale ?? 1;
  const top = m.sliderMax ?? m.max;
  const name = label ?? m.label;
  const [draft, setDraft] = useState<string | null>(null);
  const shown = (x: number) => String(Math.round(x * scale * 100) / 100);
  const set = (x: number) => {
    if (!Number.isFinite(x)) return;
    const snapped = Math.round(Math.min(m.max, Math.max(m.min, x)) / m.step) * m.step;
    c.updateSettings({ [k]: Math.round(snapped * 100) / 100 });
  };
  const commit = () => {
    if (draft !== null && draft.trim() !== "") set(Number(draft.replace(",", ".")) / scale);
    setDraft(null);
  };
  return (
    <span class="numfield">
      <input
        type="range"
        class="slider"
        aria-label={name}
        min={m.min * scale}
        max={top * scale}
        step={m.step * scale}
        value={Math.min(v, top) * scale}
        title={v > top ? `슬라이더는 ${top * scale}${m.unit}까지, 더 큰 값은 숫자 칸에 입력` : undefined}
        style={{ "--fill": `${((Math.min(v, top) - m.min) / (top - m.min)) * 100}%` }}
        onInput={(e) => set(Number((e.target as HTMLInputElement).value) / scale)}
      />
      <input
        type="text"
        class="numbox"
        aria-label={`${name} 숫자로 입력`}
        inputMode="decimal"
        value={draft ?? shown(v)}
        onFocus={(e) => (e.target as HTMLInputElement).select()}
        onInput={(e) => setDraft((e.target as HTMLInputElement).value.replace(/[^0-9.,]/g, ""))}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            commit();
            (e.target as HTMLInputElement).blur();
          } else if (e.key === "Escape") {
            setDraft(null);
            (e.target as HTMLInputElement).blur();
          }
        }}
      />
      {(after ?? m.unit) && <span class="after">{after ?? m.unit}</span>}
    </span>
  );
}

function Toggle({ on, label, onChange }: { on: boolean; label: string; onChange: (v: boolean) => void }) {
  return (
    <label class="toggle">
      <input type="checkbox" role="switch" aria-label={label} checked={on} onChange={(e) => onChange((e.target as HTMLInputElement).checked)} />
      <span>{on ? "켜짐" : "꺼짐"}</span>
    </label>
  );
}

function Tip({ text }: { text: string }) {
  return (
    <span class="tip" title={text} aria-label={text} role="img">
      <Icon name="info" size={14} />
    </span>
  );
}

function ToolButton({ icon, children, onClick, disabled }: { icon: IconName; children: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button class="outline" onClick={onClick} disabled={disabled}>
      <Icon name={icon} size={15} />
      {children}
    </button>
  );
}

// ---------------------------------------------------------------- 머리말

const THEME_OPTS: { v: ThemeSetting; label: string; icon: IconName }[] = [
  { v: "system", label: "시스템", icon: "monitor" },
  { v: "light", label: "라이트", icon: "sun" },
  { v: "dark", label: "다크", icon: "moon" },
];

function ThemeSwitch({ c }: { c: Controller }) {
  const theme = useStore(c.store).settings.theme;
  return (
    <div class="segmented" role="radiogroup" aria-label="화면 테마">
      {THEME_OPTS.map((o) => (
        <button key={o.v} role="radio" aria-checked={theme === o.v} class={theme === o.v ? "on" : ""} onClick={() => c.updateSettings({ theme: o.v })}>
          <Icon name={o.icon} size={14} />
          {o.label}
        </button>
      ))}
    </div>
  );
}

function Masthead({ c, onPip }: { c: Controller; onPip: () => void }) {
  const st = useStore(c.store);
  const showGuide = () => {
    const el = document.getElementById("guide") as HTMLDetailsElement | null;
    if (!el) return;
    el.open = true;
    el.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  const reset = () => {
    if (confirm("알림 설정을 처음 값으로 되돌릴까요? (화면 테마와 목소리는 그대로 둡니다)")) c.resetSettings();
  };
  return (
    <header class="masthead">
      <div class="brand">
        <div class="eyebrow">MAPLE HUNT ALERT</div>
        <h1>메이플 사냥 알리미</h1>
        <p>스킬·버프 종료, 룬, 사냥 멈춤, 거짓말 탐지기를 음성과 상태창으로 알려 드립니다.</p>
      </div>
      <div class="masthead-side">
        <ThemeSwitch c={c} />
        <nav class="toolbar" aria-label="도구">
          <ToolButton icon="pip" onClick={onPip}>
            {st.pipOpen ? "상태창 열림" : "상태창 열기"}
          </ToolButton>
          {ADVANCED && (
            <ToolButton icon="help" onClick={showGuide}>
              사용 가이드
            </ToolButton>
          )}
          <ToolButton icon="download" onClick={() => c.downloadDiagnostics()}>
            진단 리포트
          </ToolButton>
          <ToolButton icon="reset" onClick={reset}>
            설정 초기화
          </ToolButton>
        </nav>
      </div>
    </header>
  );
}

// ---------------------------------------------------------------- 사냥(세션) 막대

function StateItem({ label, text, tone }: { label: string; text: string; tone: string }) {
  return (
    <div class="state-item">
      <span class="state-label">{label}</span>
      <span class={`state-value ${tone}`}>
        <span class="dot" />
        {text}
      </span>
    </div>
  );
}

function SessionBar({ c, onPip }: { c: Controller; onPip: () => void }) {
  const st = useStore(c.store);
  const s = st.status;
  const lay = layoutText(s);
  const ses = sessionText(st.sessionOn, s);
  const alerts = visibleAlerts(s);
  const muted = !!s && s.mutedForMs > 0;
  const shared = !!st.source;
  const step = !shared ? 1 : !st.sessionOn ? 2 : !st.pipOpen ? 3 : 0;
  const flow: [string, boolean][] = [
    ["화면 공유", shared],
    ["사냥 시작", st.sessionOn],
    ["상태창 열기", st.pipOpen],
  ];
  return (
    <section class="panel session" aria-label="사냥">
      <div class="session-row">
        <div class="states">
          <StateItem label="화면 공유" text={shared ? "공유 중" : "안 함"} tone={shared ? "ok" : "bad"} />
          <StateItem label="게임 화면" text={lay.text} tone={lay.cls} />
          <StateItem label="알리미" text={ses.text} tone={ses.cls} />
          {muted && <StateItem label="음소거" text={`${fmtMs(s.mutedForMs)} 남음`} tone="warn" />}
        </div>
        <div class="session-actions">
          {st.sessionOn ? (
            <>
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
                <button onClick={() => c.mute()} title={`사냥 멈춤·룬·스킬·버프 음성을 ${st.settings.muteMinutes}분 동안 끕니다`}>
                  <Icon name="mute" size={15} />
                  음소거
                </button>
              )}
              <button class="danger" onClick={() => c.stopSession()}>
                <Icon name="stop" size={15} />
                정지
              </button>
            </>
          ) : (
            <button class="primary lg" data-testid="start" onClick={() => c.startSession()}>
              <Icon name="play" size={15} />
              사냥 시작
            </button>
          )}
        </div>
      </div>

      {st.updateAvailable && (
        <div class="banners">
          <div class="banner update" role="status" data-testid="update-banner">
            <Icon name="alert" size={16} />
            <span>새 버전이 나왔습니다. {st.sessionOn ? "사냥을 정지한 뒤 " : ""}새로고침하면 적용됩니다.</span>
            <button class="primary" onClick={() => location.reload()}>
              새로고침
            </button>
          </div>
        </div>
      )}

      {alerts.length > 0 && (
        <div class="banners">
          {alerts.map((a) => (
            <div key={a.key} class={`banner p${a.priority}${a.acked ? " acked" : ""}`} role="alert">
              <Icon name="alert" size={16} />
              <span>{a.text}</span>
              {a.acked && <small>확인함</small>}
            </div>
          ))}
        </div>
      )}

      {step !== 0 && (
        <ol class="flow" aria-label="시작 순서">
          {flow.map(([t, done], i) => (
            <li key={t} class={done ? "done" : step === i + 1 ? "current" : ""}>
              <span class="flow-num">{done ? <Icon name="check" size={12} /> : i + 1}</span>
              {i === 2 && step === 3 ? (
                <button class="link" onClick={onPip}>
                  {t}
                </button>
              ) : (
                t
              )}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

// ---------------------------------------------------------------- 알림 표

function AlertTable({ c, title, tip, rows, badge, remain = true, remainLabel = "남은 시간", footer }: {
  c: Controller;
  title: string;
  tip: string;
  rows: AlertRow[];
  badge?: string;
  remain?: boolean;
  remainLabel?: string;
  footer?: preact.ComponentChildren;
}) {
  const st = useStore(c.store);
  const s = st.settings;
  return (
    <div class="block">
      <div class="block-head">
        <h3>{title}</h3>
        {badge && <span class="badge">{badge}</span>}
        <Tip text={tip} />
      </div>
      <div class="table-wrap">
        <table class="rows">
          <thead>
            <tr>
              <th class="c-use">사용</th>
              <th>항목</th>
              <th>알림 기준</th>
              <th class="c-state">상태</th>
              {remain && <th class="c-remain">{remainLabel}</th>}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const on = s.enabled[r.kind];
              const stt = rowStatus(r.kind, s, st.sessionOn, st.status);
              return (
                <tr key={r.kind} class={on ? "" : "off"}>
                  <td class="c-use">
                    <Toggle on={on} label={`${r.name} 알림`} onChange={(v) => c.updateSettings({ enabled: { ...s.enabled, [r.kind]: v } })} />
                  </td>
                  <td>
                    <div class="item">
                      <span class={`mark k-${r.kind}`} aria-hidden="true">
                        {r.mark}
                      </span>
                      <span>
                        <span class="item-name">{r.name}</span>
                        <span class="item-sub">{r.sub}</span>
                      </span>
                    </div>
                  </td>
                  <td>
                    <div class="params">
                      {r.params.map((p) => (
                        <NumField key={p.k} c={c} k={p.k} after={p.after} />
                      ))}
                    </div>
                  </td>
                  <td class="c-state">
                    <span class={`chip ${stt.tone}`} title={stt.title}>
                      {stt.text}
                    </span>
                  </td>
                  {remain && (
                    <td class="c-remain mono" data-testid={`remain-${r.kind}`}>
                      {on ? timerText(r.kind, st.status, s) : "--"}
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {footer && <div class="block-foot">{footer}</div>}
    </div>
  );
}

function AlertsPanel({ c }: { c: Controller }) {
  return (
    <section class="panel" aria-labelledby="alerts-title">
      <div class="panel-head">
        <div>
          <h2 id="alerts-title">알림</h2>
          <p class="panel-sub">바꾸면 바로 저장되고, 다음에도 그대로 씁니다.</p>
        </div>
      </div>
      <VolumeRow c={c} />
      <AlertTable
        c={c}
        title="스킬 알림"
        tip="버프창의 남은 시간을 읽어, 끝나기 몇 초 전에 알려 줍니다. 오른쪽 칸은 다시 설치할 때까지 남은 시간(남은 지속시간 − 알림 기준)입니다."
        rows={SKILL_ROWS}
        remainLabel="재설치까지"
      />
      <AlertTable
        c={c}
        title="버프 알림"
        tip="경험치 쿠폰과 재물 획득 비약이 끝나기 전에 알려 줍니다."
        rows={BUFF_ROWS}
        footer={
          <>
            여러 버프가
            <NumField c={c} k="clusterWindowSec" after="초" />
            안에 함께 끝나면 한 번에 묶어서 알려 줍니다.
          </>
        }
      />
      {ADVANCED && <IconRegistry c={c} />}
      <AlertTable
        c={c}
        title="사냥 감시"
        tip="경고가 해결될 때까지 정한 간격으로 반복해서 알려 줍니다. 거짓말 탐지기는 알림만 하고 풀지 않습니다."
        rows={WATCH_ROWS}
        remain={false}
      />
      <DamageCalibration c={c} />
      <MinimapPicker c={c} />
    </section>
  );
}

/** 알림 음량: 녹음 파일과 기계 음성 모두에 적용된다. 손을 떼면 그 음량으로 한 번 들려준다. */
function VolumeRow({ c }: { c: Controller }) {
  const [note, setNote] = useState<string | null>(null);
  const preview = () => setNote(c.previewVolume() ? null : "지금 알림을 말하는 중이라 들어 보기를 건너뛰었습니다");
  return (
    <div class="block volume-row">
      <div class="block-head">
        <h3>알림 음량</h3>
        <Tip text="모든 알림(녹음 파일·기계 음성)의 소리 크기입니다. 슬라이더를 끌거나 숫자를 입력하세요. 윈도우 전체 음량과는 따로 움직입니다." />
      </div>
      <div class="volume-ctl" onChange={(e) => (e.target as HTMLElement).classList.contains("slider") && preview()}>
        <Icon name="volume" size={18} />
        <NumField c={c} k="ttsVolume" />
        <button class="outline" onClick={preview}>
          <Icon name="play" size={14} />
          들어 보기
        </button>
        {note && <span class="hint">{note}</span>}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- 데미지 스킨 보정(FR-6.3)

function DamageCalibration({ c }: { c: Controller }) {
  const st = useStore(c.store);
  const cal = st.status?.calib;
  const model = st.damageModel;
  const h = st.status?.hunting;
  const res = cal?.result;
  return (
    <details class="block registry calib" id="calib">
      <summary class="block-head">
        <h3>데미지 스킨 보정</h3>
        {cal?.running ? (
          <span class="badge">보정 중</span>
        ) : model ? (
          <span class="badge">보정함</span>
        ) : (
          <span class="badge">기본값</span>
        )}
        <Tip text="사냥 멈춤은 내 데미지 숫자와 EXP 변화로 판단합니다. 보정하면 내 데미지 스킨 색에 맞춰 더 정확해집니다. 하지 않아도 기본값으로 동작합니다." />
      </summary>
      <div class="registry-body">
        <p class="hint">
          <b>사냥이 잘 되는 중에</b> 누르세요. 30초 동안 화면의 데미지 숫자를 모아 내 데미지 스킨에 맞춥니다. 끝나면 음성으로 알려 줍니다.
        </p>
        {cal?.running ? (
          <div class="calib-run">
            <div class="meter" role="progressbar" aria-label="보정 진행" aria-valuenow={Math.round(cal.progress * 100)} aria-valuemin={0} aria-valuemax={100}>
              <span style={{ width: `${Math.round(cal.progress * 100)}%` }} />
            </div>
            <span class="mono" data-testid="calib-progress">
              {Math.round(cal.progress * 100)}%
            </span>
            <button class="ghost" onClick={() => c.cancelCalibration()}>
              취소
            </button>
          </div>
        ) : (
          <div class="calib-run">
            <button class="primary" data-testid="calib-start" onClick={() => c.startCalibration()}>
              보정 시작
            </button>
            <button disabled={!model} onClick={() => c.resetDamageModel()}>
              기본값으로 되돌리기
            </button>
          </div>
        )}
        <p class="calib-state" data-testid="calib-state">
          {res ? <span class={`chip ${res.ok ? "ok" : "warn"}`}>{res.ok ? "완료" : "실패"}</span> : null} {res ? res.message : model ? `보정함 · ${new Date(model.calibratedAt ?? 0).toLocaleString()}` : "보정 안 함(기본값)"}
        </p>
        {h && (
          <p class="hint mono">
            최근 데미지 {h.damage} / 기준 {h.threshold} · 정상 사냥 중 가장 긴 공백 {h.longestGapSec.toFixed(1)}초
          </p>
        )}
      </div>
    </details>
  );
}

// ---------------------------------------------------------------- 미니맵 직접 지정(FR-5.1 예비 수단)

type Box = { x: number; y: number; w: number; h: number };

function MinimapPicker({ c }: { c: Controller }) {
  const st = useStore(c.store);
  const manual = st.minimapManual;
  const r = st.status?.rune;
  const [shot, setShot] = useState<MinimapShot | null>(null);
  const [box, setBox] = useState<Box | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const drag = useRef<{ x: number; y: number } | null>(null);

  // 그림과 고른 사각형(저장된 영역은 점선)을 그린다
  useEffect(() => {
    const cv = canvas.current;
    if (!cv || !shot) return;
    cv.width = shot.image.width;
    cv.height = shot.image.height;
    const ctx = cv.getContext("2d")!;
    ctx.putImageData(shot.image, 0, 0);
    ctx.lineWidth = 2;
    if (manual) {
      ctx.setLineDash([4, 3]);
      ctx.strokeStyle = "#f59e0b";
      ctx.strokeRect(manual.dx - shot.dx, manual.dy - shot.dy, manual.w, manual.h);
      ctx.setLineDash([]);
    }
    if (box) {
      ctx.strokeStyle = "#22c55e";
      ctx.strokeRect(box.x + 0.5, box.y + 0.5, box.w, box.h);
    }
  }, [shot, box, manual]);

  const at = (e: PointerEvent) => {
    const cv = canvas.current!;
    const b = cv.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(cv.width, Math.round(((e.clientX - b.left) * cv.width) / b.width))),
      y: Math.max(0, Math.min(cv.height, Math.round(((e.clientY - b.top) * cv.height) / b.height))),
    };
  };
  const onDown = (e: PointerEvent) => {
    drag.current = at(e);
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setBox(null);
  };
  const onMove = (e: PointerEvent) => {
    const a = drag.current;
    if (!a) return;
    const p = at(e);
    setBox({ x: Math.min(a.x, p.x), y: Math.min(a.y, p.y), w: Math.abs(p.x - a.x), h: Math.abs(p.y - a.y) });
  };
  const onUp = () => {
    drag.current = null;
  };

  const status = !r ? "세션 중에 표시" : r.minimap === "auto" ? "자동으로 찾는 중" : r.minimap === "manual" ? "직접 지정한 영역 사용 중" : "미니맵 못 찾음";
  return (
    <details class="block registry calib" id="minimap">
      <summary class="block-head">
        <h3>미니맵 직접 지정</h3>
        <span class="badge" data-testid="minimap-badge">
          {manual ? "지정함" : "자동만"}
        </span>
        <Tip text="룬은 미니맵에서 찾습니다. 미니맵은 맵이 바뀔 때마다 자동으로 다시 찾습니다. 자동으로 못 찾는 경우에만 여기서 정한 영역을 씁니다." />
      </summary>
      <div class="registry-body">
        <p class="hint">
          보통은 필요 없습니다. "미니맵을 찾지 못했습니다"가 들릴 때, 미니맵을 펼친 상태에서 <b>[지금 화면에서 고르기]</b>를 누르고 지도 그림을 마우스로 끌어 덮은 뒤 저장하세요.
        </p>
        <div class="calib-run">
          <button class="primary" data-testid="minimap-shot" onClick={async () => setShot(await c.minimapShot())}>
            지금 화면에서 고르기
          </button>
          <button
            data-testid="minimap-save"
            disabled={!shot || !box || box.w < 20 || box.h < 20}
            onClick={() => {
              if (shot && box && c.saveMinimapManual(shot, box)) {
                setShot(null);
                setBox(null);
              }
            }}
          >
            저장
          </button>
          <button disabled={!manual} onClick={() => c.saveMinimapManual({ dx: 0, dy: 0 }, null)}>
            자동 찾기만 쓰기
          </button>
        </div>
        {shot && (
          <canvas
            ref={canvas}
            class="minimap-pick"
            data-testid="minimap-canvas"
            aria-label="게임 화면 왼쪽 위. 마우스로 끌어 미니맵 지도 영역을 고르세요"
            onPointerDown={onDown}
            onPointerMove={onMove}
            onPointerUp={onUp}
          />
        )}
        <p class="calib-state" data-testid="minimap-state">
          {status}
          {manual ? ` · 지정 영역 ${manual.w}×${manual.h}` : ""}
        </p>
      </div>
    </details>
  );
}

// ---------------------------------------------------------------- 아이콘 등록(FR-10.2)

/** 30×30 RGBA를 크게(픽셀 그대로) 그린다. */
function CellImage({ rgba, size = 90, label }: { rgba: Uint8ClampedArray; size?: number; label: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    cv.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(rgba), 30, 30), 0, 0);
  }, [rgba]);
  return <canvas ref={ref} class="cell-img" width={30} height={30} style={{ width: `${size}px`, height: `${size}px` }} role="img" aria-label={label} />;
}

function PickTile({ c, cell, i }: { c: Controller; cell: CellSample; i: number }) {
  const [cls, setCls] = useState<string>(cell.cls !== "UNKNOWN" ? cell.cls : "");
  const [saved, setSaved] = useState(false);
  return (
    <div class={`pick ${cell.cls !== "UNKNOWN" ? "known" : ""}`} data-testid={`pick-${i}`}>
      <CellImage rgba={cell.rgba} label={`버프창 ${i + 1}번째 칸`} />
      <span class="pick-note">
        {cell.cls !== "UNKNOWN" ? `인식: ${CLASS_NAME[cell.cls]}` : cell.best && cell.score >= 0.5 ? `비슷함: ${CLASS_NAME[cell.best]}` : "모르는 아이콘"}
      </span>
      <select
        aria-label={`${i + 1}번째 칸의 종류`}
        value={cls}
        onChange={(e) => {
          setCls((e.target as HTMLSelectElement).value);
          setSaved(false);
        }}
      >
        <option value="">고르지 않음</option>
        {BUFF_CLASSES.map((k) => (
          <option key={k} value={k}>
            {CLASS_NAME[k]}
          </option>
        ))}
      </select>
      <button
        class={saved ? "" : "primary"}
        disabled={!isBuffClass(cls) || saved}
        onClick={async () => {
          if (isBuffClass(cls) && (await c.saveTemplate(cls, cell.rgba))) setSaved(true);
        }}
      >
        {saved ? "저장됨" : "견본으로 저장"}
      </button>
    </div>
  );
}

function IconRegistry({ c }: { c: Controller }) {
  const st = useStore(c.store);
  const byCls = (k: BuffClass) => st.templates.filter((t) => t.cls === k);
  const needed = BUFF_CLASSES.filter((k) => byCls(k).length === 0);
  return (
    <details class="block registry" id="icons">
      <summary class="block-head">
        <h3>아이콘 등록</h3>
        {needed.length > 0 ? <span class="badge warn">{needed.length}종 등록 필요</span> : <span class="badge">6종 모두 있음</span>}
        <Tip text="버프 아이콘을 알아보려면 종류마다 견본이 하나 필요합니다. 게임 화면의 버프창에서 바로 골라 등록합니다." />
      </summary>
      <div class="registry-body">
        <p class="hint">
          6종 모두 기본 견본이 들어 있어 따로 등록하지 않아도 됩니다. 어떤 아이콘이 잘 인식되지 않으면 그 버프를 켠 상태에서 아래
          "지금 화면에서 고르기"로 다시 등록하세요. 내 견본을 먼저 씁니다.
        </p>
        <table class="rows tpl-table">
          <thead>
            <tr>
              <th>종류</th>
              <th>이렇게 생긴 아이콘</th>
              <th>견본</th>
              <th class="c-state">상태</th>
            </tr>
          </thead>
          <tbody>
            {BUFF_CLASSES.map((k) => {
              const list = byCls(k);
              const hasUser = list.some((t) => t.user);
              return (
                <tr key={k} data-testid={`tpl-${k}`}>
                  <td>
                    <span class="item-name">{CLASS_NAME[k]}</span>
                  </td>
                  <td>
                    <img class="guide-img" src={GUIDE_URL[k]} alt={`${CLASS_NAME[k]} 안내 그림`} />
                  </td>
                  <td>
                    <div class="tpl-list">
                      {list.map((t) => (
                        <span class="tpl" key={t.id}>
                          <img class="tpl-img" src={t.url} alt={`${CLASS_NAME[k]} 견본`} />
                          <span class="tpl-tag">{t.user ? "내 견본" : "기본"}</span>
                          {t.user && (
                            <button class="ghost tpl-del" aria-label={`${CLASS_NAME[k]} 견본 지우기`} onClick={() => c.removeTemplate(t.id)}>
                              <Icon name="x" size={13} />
                            </button>
                          )}
                        </span>
                      ))}
                      {hasUser && list.some((t) => !t.user) && (
                        <button class="link" onClick={() => c.resetTemplates(k)}>
                          기본 견본으로 되돌리기
                        </button>
                      )}
                    </div>
                  </td>
                  <td class="c-state">
                    {list.length === 0 ? <span class="chip warn">등록 필요</span> : <span class="chip ok">있음</span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <div class="registry-pick">
          <div class="row">
            <button class="primary" onClick={() => c.pickCells()} disabled={!st.source} data-testid="pick-cells">
              <Icon name="share" size={15} />
              지금 화면에서 고르기
            </button>
            {st.picked && (
              <button class="ghost" onClick={() => c.closePicker()}>
                닫기
              </button>
            )}
            {!st.source && <span class="hint">먼저 사냥 시작(화면 공유)을 해 주세요.</span>}
          </div>
          {st.picked && st.picked.length > 0 && (
            <>
              <p class="hint">버프창에서 찾은 칸을 크게 보여 줍니다. 등록할 칸의 종류를 고르고 "견본으로 저장"을 누르세요. 원본 크기 그대로 저장합니다.</p>
              <div class="picks">
                {st.picked.map((cell, i) => (
                  <PickTile key={i} c={c} cell={cell} i={i} />
                ))}
              </div>
            </>
          )}
        </div>
      </div>
    </details>
  );
}

// ---------------------------------------------------------------- 화면 공유

function ScreenPanel({ c }: { c: Controller }) {
  const st = useStore(c.store);
  const s = st.status;
  const src = st.source;
  const parts: string[] = [];
  if (src) {
    parts.push(`공유 중${src.kind === "replay" ? "(재생)" : ""}${src.mode === "fallback" ? " · 대체 경로" : ""}`);
    if (s?.frameSize) parts.push(`${s.frameSize.w}×${s.frameSize.h}`);
    if (s?.game) parts.push(`게임 영역 ${s.game.right - s.game.left}×${s.game.bottom - s.game.top}`);
  }
  return (
    <section class="panel" aria-labelledby="screen-title">
      <div class="panel-head">
        <div>
          <h2 id="screen-title">
            화면 공유 <Tip text="공유 창의 '창' 탭에서 MapleStory를 고르세요. 화면은 이 PC 밖으로 나가지 않습니다." />
          </h2>
          <p class="panel-sub" data-testid="source-label">
            {src ? parts.join(" · ") : "아직 공유 안 함 · 캡처 대기"}
          </p>
        </div>
        <div class="head-actions">
          <label class="check">
            <input type="checkbox" data-testid="debug" checked={st.debug} onChange={(e) => c.setDebug((e.target as HTMLInputElement).checked)} />
            인식 영역 표시
          </label>
          {src && (
            <>
              <button onClick={() => c.startShare()}>다른 창</button>
              <button onClick={() => c.stopSource()}>공유 끝내기</button>
            </>
          )}
        </div>
      </div>
      <div class="stage">
        {src ? (
          <DebugOverlay c={c} boxes={st.debug} />
        ) : (
          <div class="stage-empty">
            <button class="primary lg" onClick={() => c.startShare()}>
              <Icon name="share" size={16} />
              화면 공유 시작
            </button>
            <p>'창' 탭에서 MapleStory를 고르세요</p>
          </div>
        )}
      </div>
      {src?.warning && <div class="notice">{src.warning}</div>}
    </section>
  );
}

// ---------------------------------------------------------------- 목소리·상태창

function VoicePanel({ c }: { c: Controller }) {
  const st = useStore(c.store);
  return (
    <section class="panel" aria-labelledby="voice-title">
      <div class="panel-head">
        <div>
          <h2 id="voice-title">목소리 · 상태창</h2>
          <p class="panel-sub">"자연스러움" 목소리는 인터넷이 필요합니다. 연결이 끊기면 기본 목소리로 대신 말합니다.</p>
        </div>
      </div>
      <div class="form-grid">
        <div class="form-row wide">
          <span class="form-label">목소리</span>
          <div class="voice">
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
            <button onClick={() => c.previewVoice(st.settings.ttsVoice)}>
              <Icon name="volume" size={15} />
              들어 보기
            </button>
          </div>
        </div>
        {(["ttsRate", "muteMinutes", "pipFontScale"] as NumericKey[]).map((k) => (
          <div class="form-row" key={k}>
            <span class="form-label">{SETTING_META[k].label}</span>
            <NumField c={c} k={k} />
          </div>
        ))}
      </div>
      <ClipPanel c={c} />
    </section>
  );
}

// ---------------------------------------------------------------- 내 녹음 파일

function ClipPanel({ c }: { c: Controller }) {
  const st = useStore(c.store);
  const byId = new Map(st.clips.map((x) => [x.id, x]));
  const n = CLIP_SLOTS.filter((x) => byId.has(x.id)).length;
  // 기본 녹음: 야누스·파운틴·룬·버프·사냥 멈춤. 지우기(×)는 내 녹음 파일만, 지우면 기본 녹음으로 돌아간다
  return (
    <details class="block registry clips" id="clips">
      <summary class="block-head">
        <h3>내 녹음 파일</h3>
        <span class="badge">
          {n}/{CLIP_SLOTS.length}개
        </span>
        <Tip text="문장마다 녹음 파일(mp3·wav·m4a·ogg)을 넣으면 기계 음성 대신 그 파일을 틉니다. 파일이 없는 문장은 기계 음성으로 말합니다." />
      </summary>
      <div class="registry-body">
        <p class="hint">
          문장마다 직접 만든 음성 파일을 넣으세요(한 파일 {MAX_CLIP_SEC}초 이하). 야누스·파운틴·룬·버프·사냥 멈춤은 기본 녹음이 들어 있고, 파일을 넣으면 내 녹음으로 바뀝니다.
          버프 묶음 알림은 <b>버프 이름 조각 + "곧 종료됩니다"</b>가 모두 있으면 이어서 틀고, 아니면 "버프 꺼져가요" 한 문장을 틉니다. 소리 크기는 "알림" 칸의 알림 음량을 따릅니다.
        </p>
        <table class="rows tpl-table">
          <thead>
            <tr>
              <th>문장</th>
              <th>파일</th>
              <th class="c-clip-act">
                <span class="sr-only">동작</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {CLIP_SLOTS.map((slot) => {
              const clip = byId.get(slot.id);
              return (
                <tr key={slot.id} data-testid={`clip-${slot.id}`}>
                  <td>
                    <span class="item-name">{slot.text}</span>
                    <span class="item-sub">
                      {slot.group}
                      {slot.note ? ` · ${slot.note}` : ""}
                    </span>
                  </td>
                  <td>
                    {clip ? (
                      <span class="clip-file">
                        <span class={`chip ${clip.builtIn ? "" : "ok"}`}>{clip.builtIn ? "기본 녹음" : "내 녹음"}</span> {clip.name} · {clip.durationSec.toFixed(1)}초
                      </span>
                    ) : (
                      <span class="chip">기계 음성</span>
                    )}
                  </td>
                  <td class="c-clip-act">
                    <div class="clip-actions">
                      <label class="button outline file-btn">
                        <input
                          type="file"
                          accept="audio/*"
                          data-testid={`clip-file-${slot.id}`}
                          onChange={(e) => {
                            const el = e.target as HTMLInputElement;
                            const f = el.files?.[0];
                            if (f) void c.saveClip(slot.id, f).finally(() => (el.value = ""));
                          }}
                        />
                        {clip ? "바꾸기" : "파일 넣기"}
                      </label>
                      <button disabled={!clip} onClick={() => c.previewClip(slot.id)} aria-label={`${slot.text} 들어 보기`}>
                        <Icon name="play" size={14} />
                      </button>
                      <button class="ghost" disabled={!clip || clip.builtIn} onClick={() => c.removeClip(slot.id)} aria-label={`${slot.text} 녹음 지우기`}>
                        <Icon name="x" size={14} />
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </details>
  );
}

// ---------------------------------------------------------------- 접는 영역

function Guide() {
  return (
    <details class="fold" id="guide">
      <summary>사용 가이드</summary>
      <div class="fold-body guide">
        <div>
          <h4>매번</h4>
          <ol>
            <li>
              <b>사냥 시작</b>을 누르고, 공유 창의 <b>"창"</b> 탭에서 <b>MapleStory</b>를 고릅니다.
            </li>
            <li>"알리미를 시작합니다"가 들리면 준비 완료입니다.</li>
            <li>
              <b>상태창 열기</b>로 작은 창을 게임 옆에 띄웁니다. 이 탭은 뒤로 보내도 됩니다.
            </li>
          </ol>
        </div>
        <div>
          <h4>처음 한 번: Edge 설정</h4>
          <ol>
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
        </div>
        <div>
          <h4>알아 둘 것</h4>
          <ul>
            <li>메이플 창을 최소화하면 화면을 읽을 수 없습니다. 다른 창 뒤에 두는 것은 괜찮습니다.</li>
            <li>게임 화면은 이 PC 밖으로 나가지 않습니다.</li>
            <li>스킬·버프는 버프창 아이콘을 읽습니다. 4배 쿠폰·소형 재획비는 처음 한 번 "아이콘 등록"이 필요합니다.</li>
            <li>거짓말 탐지기는 떴다는 것만 알립니다(풀지 않습니다). 알려진 화면 9종만 보고, 3~4초 동안 이어서 보여야 알립니다.</li>
          </ul>
        </div>
      </div>
    </details>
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
        <label class="inline">
          이미지당
          <input
            type="number"
            class="small"
            min={1}
            max={60}
            value={hold}
            // input마다 반영: change에서만 받으면 그 사이 화면 갱신이 칸을 옛 값으로 되돌린다
            onInput={(e) => {
              const v = Number((e.target as HTMLInputElement).value);
              if (v >= 1 && v <= 60) setHold(v);
            }}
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
  const s = st.status;
  return (
    <details class="fold">
      <summary>점검·진단</summary>
      <div class="fold-body">
        <div class="kv" data-testid="diag">
          <span>프레임 크기</span>
          <span>{s?.frameSize ? `${s.frameSize.w}×${s.frameSize.h}` : "—"}</span>
          <span>게임 영역</span>
          <span data-testid="game-rect">{s?.game ? JSON.stringify(s.game) : "—"}</span>
          <span>경고</span>
          <span data-testid="health">{s ? s.health.join(", ") || "없음" : "—"}</span>
          <span>분석</span>
          <span>{s ? `${s.tick.avgMs}ms 간격 · ${s.fps}fps · 지연 ${s.latencyMs}ms` : "—"}</span>
        </div>
        <div class="row">
          <button onClick={() => c.recalibrate()}>게임 화면 다시 찾기</button>
          <button onClick={() => c.saveCurrentFrame()}>현재 화면 저장</button>
          <button onClick={() => c.downloadFrames()} disabled={st.savedFrames === 0}>
            저장한 화면 받기({st.savedFrames}장)
          </button>
          <button class="ghost" onClick={() => c.clearSavedFrames()} disabled={st.savedFrames === 0}>
            모두 지우기
          </button>
          <button onClick={() => c.downloadDiagnostics()}>
            <Icon name="download" size={15} />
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
      <button aria-label="닫기" onClick={() => c.store.set({ message: null })}>
        <Icon name="x" size={15} />
      </button>
    </div>
  );
}

// ---------------------------------------------------------------- 페이지

export function App({ c }: { c: Controller }) {
  const st = useStore(c.store);
  const theme = st.settings.theme;
  useEffect(() => {
    const apply = () => {
      applyTheme(document, theme);
      if (c.pipWindow && !c.pipWindow.closed) applyTheme(c.pipWindow.document, theme);
    };
    apply();
    return onSystemThemeChange(apply);
  }, [theme, st.pipOpen]);

  const pip = () => {
    openPip(c).catch((e: Error) => c.store.set({ message: e.message }));
  };
  return (
    <>
      <Masthead c={c} onPip={pip} />
      <main class="page">
        <SessionBar c={c} onPip={pip} />
        <AlertsPanel c={c} />
        <ScreenPanel c={c} />
        {ADVANCED && <VoicePanel c={c} />}
        {ADVANCED && <Guide />}
        <Diagnostics c={c} />
        <footer class="foot">화면을 읽고 소리만 냅니다 · 게임 입력 없음 · 서버 없음</footer>
      </main>
      <Toast c={c} />
    </>
  );
}
