// M0 E2E 점검: 빌드 결과를 vite preview로 띄우고, 재생 모드로 fixture를 넣어
// 게임 영역 탐지·해상도 변경 재탐지·화면 멈춤/공유 끊김 음성 경고를 확인한다.
// speechSynthesis는 가짜로 바꿔 '말한 문장'을 기록한다.
// 실행: npm run build && node e2e/smoke.mjs
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

// 미리 설치된 Playwright는 require 경로로 찾는다.
const { chromium } = createRequire(import.meta.url)("playwright");
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const out = resolve(root, "e2e/out");
const PORT = 4179;

// 자기 프로세스 그룹으로 띄워 끝날 때 그룹째 정리한다(npx 아래 vite가 남지 않게).
const APP_URL = process.env.APP_URL;
const server = APP_URL ? null : spawn(resolve(root, "node_modules/.bin/vite"), ["preview", "--port", String(PORT), "--strictPort"], {
  cwd: root,
  stdio: "pipe",
  detached: true,
});
const stopServer = () => {
  if (!server) return;
  try {
    process.kill(-server.pid, "SIGTERM");
  } catch {
    /* 이미 종료 */
  }
};
if (server) await new Promise((res, rej) => {
  server.stdout.on("data", (d) => String(d).includes(String(PORT)) && res());
  server.on("exit", rej);
  setTimeout(() => rej(new Error("preview 서버 시작 실패")), 20000);
});

const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  — ${detail}` : ""}`);
};

