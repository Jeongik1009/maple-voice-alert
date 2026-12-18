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
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(APP_URL ?? `http://localhost:${PORT}${process.env.BASE_PATH ?? "/"}`);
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
  await pip.waitForSelector(".pip .hero-word");
  check("상태창이 열리고 알리미 상태를 크게 표시", (await pip.locator(".hero-word").textContent()) === "감시 중", await pip.locator(".hero-word").textContent());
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