const browser = await chromium.launch();
try {
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 1400 }, deviceScaleFactor: 1 });
  await ctx.addInitScript(() => {
    window.__spoken = [];
    const fake = {
      cur: null,
      getVoices: () => [],
      addEventListener() {},
      resume() {},
      cancel() {
        const u = this.cur;
        this.cur = null;
        if (u) setTimeout(() => u.onerror?.({}), 0);
      },
      speak(u) {
        window.__spoken.push({ at: performance.now(), text: u.text });
        this.cur = u;
        setTimeout(() => {
          if (this.cur === u) {
            this.cur = null;
            u.onend?.({});
          }
        }, 400);
      },
    };
    Object.defineProperty(window, "speechSynthesis", { value: fake, configurable: true });
    // 녹음 파일 재생: 실제 소리 대신 기록만 하고 0.3초 뒤 끝났다고 알린다
    window.__played = [];
    HTMLMediaElement.prototype.play = function () {
      window.__played.push({ at: performance.now(), src: this.src, volume: this.volume });
      setTimeout(() => this.dispatchEvent(new Event("ended")), 300);
      return Promise.resolve();
    };
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  const baseUrl = APP_URL ?? `http://localhost:${PORT}${process.env.BASE_PATH ?? "/"}`;
  // 보통 화면: 아이콘 등록·목소리·사용 가이드는 숨기고, 기본 녹음 6개가 들어 있다
  {
    const plain = await ctx.newPage();
    await plain.goto(baseUrl);
    await plain.waitForSelector("#alerts-title");
    const hidden = await plain.evaluate(() => ({
      icons: !!document.querySelector("details#icons"),
      voice: !!document.getElementById("voice-title"),
      clips: !!document.querySelector("details#clips"),
      guide: !!document.querySelector("details#guide"),
      guideBtn: [...document.querySelectorAll("nav button")].some((b) => b.textContent.includes("사용 가이드")),
      minimap: !!document.querySelector("details#minimap"),
    }));
    await plain.waitForFunction(() => window.__mva.clipPlayer.list().length >= 6, null, { timeout: 5000 }).catch(() => {});
    const builtIn = await plain.evaluate(() => window.__mva.clipPlayer.list().filter((c) => c.builtIn).map((c) => c.id).sort());
    check(
      "보통 화면에서 아이콘 등록·목소리·상태창·사용 가이드 숨김, 기본 녹음 6개",
      !hidden.icons && !hidden.voice && !hidden.clips && !hidden.guide && !hidden.guideBtn && hidden.minimap && builtIn.length === 6,
      `${JSON.stringify(hidden)} / ${builtIn.join(",")}`,
    );
    // 알림 음량: 보통 화면에 있고, 숫자 칸에 치면(Enter) 바뀌고, 들어 보기가 그 음량으로 녹음을 튼다
    await plain.getByRole("textbox", { name: "알림 음량 숫자로 입력" }).fill("35");
    await plain.getByRole("textbox", { name: "알림 음량 숫자로 입력" }).press("Enter");
    await plain.getByRole("button", { name: "들어 보기" }).click();
    await plain.waitForTimeout(300);
    const vol = await plain.evaluate(() => ({ s: window.__mva.store.get().settings.ttsVolume, played: window.__played.map((x) => [x.src.split("/").pop(), x.volume]) }));
    check("알림 음량: 숫자 35 입력 → 35%로 저장, 들어 보기 녹음이 그 음량", vol.s === 0.35 && vol.played.length === 1 && /rune/.test(vol.played[0][0]) && Math.abs(vol.played[0][1] - 0.35) < 1e-6, JSON.stringify(vol));
    // 슬라이더: 방향키 한 번에 한 칸, 숫자 칸에 범위를 넘는 수를 치면 끝값으로
    await plain.getByRole("slider", { name: "솔 야누스 종료 몇 초 전 알림" }).focus();
    await plain.keyboard.press("ArrowRight");
    const afterKey = await plain.evaluate(() => window.__mva.store.get().settings.janusLeadSec);
    await plain.getByRole("textbox", { name: "에르다 파운틴 종료 몇 초 전 알림 숫자로 입력" }).fill("1000");
    await plain.getByRole("textbox", { name: "에르다 파운틴 종료 몇 초 전 알림 숫자로 입력" }).blur();
    const st = await plain.evaluate(() => window.__mva.store.get().settings);
    const minus = await plain.locator('.numfield button[aria-label$="줄이기"]').count();
    check("시간 칸이 슬라이더+숫자 입력(−/+ 없음): 방향키 10→11, 1000 입력 → 599", afterKey === 11 && st.fountainLeadSec === 599 && minus === 0, `${afterKey} / ${st.fountainLeadSec} / −버튼 ${minus}`);
    await plain.locator(".volume-row").screenshot({ path: resolve(out, "volume_row.png") });
    await plain.screenshot({ path: resolve(out, "page_plain.png"), fullPage: true });
    await plain.evaluate(() => window.__mva.updateSettings({ ttsVolume: 1, janusLeadSec: 10, fountainLeadSec: 5 }));
    await plain.close();
  }
  // 아래 점검은 숨긴 칸도 쓰므로 ?advanced 로 연다
  await page.goto(`${baseUrl}?advanced`);
  // 앞쪽 점검(M0·M1)은 정지 화면을 오래 틀기 때문에 사냥 멈춤 알림을 꺼 두고, 뒤에서(M2) 따로 점검한다.
  await page.evaluate(() => window.__mva.updateSettings({ enabled: { ...window.__mva.store.get().settings.enabled, stop: false } }));
  await page.screenshot({ path: resolve(out, "page_initial.png"), fullPage: true });
  await page.getByText("점검·진단", { exact: true }).click();
  await page.getByTestId("debug").check();
  // 0) 공유 없이 사냥 시작 → 헤드리스에서는 공유가 실패한다 → 세션 미시작, "시작합니다"를 말하지 않음
  await page.getByTestId("start").click();
  await page.getByTestId("message").waitFor({ timeout: 10000 });
  const msg0 = await page.getByTestId("message").textContent();
  const spoken0 = await page.evaluate(() => window.__spoken.map((s) => s.text));
  check(
    "공유 실패 시 세션을 시작하지 않고 시작 음성도 내지 않음",
    msg0.includes("사냥을 시작하지 않았습니다") && !spoken0.includes("알리미를 시작합니다") && (await page.getByTestId("start").isEnabled()),
    msg0,
  );
  await page.getByText("재생 모드(개발·점검용)").click();
  // 1) 원본 크기 fixture, 3초 뒤 제목 표시줄이 붙은 크기 다른 이미지
  await page.getByTestId("replay-files").setInputFiles([
    resolve(root, "fixtures/fullscreen/02_lock_monsters_no_damage_1367x763.png"),
    resolve(out, "02_with_titlebar.png"),
  ]);
  // 이미지 읽기가 비동기라 소스가 붙은 뒤에 시작한다.
  await page.waitForFunction(() => document.querySelector('[data-testid="source-label"]')?.textContent?.startsWith("공유 중"));
  await page.getByTestId("start").click();

  const gameRect = () => page.getByTestId("game-rect").textContent();
  await page.waitForFunction(() => document.querySelector('[data-testid="game-rect"]')?.textContent?.startsWith("{"), null, { timeout: 10000 });
  const r1 = JSON.parse(await gameRect());
  check("게임 영역 탐지(1367×763)", r1.right - r1.left === 1366, JSON.stringify(r1));
  await page.waitForTimeout(1500);
  await page.getByTestId("overlay").screenshot({ path: resolve(out, "overlay_02.png") });
  await page.screenshot({ path: resolve(out, "page_running.png"), fullPage: true });

  // 상태창(PiP). 헤드리스에는 Document PiP가 없어 팝업 창으로 열린다.
  const [pip] = await Promise.all([ctx.waitForEvent("page"), page.getByRole("navigation", { name: "도구" }).getByRole("button", { name: "상태창 열기" }).click()]);
  await pip.setViewportSize({ width: 340, height: 520 });
  await pip.waitForSelector(".pip .hero-num", { timeout: 8000 }).catch(() => {});
  {
    const label = await pip.locator(".hero-label").textContent();
    const num = Number((await pip.locator(".hero-num").textContent().catch(() => "")).replace(/[^0-9]/g, ""));
    const cap = await pip.locator(".hero-caption").textContent();
    check("상태창 가운데에 재설치가 가장 가까운 에르다 파운틴 '재설치까지' 초(43−5=38 근처)를 크게 표시", label === "에르다 파운틴" && num >= 31 && num <= 38 && cap === "재설치까지", `${label} ${num} ${cap}`);
  }
  {
    const labels = await pip.locator(".tile-label").allTextContents();
    check("상태창 작은 칸에 '게임 화면' 줄 없음", !labels.includes("게임 화면") && labels.length > 0, labels.join(","));
  }
  await pip.screenshot({ path: resolve(out, "pip_running.png") });

  // 제목 표시줄 31px + 테두리 1px을 붙인 이미지로 바뀌면 같은 게임 영역이 (1, 32)만큼 밀려야 한다.
  const want = JSON.stringify({ left: r1.left + 1, top: r1.top + 32, right: r1.right + 1, bottom: r1.bottom + 32 });
  await page.waitForFunction((w) => document.querySelector('[data-testid="game-rect"]')?.textContent === w, want, { timeout: 10000 }).catch(() => {});
  check("프레임 크기 변경 → 게임 영역 재탐지(제목 표시줄 포함 1369×795)", (await gameRect()) === want, await gameRect());
  await page.waitForTimeout(1500);
  await page.getByTestId("overlay").screenshot({ path: resolve(out, "overlay_titlebar.png") });

  const spoken = () => page.evaluate(() => window.__spoken.map((s) => s.text));
  check("사냥 시작 확인 음성", (await spoken()).includes("알리미를 시작합니다"));
  const before = (await spoken()).filter((t) => t.includes("멈췄습니다")).length;
  check("정상 재생 중에는 경고 없음", before === 0, JSON.stringify(await spoken()));

  // 2) 재생 멈춤 → 프레임 미수신 → 10초 안에 경고
  await page.getByText("재생 멈춤(화면 멈춤 흉내)").click();
  const t0 = Date.now();
  await page.waitForFunction(() => window.__spoken.some((s) => s.text === "게임 화면이 멈췄습니다"), null, { timeout: 12000 }).catch(() => {});
  const dt = (Date.now() - t0) / 1000;
  check("화면 멈춤 → 10초 안에 '게임 화면이 멈췄습니다'", (await spoken()).includes("게임 화면이 멈췄습니다") && dt <= 10, `${dt.toFixed(1)}초`);
  await page.waitForTimeout(700);
  check("상태창 가운데에 경고가 크게 뜸", (await pip.locator(".pip.tone-p1 .hero-word").textContent().catch(() => "")) === "게임 화면이 멈췄습니다");
  await pip.screenshot({ path: resolve(out, "pip_alert.png") });
  await page.screenshot({ path: resolve(out, "page_alert.png") });
  await page.getByText("재생 계속").click();
  await page.waitForFunction(() => document.querySelector('[data-testid="health"]')?.textContent === "없음", null, { timeout: 8000 }).catch(() => {});
  check("재생 재개 → 경고 해제", (await page.getByTestId("health").textContent()) === "없음");

  // 3) 공유 끝내기 → 즉시 '화면 공유가 끊겼습니다'
  const t1 = Date.now();
  await page.getByText("공유 끝내기").click();
  await page.waitForFunction(() => window.__spoken.some((s) => s.text === "화면 공유가 끊겼습니다"), null, { timeout: 12000 }).catch(() => {});
  const dt1 = (Date.now() - t1) / 1000;
  check("공유 끊김 → 10초 안에 '화면 공유가 끊겼습니다'", (await spoken()).includes("화면 공유가 끊겼습니다") && dt1 <= 10, `${dt1.toFixed(1)}초`);
  await page.waitForTimeout(1200);
  const health = await page.getByTestId("health").textContent();
  const banner = await page.locator(".banner.p1").first().textContent().catch(() => null);
  check("공유 끊김이 상태·배너에 표시됨", health === "shareEnded" && banner?.includes("화면 공유가 끊겼습니다"), `health=${health} banner=${banner}`);
  await page.screenshot({ path: resolve(out, "page.png"), fullPage: true });

  // 다크 테마는 메인과 상태창에 같이 적용된다.
  await page.getByRole("radio", { name: "다크" }).click();
  await page.waitForTimeout(300);
  const themes = [await page.evaluate(() => document.documentElement.dataset.theme), await pip.evaluate(() => document.documentElement.dataset.theme)];
  check("다크 테마가 메인·상태창에 같이 적용", themes.every((t) => t === "dark"), themes.join(","));
  await page.screenshot({ path: resolve(out, "page_dark.png"), fullPage: true });
  await pip.screenshot({ path: resolve(out, "pip_dark.png") });
  await page.getByRole("radio", { name: "라이트" }).click();

  // 녹음 파일: 야누스 문장에 내 녹음을 넣는다. 쿠폰 묶음은 "곧 종료됩니다" 조각이 없으므로 기본 녹음 "버프 꺼져가요"를 튼다.
  {
    const { writeFileSync } = await import("node:fs");
    const rate = 8000, n = rate / 2;
    const wav = Buffer.alloc(44 + n * 2);
    wav.write("RIFF", 0); wav.writeUInt32LE(36 + n * 2, 4); wav.write("WAVE", 8); wav.write("fmt ", 12);
    wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(rate, 24);
    wav.writeUInt32LE(rate * 2, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write("data", 36); wav.writeUInt32LE(n * 2, 40);
    for (let i = 0; i < n; i++) wav.writeInt16LE(Math.round(8000 * Math.sin((2 * Math.PI * 440 * i) / rate)), 44 + i * 2);
    writeFileSync(resolve(out, "janus.wav"), wav);
  }
  await page.locator("details#clips > summary").click();
  await page.getByTestId("clip-file-skill:SOL_JANUS").setInputFiles(resolve(out, "janus.wav"));
  await page.getByTestId("clip-file-name:EXP_COUPON_3X").setInputFiles(resolve(out, "janus.wav"));
  await page.waitForFunction(() => document.querySelector('[data-testid="clip-skill:SOL_JANUS"]')?.textContent?.includes("janus.wav"), null, { timeout: 5000 }).catch(() => {});
  check("녹음 파일 넣기 → 문장 칸에 파일 이름·길이 표시", (await page.getByTestId("clip-skill:SOL_JANUS").textContent()).includes("janus.wav · 0.5초"), await page.getByTestId("clip-skill:SOL_JANUS").textContent());
  await page.getByRole("button", { name: "솔 야누스 ○초 남았습니다 들어 보기" }).click();
  await page.waitForTimeout(200);
  check("녹음 들어 보기 → 파일 재생", (await page.evaluate(() => window.__played.length)) === 1);
  await page.locator("details#clips").screenshot({ path: resolve(out, "clips.png") });

  // M1) 버프창: 02 → 03(실제로 약 6초 뒤 화면)을 6초씩 재생. 야누스 N=90, 쿠폰 N=320.
  await page.evaluate(() => {
    window.__mva.updateSettings({ janusLeadSec: 90, couponLeadSec: 320 });
    window.__spoken.length = 0;
    window.__played.length = 0;
  });
  await page.locator("details.inner input.small").fill("6");
  await page.locator("details.inner input.small").dispatchEvent("change");
  await page.getByTestId("replay-files").setInputFiles([
    resolve(root, "fixtures/fullscreen/02_lock_monsters_no_damage_1367x763.png"),
    resolve(root, "fixtures/fullscreen/03_hunting_active_damage_1368x753.png"),
  ]);
  const m1Start = Date.now();
  await page.waitForFunction(() => window.__mva.store.get().source?.label?.includes("03_hunting"), null, { timeout: 10000 });
  await page.waitForFunction(() => document.querySelector('[data-testid="remain-janus"]')?.textContent === "지금", null, { timeout: 10000 }).catch(() => {});
  const janusRemain = await page.getByTestId("remain-janus").textContent();
  check("알림 표 솔 야누스 '재설치까지': 남은 1:21이 알림 기준 90초보다 적어 '지금'", janusRemain === "지금", janusRemain);
  check(
    "알림 표에 파운틴·쿠폰·비약 남은 시간",
    /초$/.test(await page.getByTestId("remain-fountain").textContent()) &&
      /^5:\d\d$/.test(await page.getByTestId("remain-coupon").textContent()) &&
      /^6\d분$/.test(await page.getByTestId("remain-potion").textContent()),
    [await page.getByTestId("remain-fountain").textContent(), await page.getByTestId("remain-coupon").textContent(), await page.getByTestId("remain-potion").textContent()].join(" / "),
  );
  await page.waitForTimeout(2500);
  await page.getByTestId("overlay").screenshot({ path: resolve(out, "overlay_buffbar.png") });
  await pip.screenshot({ path: resolve(out, "pip_buffs.png") });
  {
    // 야누스는 지금 재설치(큰 칸), 쿠폰은 알림 기준 320초 안이라 아래 한 줄로 남은 시간
    const word = await pip.locator(".hero-word").textContent().catch(() => "");
    const lines = await pip.getByTestId("pip-ending").allTextContents();
    check("알림이 울린 버프는 큰 칸을 야누스가 쓰는 동안 아래 줄에 남은 시간", word === "지금 재설치" && lines.length === 1 && /쿠폰.*5:\d\d$/.test(lines[0]), `${word} / ${lines.join(",")}`);
    // 야누스 기준을 10초로 돌리면 울린 쿠폰이 큰 칸으로, 쿠폰 기준을 줄이면 스킬로 돌아간다
    const hero = () => pip.locator(".hero-label").textContent();
    await page.evaluate(() => window.__mva.updateSettings({ janusLeadSec: 10 }));
    await pip.waitForFunction(() => /쿠폰/.test(document.querySelector(".hero-label")?.textContent ?? ""), null, { timeout: 2000 }).catch(() => {});
    const a = await hero();
    await pip.screenshot({ path: resolve(out, "pip_buff_ending.png") });
    await page.evaluate(() => window.__mva.updateSettings({ couponLeadSec: 30 }));
    await pip.waitForFunction(() => !/쿠폰/.test(document.querySelector(".hero-label")?.textContent ?? ""), null, { timeout: 2000 }).catch(() => {});
    const b = await hero();
    check("상태창 가운데: 알림 기준 안이면 쿠폰, 아니면 스킬 재설치까지", a.includes("쿠폰") && b === "에르다 파운틴" && (await pip.getByTestId("pip-ending").count()) === 0, `${a} → ${b}`);
    await page.evaluate(() => window.__mva.updateSettings({ janusLeadSec: 90, couponLeadSec: 320 }));
  }
  // 02(6초) → 03(6초)까지만 본다. 03 → 02로 되돌아가면 값이 늘어 '갱신'이 되므로 그 전에 센다.
  await page.waitForTimeout(Math.max(0, 11000 - (Date.now() - m1Start)));
  const said = await spoken();
  const playedSrc = await page.evaluate(() => window.__played.map((x) => x.src));
  const mine = playedSrc.filter((x) => x.startsWith("blob:")).length;
  const buffClip = playedSrc.filter((x) => /\/buffs[-.][^/]*\.mp3$/.test(x)).length;
  check("야누스 N=90 → 내 녹음 파일로 한 번만(기계 음성 없음)", mine === 1 && !said.some((t) => t.includes("솔 야누스")), `내 녹음 ${mine}번, 기계 음성 ${JSON.stringify(said)}`);
  check("쿠폰 N=320 → 이름 조각이 모자라 기본 녹음 '버프 꺼져가요' 한 번(기계 음성 없음)", buffClip === 1 && !said.some((t) => t.includes("쿠폰")), JSON.stringify(playedSrc.map((x) => x.split("/").pop())));
  check("02 → 03 사이 다른 알림 없음(오인식 없음)", said.length === 0 && playedSrc.length === 2, `${JSON.stringify(said)} / 재생 ${playedSrc.length}`);
  {
    // 알림이 울릴 때마다 상태창이 푸른색(베이지의 보색)으로 깜빡인다: 울릴 때마다 새로 만들어 애니메이션을 다시 튼다
    const flash = await page.evaluate(() => window.__mva.store.get().flash);
    const fl = await pip.evaluate(() => {
      const el = document.querySelector('[data-testid="pip-flash"]');
      if (!el) return null;
      const cs = getComputedStyle(el);
      return { bg: cs.backgroundColor, anim: cs.animationName, pos: cs.position, pe: cs.pointerEvents };
    });
    check("알림이 울리면 상태창이 푸른색으로 깜빡임(누르기는 막지 않음)", flash >= 2 && fl?.anim === "pip-flash" && fl.pos === "fixed" && fl.pe === "none" && /rgb\(79, 127, 224\)/.test(fl.bg), `${flash}회 / ${JSON.stringify(fl)}`);
  }

  // 진단 리포트: 버프 기록·음성 기록·알림 순간 버프창 그림이 들어 있다(점수 매기기용)
  {
    const [dl] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "진단 리포트 받기" }).click()]);
    const zipPath = resolve(out, "diag.zip");
    await dl.saveAs(zipPath);
    const { execFileSync } = await import("node:child_process");
    const list = execFileSync("unzip", ["-Z1", zipPath]).toString().trim().split("\n");
    const rep = JSON.parse(execFileSync("unzip", ["-p", zipPath, "report.json"]).toString());
    const types = new Set(rep.worker.buffLog.map((e) => e.type));
    const shots = list.filter((n) => n.startsWith("alerts/"));
    const starts = rep.speech.filter((e) => e.type === "request" && /남았습니다|종료됩니다/.test(e.text));
    check("진단 리포트 음성 기록에 녹음 재생이 '녹음 파일'로 남음", rep.speech.some((e) => e.voice === "녹음 파일" && e.text.includes("솔 야누스")) && rep.clips.filter((c) => c.name === "janus.wav").length === 2 && rep.clips.length === 7, JSON.stringify(rep.clips.map((c) => c.name)));
    check(
      "진단 리포트에 버프 기록(처음 봄·확정·알림), 음성 기록, 알림 순간 버프창 그림",
      ["seen", "confirmed", "alert"].every((t) => types.has(t)) && starts.length >= 2 && shots.length >= 1,
      `기록 ${[...types].join(",")} / 음성 ${starts.length} / 그림 ${shots.join(",")}`,
    );
  }

  // 아이콘 등록: 지금 화면 칸을 크게 보여 주고, 견본 저장·지우기가 된다.
  await page.locator("details#icons > summary").click();
  await page.getByTestId("pick-cells").click();
  await page.waitForSelector('[data-testid^="pick-"].pick', { timeout: 5000 }).catch(() => {});
  const picks = await page.locator(".pick").count();
  const known = await page.locator(".pick.known").count();
  check("아이콘 등록: 버프창 칸을 모두 보여 주고 아는 4종을 표시(화면에 있는 것만)", picks >= 30 && known === 4, `칸 ${picks}개, 인식 ${known}개`);
  const tile = page.getByTestId("pick-3");
  await tile.locator("select").selectOption("SMALL_WEALTH_POTION");
  await tile.getByRole("button", { name: "견본으로 저장" }).click();
  await page.waitForFunction(() => document.querySelector('[data-testid="tpl-SMALL_WEALTH_POTION"]')?.textContent?.includes("내 견본"), null, { timeout: 5000 }).catch(() => {});
  check("견본 저장 → 소형 재획비 견본 있음", (await page.getByTestId("tpl-SMALL_WEALTH_POTION").textContent()).includes("내 견본"));
  await page.locator("details#icons").screenshot({ path: resolve(out, "icon_registry.png") });
  await page.getByRole("button", { name: "소형 재물 획득의 비약 견본 지우기" }).click();
  await page.waitForFunction(() => !document.querySelector('[data-testid="tpl-SMALL_WEALTH_POTION"]')?.textContent?.includes("내 견본"), null, { timeout: 5000 }).catch(() => {});
  {
    const row = await page.getByTestId("tpl-SMALL_WEALTH_POTION").textContent();
    check("견본 지우기 → 기본 견본만 남음", !row.includes("내 견본") && row.includes("기본"), row);
  }
  await page.evaluate(() => window.__mva.updateSettings({ janusLeadSec: 10, couponLeadSec: 30 }));
  {
    // 알림 기준 10초로 돌리면 재설치까지 = 남은 지속시간 − 10초
    await page.waitForTimeout(400);
    const r = await page.evaluate(() => ({
      left: window.__mva.store.get().status.buffs.find((b) => b.cls === "SOL_JANUS")?.remainingSec,
      shown: document.querySelector('[data-testid="remain-janus"]').textContent,
      head: [...document.querySelectorAll("th.c-remain")].map((t) => t.textContent),
    }));
    const m = /^(\d+):(\d\d)$/.exec(r.shown) ?? /^()(\d+)초$/.exec(r.shown);
    const sec = m ? Number(m[1] || 0) * 60 + Number(m[2]) : NaN;
    check("야누스 재설치까지 = 남은 지속시간 − 알림 기준(10초), 표 머리 '재설치까지'", Math.abs(sec - (r.left - 10)) <= 1.5 && r.head[0] === "재설치까지" && r.head[1] === "남은 시간", `${r.shown} / 남은 ${r.left?.toFixed(1)}초 / ${r.head.join(",")}`);
  }

  // M2) 사냥 멈춤: 03과 "데미지가 8px 떠오른 03"을 1초씩 번갈아 틀면 활동, 02만 틀면 9초 뒤 멈춤 알림.
  {
    const { createCanvas, loadImage } = createRequire(import.meta.url)("@napi-rs/canvas");
    const { readFileSync, writeFileSync } = await import("node:fs");
    const im = await loadImage(readFileSync(resolve(root, "fixtures/fullscreen/03_hunting_active_damage_1368x753.png")));
    const cv = createCanvas(im.width, im.height);
    const g = cv.getContext("2d");
    g.drawImage(im, 0, 0);
    // 데미지 숫자가 몰린 띠(y 0~420)만 8px 위로 민다
    g.drawImage(im, 0, 8, im.width, 412, 0, 0, im.width, 412);
    writeFileSync(resolve(out, "03_float.png"), cv.toBuffer("image/png"));
  }
  const hunting = () => page.evaluate(() => window.__mva.store.get().status?.hunting);
  await page.evaluate(() => {
    const s = window.__mva.store.get().settings;
    window.__mva.updateSettings({ enabled: { ...s.enabled, stop: true }, stopThresholdSec: 9, stopRepeatSec: 5 });
    window.__mva.stopSession();
  });
  await page.locator("details#clips > summary").click();
  await page.getByTestId("clip-file-stop").setInputFiles(resolve(out, "janus.wav"));
  await page.locator("details.inner input.small").fill("1");
  await page.locator("details.inner input.small").dispatchEvent("change");
  const huntPair = [resolve(root, "fixtures/fullscreen/03_hunting_active_damage_1368x753.png"), resolve(out, "03_float.png")];
  await page.getByTestId("replay-files").setInputFiles(huntPair);
  await page.waitForFunction(() => window.__mva.store.get().source?.label?.includes("03_float"), null, { timeout: 10000 });
  await page.getByTestId("start").click();
  await page.waitForFunction(() => window.__mva.store.get().status?.hunting?.state === "armed", null, { timeout: 10000 }).catch(() => {});
  await page.waitForTimeout(2500);
  // 앞 화면과 미니맵 크기가 달라 "맵 이동"으로 보면 3초 동안 활동을 세지 않는다(MAP_SETTLE_MS). 그 뒤 다시 판정하는지 본다.
  await page.waitForFunction(() => window.__mva.store.get().status?.hunting?.state === "armed", null, { timeout: 5000 }).catch(() => {});
  await page.waitForTimeout(300);
  {
    const h = await hunting();
    const tile = await pip.locator(".tile", { hasText: "사냥" }).locator(".tile-value").textContent().catch(() => "");
    check("사냥 중(데미지가 떠오르는 화면) → '활동 중', 데미지로 판정", h?.state === "armed" && h.lastActivity === "damage" && tile === "활동 중", `${JSON.stringify(h)} / 상태창 ${tile}`);
  }
  // 보정(테스트용 15초. 1초마다 화면이 바뀌므로 데미지가 보이는 판정은 약 15번, 필요 8번)
  await page.evaluate(() => window.__mva.startCalibration(15000));
  await page.waitForFunction(() => window.__mva.store.get().status?.calib?.result, null, { timeout: 20000 }).catch(() => {});
  await page.locator("details#calib > summary").click();
  await page.waitForTimeout(300);
  {
    const res = await page.evaluate(() => window.__mva.store.get().status?.calib?.result);
    const saved = await page.evaluate(() => window.__mva.store.get().damageModel);
    const txt = await page.getByTestId("calib-state").textContent();
    check("데미지 스킨 보정 → 완료, 기준값 저장", !!res?.ok && !!saved && saved.threshold >= 2000 && txt.includes("보정 완료"), `${txt} / 기준 ${saved?.threshold}`);
    await page.locator("details#calib").screenshot({ path: resolve(out, "calib.png") });
  }
  // 락: 02만 튼다(정지 화면이지만 밝기를 흔들어 '화면 멈춤'은 아님)
  await page.evaluate(() => {
    window.__spoken.length = 0;
    window.__played.length = 0;
  });
  await page.getByTestId("replay-files").setInputFiles([resolve(root, "fixtures/fullscreen/02_lock_monsters_no_damage_1367x763.png")]);
  await page.waitForFunction(() => window.__mva.store.get().source?.label?.startsWith("02_lock"), null, { timeout: 10000 });
  const lockAt = await page.evaluate(() => performance.now());
  await page.waitForFunction(() => window.__played.length > 0, null, { timeout: 15000 }).catch(() => {});
  {
    const p = await page.evaluate(() => window.__played.map((x) => x.at));
    const dt = p.length ? (p[0] - lockAt) / 1000 : -1;
    const said = await spoken();
    // 재생 교체가 비동기라 마지막 활동 시각은 조금 앞설 수 있다. 정확한 무활동 시간은 아래 진단 기록으로 본다.
    check("락(데미지 없음) → 약 9초 뒤 '사냥이 멈췄습니다'(녹음 파일로)", dt >= 7.5 && dt <= 10.5 && !said.includes("사냥이 멈췄습니다"), `교체 후 ${dt.toFixed(1)}초, 기계 음성 ${JSON.stringify(said)}`);
  }
  await page.waitForTimeout(700);
  check("상태창 가운데에 '사냥이 멈췄습니다'", (await pip.locator(".pip.tone-p2 .hero-word").textContent().catch(() => "")) === "사냥이 멈췄습니다");
  await pip.screenshot({ path: resolve(out, "pip_stop.png") });
  await page.waitForTimeout(5500);
  check("멈춤이 이어지면 5초마다 반복", (await page.evaluate(() => window.__played.length)) >= 2, `${await page.evaluate(() => window.__played.length)}번`);
  // 다시 사냥 → 경고가 사라진다
  await page.getByTestId("replay-files").setInputFiles(huntPair);
  await page.waitForFunction(() => !window.__mva.store.get().status?.alerts.some((a) => a.key === "stop"), null, { timeout: 8000 }).catch(() => {});
  check("다시 사냥하면 멈춤 경고 해제", !(await page.evaluate(() => window.__mva.store.get().status?.alerts.some((a) => a.key === "stop"))), JSON.stringify((await hunting())?.state));
  // 화면 멈춤(재생 멈춤) → 사냥 멈춤이 아니라 화면 멈춤 경고만, 다시 재생해도 바로 울리지 않는다
  await page.evaluate(() => {
    window.__spoken.length = 0;
    window.__played.length = 0;
  });
  await page.getByText("재생 멈춤(화면 멈춤 흉내)").click();
  await page.waitForFunction(() => window.__spoken.some((s) => s.text === "게임 화면이 멈췄습니다"), null, { timeout: 12000 }).catch(() => {});
  await page.waitForTimeout(1000);
  await page.getByText("재생 계속").click();
  await page.waitForTimeout(3000);
  {
    const said = await spoken();
    const played = await page.evaluate(() => window.__played.length);
    check("화면 멈춤 → '게임 화면이 멈췄습니다'만, 사냥 멈춤은 울리지 않음(재개 직후 포함)", said.includes("게임 화면이 멈췄습니다") && played === 0 && !said.includes("사냥이 멈췄습니다"), `${JSON.stringify(said)} / 녹음 ${played}`);
  }
  {
    const [dl] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "진단 리포트 받기" }).click()]);
    const zipPath = resolve(out, "diag_m2.zip");
    await dl.saveAs(zipPath);
    const { execFileSync } = await import("node:child_process");
    const rep = JSON.parse(execFileSync("unzip", ["-p", zipPath, "report.json"]).toString());
    const hl = rep.worker.huntLog;
    const types = new Set(hl.map((e) => e.type));
    check(
      "진단 리포트에 사냥 기록(1초 요약·상태 바뀜·멈춤 알림·보정)과 멈춤 순간 그림",
      ["sec", "event", "alert", "calib"].every((t) => types.has(t)) && rep.alertShots.some((a) => a.text === "사냥이 멈췄습니다") && rep.worker.damageModel.threshold >= 2000,
      `${[...types].join(",")} / 그림 ${rep.alertShots.map((a) => a.text).join(",")}`,
    );
    const idles = hl.filter((e) => e.type === "alert").map((e) => e.idle);
    check("멈춤 알림 순간 무활동 시간이 9~10초(설정 9초)", idles.length >= 1 && idles.every((x) => x >= 9 && x <= 10), JSON.stringify(idles));
  }
  await page.getByTestId("overlay").screenshot({ path: resolve(out, "overlay_hunt.png") });
  await page.evaluate(() => window.__mva.resetDamageModel());

  // M3) 룬: 04(마을 미니맵)에 rune.png의 룬을 찍은 프레임 등을 만든다
  {
    const { createCanvas, loadImage } = createRequire(import.meta.url)("@napi-rs/canvas");
    const { readFileSync, writeFileSync } = await import("node:fs");
    const load = (p) => loadImage(readFileSync(resolve(root, p)));
    const base = await load("fixtures/fullscreen/04_real_window_capture_1368x800.png");
    const rune = await load("fixtures/minimap/rune.png");
    const occ = await load("fixtures/minimap/rune_occluded_by_cursor.png");
    const make = (name, { stamp, noMinimap }) => {
      const cv = createCanvas(base.width, base.height);
      const g = cv.getContext("2d");
      g.drawImage(base, 0, 0);
      if (noMinimap) {
        g.fillStyle = "rgb(24,28,40)";
        g.fillRect(0, 90, 260, 110);
      }
      // 룬 중심을 (115,108)에: rune.png (103,44), 커서 가림 (104,45)이 중심
      if (stamp === "rune") g.drawImage(rune, 98, 39, 11, 11, 110, 103, 11, 11);
      if (stamp === "cursor") g.drawImage(occ, 99, 40, 11, 11, 110, 103, 11, 11);
      writeFileSync(resolve(out, name), cv.toBuffer("image/png"));
    };
    make("04_rune.png", { stamp: "rune" });
    make("04_rune_cursor.png", { stamp: "cursor" });
    make("04_nomm.png", { noMinimap: true });
    make("04_nomm_rune.png", { stamp: "rune", noMinimap: true });
  }
  const f04 = resolve(root, "fixtures/fullscreen/04_real_window_capture_1368x800.png");
  const runeAlertOn = () => page.evaluate(() => !!window.__mva.store.get().status?.alerts.some((a) => a.key === "rune"));
  await page.evaluate(() => {
    const s = window.__mva.store.get().settings;
    window.__mva.stopSession();
    window.__mva.updateSettings({ enabled: { ...s.enabled, stop: false, rune: true }, runeRepeatSec: 3 });
  });
  await page.getByTestId("clip-file-rune").setInputFiles(resolve(out, "janus.wav"));
  await page.getByTestId("replay-files").setInputFiles([resolve(out, "04_rune.png")]);
  await page.waitForFunction(() => window.__mva.store.get().source?.label?.includes("04_rune"), null, { timeout: 10000 });
  await page.evaluate(() => {
    window.__spoken.length = 0;
    window.__played.length = 0;
  });
  const runeStart = await page.evaluate(() => performance.now());
  await page.getByTestId("start").click();
  await page.waitForFunction(() => window.__played.length > 0, null, { timeout: 8000 }).catch(() => {});
  {
    const p = await page.evaluate(() => window.__played.map((x) => x.at));
    const dt = p.length ? (p[0] - runeStart) / 1000 : -1;
    const said = await spoken();
    check("룬이 있는 미니맵 → '룬이 생성되었습니다'(녹음 파일로)", dt > 0 && dt <= 4 && !said.includes("룬이 생성되었습니다"), `시작 후 ${dt.toFixed(1)}초, 기계 음성 ${JSON.stringify(said)}`);
  }
  await page.waitForTimeout(500);
  {
    const hero = await pip.locator(".pip.tone-p3 .hero-word").textContent().catch(() => "");
    const tile = await pip.locator(".tile", { hasText: "룬" }).locator(".tile-value").textContent().catch(() => "");
    check("상태창 가운데에 '룬이 생성되었습니다', 룬 칸에 '룬 있음'", hero === "룬이 생성되었습니다" && tile.startsWith("룬 있음"), `${hero} / ${tile}`);
    await pip.screenshot({ path: resolve(out, "pip_rune.png") });
  }
  await page.waitForTimeout(3500);
  check("룬이 있는 동안 3초마다 반복", (await page.evaluate(() => window.__played.length)) >= 2, `${await page.evaluate(() => window.__played.length)}번`);
  // 커서가 룬을 덮은 화면과 번갈아도 계속 '있음'
  await page.getByTestId("replay-files").setInputFiles([resolve(out, "04_rune.png"), resolve(out, "04_rune_cursor.png")]);
  await page.waitForTimeout(4500);
  {
    const st = await page.evaluate(() => window.__mva.store.get().status?.rune);
    check("커서가 룬을 덮은 화면과 번갈아도 계속 '룬 있음'", (await runeAlertOn()) && st?.state === "present", JSON.stringify(st));
  }
  // 룬을 쓰면(사라지면) 약 3초 뒤 해제
  await page.getByTestId("replay-files").setInputFiles([f04]);
  const goneAt = await page.evaluate(() => performance.now());
  await page.waitForFunction(() => !window.__mva.store.get().status?.alerts.some((a) => a.key === "rune"), null, { timeout: 8000 }).catch(() => {});
  {
    const dt = (await page.evaluate(() => performance.now())) - goneAt;
    check("룬이 사라지면 약 3초 뒤 알림 해제", !(await runeAlertOn()) && dt >= 2500 && dt <= 5500, `${(dt / 1000).toFixed(1)}초`);
  }
  // 미니맵을 접으면 10초 뒤 '미니맵을 찾지 못했습니다' 한 번
  await page.evaluate(() => {
    window.__spoken.length = 0;
    window.__played.length = 0;
  });
  await page.getByTestId("replay-files").setInputFiles([resolve(out, "04_nomm.png")]);
  await page.waitForFunction(() => window.__spoken.some((s) => s.text === "미니맵을 찾지 못했습니다"), null, { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(3000);
  {
    const n = (await spoken()).filter((x) => x === "미니맵을 찾지 못했습니다").length;
    const tile = await pip.locator(".tile", { hasText: "룬" }).locator(".tile-value").textContent().catch(() => "");
    check("미니맵이 10초 넘게 안 보이면 '미니맵을 찾지 못했습니다'를 한 번만", n === 1 && tile === "미니맵 못 찾음", `${n}번 / 상태창 ${tile}`);
  }
  // 직접 지정: 그림 위에서 끌어 저장하면 그 영역에서 룬을 찾는다
  await page.getByTestId("replay-files").setInputFiles([resolve(out, "04_nomm_rune.png")]);
  await page.waitForTimeout(1200);
  await page.locator("details#minimap > summary").click();
  await page.getByTestId("minimap-shot").click();
  await page.getByTestId("minimap-canvas").waitFor({ timeout: 5000 });
  {
    const cv = page.getByTestId("minimap-canvas");
    const b = await cv.boundingBox();
    const size = await cv.evaluate((el) => ({ w: el.width, h: el.height }));
    const k = b.width / size.w;
    // 게임 왼쪽 위 기준 (15,65)~(215,140) = 프레임 (16,96)~(216,171): 지운 미니맵 자리, 룬(115,108)을 덮는다
    await page.mouse.move(b.x + 15 * k, b.y + 65 * k);
    await page.mouse.down();
    await page.mouse.move(b.x + 120 * k, b.y + 100 * k, { steps: 4 });
    await page.mouse.move(b.x + 215 * k, b.y + 140 * k, { steps: 4 });
    await page.mouse.up();
    await page.locator("details#minimap").screenshot({ path: resolve(out, "minimap_pick.png") });
    await page.getByTestId("minimap-save").click();
  }
  await page.waitForFunction(() => window.__mva.store.get().status?.alerts.some((a) => a.key === "rune"), null, { timeout: 6000 }).catch(() => {});
  {
    const m = await page.evaluate(() => window.__mva.store.get().minimapManual);
    const txt = await page.getByTestId("minimap-state").textContent();
    check(
      "미니맵 직접 지정(마우스로 끌어 저장) → 그 영역에서 룬 감지",
      (await runeAlertOn()) && !!m && Math.abs(m.dx - 15) <= 3 && Math.abs(m.dy - 65) <= 3 && txt.includes("직접 지정"),
      `${JSON.stringify(m)} / ${txt}`,
    );
  }
  await page.evaluate(() => window.__mva.saveMinimapManual({ dx: 0, dy: 0 }, null));
  // 해상도(맵) 변경 → 미니맵을 다시 찾는다
  await page.getByTestId("replay-files").setInputFiles([resolve(root, "fixtures/fullscreen/06_real_window_1024x768_1026x800.png")]);
  await page.waitForTimeout(3500);
  {
    const [dl] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "진단 리포트 받기" }).click()]);
    const zipPath = resolve(out, "diag_m3.zip");
    await dl.saveAs(zipPath);
    const { execFileSync } = await import("node:child_process");
    const rep = JSON.parse(execFileSync("unzip", ["-p", zipPath, "report.json"]).toString());
    const rl = rep.worker.runeLog;
    const found = rl.filter((e) => e.type === "minimap" && e.text.startsWith("미니맵 찾음")).map((e) => e.text);
    check("다른 해상도(1024×768)로 바뀌면 미니맵을 다시 찾음", found.length >= 2 && new Set(found.map((t) => t.split(" @")[0])).size >= 2, found.slice(-2).join(" / "));
    const types = new Set(rl.map((e) => e.type));
    check(
      "진단 리포트에 룬 기록(미니맵·보임·상태·알림)과 룬 순간 미니맵 그림",
      ["minimap", "seen", "event", "alert"].every((t) => types.has(t)) && rep.alertShots.some((a) => a.text === "룬이 생성되었습니다"),
      `${[...types].join(",")} / 그림 ${rep.alertShots.filter((a) => a.text.includes("룬")).length}장`,
    );
  }
  await page.getByTestId("overlay").screenshot({ path: resolve(out, "overlay_rune.png") });

  // M4) 거짓말 탐지기: 04(게임 영역 x 1~1366, y 31~798) 가운데에 탐지기 그림을 붙인 프레임
  {
    const { createCanvas, loadImage } = createRequire(import.meta.url)("@napi-rs/canvas");
    const { readFileSync, writeFileSync } = await import("node:fs");
    const load = (p) => loadImage(readFileSync(resolve(root, p)));
    const base = await load("fixtures/fullscreen/04_real_window_capture_1368x800.png");
    const make = async (name, fixture, cap) => {
      const im = await load(`fixtures/lie_detector/${fixture}.png`);
      const cv = createCanvas(base.width, base.height);
      const g = cv.getContext("2d");
      g.drawImage(base, 0, 0);
      const h0 = im.height - cap;
      g.drawImage(im, 0, 0, im.width, h0, 684 - (im.width >> 1), 400 - (h0 >> 1), im.width, h0);
      writeFileSync(resolve(out, name), cv.toBuffer("image/png"));
    };
    await make("04_lie_keypad.png", "user_audio_keypad", 0);
    await make("04_lie_5x.png", "wiki_click_5x", 9);
  }
  const lieAlertOn = () => page.evaluate(() => !!window.__mva.store.get().status?.alerts.some((a) => a.key === "lie"));
  await page.evaluate(() => {
    const s = window.__mva.store.get().settings;
    window.__mva.stopSession();
    window.__mva.updateSettings({ enabled: { ...s.enabled, stop: false, rune: false, lie: true }, lieRepeatSec: 3 });
  });
  // 카운트다운 숫자가 그대로인 노란 글씨(같은 그림 반복)는 알리지 않는다: 숫자가 1초마다 바뀌어야 한다
  await page.getByTestId("replay-files").setInputFiles([resolve(out, "04_lie_5x.png")]);
  await page.waitForFunction(() => window.__mva.store.get().source?.label?.includes("04_lie_5x"), null, { timeout: 10000 });
  await page.getByTestId("start").click();
  await page.waitForTimeout(6000);
  {
    const st = await page.evaluate(() => window.__mva.store.get().status?.lie);
    // 매 검사마다 후보로 보이되(연속 횟수 3 이상) 숫자가 그대로라 알리지 않아야 한다
    check("클릭형(노란 글씨)이 계속 보여도 카운트다운 숫자가 안 바뀌면(멈춘 그림) 알리지 않음", !(await lieAlertOn()) && st?.state === "none" && st.streak >= 3, JSON.stringify(st));
  }
  // LIE DETECTOR 창(숫자 듣기) → 3번 연속(약 3초) 뒤 알림, 기본 녹음 '거탐 떴어요'. 먼저 평소 화면으로 연속 횟수를 비운다.
  await page.getByTestId("replay-files").setInputFiles([f04]);
  await page.waitForTimeout(2500);
  await page.getByTestId("replay-files").setInputFiles([resolve(out, "04_lie_keypad.png")]);
  await page.waitForFunction(() => window.__mva.store.get().source?.label?.includes("04_lie_keypad"), null, { timeout: 10000 });
  await page.evaluate(() => {
    window.__spoken.length = 0;
    window.__played.length = 0;
  });
  const lieStart = await page.evaluate(() => performance.now());
  await page.waitForFunction(() => window.__played.some((x) => x.src.includes("lie")), null, { timeout: 9000 }).catch(() => {});
  {
    const p = await page.evaluate(() => window.__played.filter((x) => x.src.includes("lie")).map((x) => x.at));
    const dt = p.length ? (p[0] - lieStart) / 1000 : -1;
    const said = await spoken();
    check("LIE DETECTOR 창 → 약 3초 연속 확인 뒤 '거탐 떴어요'(기본 녹음)", dt >= 1.8 && dt <= 6 && !said.some((t) => t.includes("거짓말")), `${dt.toFixed(1)}초, 기계 음성 ${JSON.stringify(said)}`);
  }
  await page.waitForTimeout(500);
  {
    const hero = await pip.locator(".pip.tone-p0 .hero-word").textContent().catch(() => "");
    check("상태창 가운데에 '거짓말 탐지기!' 경고", hero.includes("거짓말 탐지기"), hero);
    await pip.screenshot({ path: resolve(out, "pip_lie.png") });
  }
  await page.waitForTimeout(3500);
  check("떠 있는 동안 3초마다 반복", (await page.evaluate(() => window.__played.filter((x) => x.src.includes("lie")).length)) >= 2, `${await page.evaluate(() => window.__played.length)}번`);
  await page.getByTestId("overlay").screenshot({ path: resolve(out, "overlay_lie.png") });
  // 사라지면 약 3초 뒤 해제
  await page.getByTestId("replay-files").setInputFiles([f04]);
  {
    const t0 = await page.evaluate(() => performance.now());
    await page.waitForFunction(() => !window.__mva.store.get().status?.alerts.some((a) => a.key === "lie"), null, { timeout: 9000 }).catch(() => {});
    const dt = (await page.evaluate(() => performance.now())) - t0;
    check("탐지기가 사라지면 약 3초 뒤 알림 해제", !(await lieAlertOn()) && dt >= 2000 && dt <= 6500, `${(dt / 1000).toFixed(1)}초`);
  }
  // 2026-12-20 실제 게임에서 못 알린 파란 판 한글 입력형: 사용자 화면 그대로 틀면 알린다
  await page.evaluate(() => {
    window.__played.length = 0;
  });
  await page.getByTestId("replay-files").setInputFiles([resolve(root, "fixtures/lie_detector/user_ingame_captcha_red_1365x760.png")]);
  {
    const t0 = await page.evaluate(() => performance.now());
    await page.waitForFunction(() => window.__played.some((x) => x.src.includes("lie")), null, { timeout: 12000 }).catch(() => {});
    const p = await page.evaluate(() => window.__played.filter((x) => x.src.includes("lie")).map((x) => x.at));
    const dt = p.length ? (p[0] - t0) / 1000 : -1;
    // 상태는 0.2초마다 오므로 소리보다 조금 늦게 바뀐다
    await page.waitForFunction(() => window.__mva.store.get().status?.lie?.type === "BLUE_CAPTCHA", null, { timeout: 2000 }).catch(() => {});
    const st = await page.evaluate(() => window.__mva.store.get().status?.lie);
    check("실제 게임 화면의 파란 판 한글 입력형 → '거탐 떴어요'", dt > 0 && dt <= 9 && st?.type === "BLUE_CAPTCHA", `${dt.toFixed(1)}초 / ${JSON.stringify(st)}`);
  }
  await page.getByTestId("replay-files").setInputFiles([f04]);
  await page.waitForFunction(() => !window.__mva.store.get().status?.alerts.some((a) => a.key === "lie"), null, { timeout: 12000 }).catch(() => {});
  {
    const [dl] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "진단 리포트 받기" }).click()]);
    const zipPath = resolve(out, "diag_m4.zip");
    await dl.saveAs(zipPath);
    const { execFileSync } = await import("node:child_process");
    const rep = JSON.parse(execFileSync("unzip", ["-p", zipPath, "report.json"]).toString());
    const ll = rep.worker.lieLog;
    const types = new Set(ll.map((e) => e.type));
    check(
      "진단 리포트에 탐지기 기록(후보·상태·알림)과 알림 순간 그림",
      ["seen", "event", "alert"].every((t) => types.has(t)) && rep.alertShots.some((a) => a.text.startsWith("거짓말 탐지기 알림")) && rep.alertShots.some((a) => a.text.startsWith("탐지기 후보")),
      `${[...types].join(",")} / 그림 ${rep.alertShots.filter((a) => a.text.includes("탐지기")).length}장`,
    );
  }
  await page.evaluate(() => window.__mva.stopSession());

  // 새 버전 안내: 서버의 index.html 스크립트 이름이 바뀌면 안내 띠를 띄운다(자동 새로고침은 하지 않음)
  {
    await page.evaluate(() => window.__mva.checkUpdate());
    const before = await page.getByTestId("update-banner").count();
    const pageUrl = page.url().split("#")[0];
    await page.route(pageUrl, (route) =>
      route.fulfill({ contentType: "text/html", body: '<script type="module" crossorigin src="/maple-voice-alert/assets/index-NEWBUILD.js"></script>' }),
    );
    await page.evaluate(() => window.__mva.checkUpdate());
    await page.waitForTimeout(300);
    const after = await page.getByTestId("update-banner").count();
    // 사냥 중에는 상태창만 보므로 거기에도 표시(같은 화면을 그리는 상태창 문서에서 확인)
    const pips = await Promise.all(ctx.pages().map((p) => p.getByTestId("pip-update").count().catch(() => 0)));
    const inPip = await page.evaluate(() => window.__mva.pipWindow?.document.querySelectorAll('[data-testid="pip-update"]').length ?? -1);
    check("상태창에도 '새 버전 있음' 표시", Math.max(inPip, ...pips) === 1, `상태창 ${inPip}`);
    await page.unroute(pageUrl);
    check("새 버전이 배포되면 '새 버전이 나왔습니다' 안내(같은 버전이면 없음)", before === 0 && after === 1, `전 ${before} / 후 ${after}`);
  }

  // 4) 탭 숨김 중 Worker 주기: 다른 탭을 앞으로 가져와 20초 측정
  await page.getByTestId("replay-files").setInputFiles([resolve(root, "fixtures/fullscreen/03_hunting_active_damage_1368x753.png")]);
  const other = await ctx.newPage();
  await other.goto("about:blank");
  await other.bringToFront();
  await other.waitForTimeout(20000);
  const st = await page.evaluate(() => window.__mva.store.get().status);
  await page.bringToFront();
  if (st.hidden)
    check(
      "탭 숨김 20초 동안 분석 주기 유지(250ms tick, 최대 간격 < 1초)",
      st.tickHidden.count > 60 && st.tickHidden.maxMs < 1000,
      `tickHidden=${JSON.stringify(st.tickHidden)}`,
    );
  else
    console.log(`SKIP  탭 숨김 측정: 이 브라우저에서는 탭이 숨김 상태가 되지 않음(실제 PC에서 확인). 보이는 탭 tick=${JSON.stringify(st.tick)}`);
  check("페이지 오류 없음", errors.length === 0, errors.join(" | "));
} finally {
  await browser.close();
  stopServer();
}
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} 통과`);
process.exit(failed.length ? 1 : 0);
