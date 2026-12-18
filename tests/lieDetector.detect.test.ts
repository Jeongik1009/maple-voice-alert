import { beforeAll, describe, expect, test } from "vitest";
import { loadFixture, FULLSCREEN } from "./helpers/loadPng";
import { LIE_FIXTURES, loadLie, paste, half, type LieFixture } from "./helpers/lie";
import { imgRect, type Img } from "../src/core/image";
import { findLieDetector, THUMB_H, THUMB_W } from "../src/detectors/lieDetector/detect";
import { SAME_DIGITS, similarity } from "../src/detectors/lieDetector/lieMachine";

type Key = keyof typeof FULLSCREEN;
const KEYS = Object.keys(FULLSCREEN) as Key[];
const NAMES = Object.keys(LIE_FIXTURES) as LieFixture[];
const full = {} as Record<Key, Img>;
const lie = {} as Record<LieFixture, Img>;
let notice: Img;

beforeAll(async () => {
  for (const k of KEYS) full[k] = await loadFixture(FULLSCREEN[k]);
  for (const n of NAMES) lie[n] = await loadLie(n);
  notice = await loadFixture("lie_detector/user_notice_ingame_1336x746.png");
});

const okOf = (img: Img) => findLieDetector(img, imgRect(img)).filter((c) => c.ok);

describe("거짓말 탐지기 감지: 알려진 유형(단서 2개 이상)", () => {
  // 탐지기는 화면 가운데나 오른쪽 아래에 많이 뜬다(SPEC FR-7)
  const spots = [
    { bg: "f01" as Key, at: "가운데" },
    { bg: "f03" as Key, at: "오른쪽 아래" },
    { bg: "f05" as Key, at: "가운데" },
  ];
  for (const n of NAMES)
    for (const s of spots)
      test(`${n} → ${LIE_FIXTURES[n].type} (${s.bg} ${s.at})`, () => {
        const bg = full[s.bg];
        const fg = lie[n];
        const x = s.at === "가운데" ? (bg.width - fg.width) >> 1 : bg.width - fg.width - 30;
        const y = s.at === "가운데" ? ((bg.height - fg.height) >> 1) - 40 : bg.height - fg.height - 100;
        const hits = okOf(paste(bg, fg, x, y));
        expect(hits.map((h) => h.type)).toContain(LIE_FIXTURES[n].type);
        // 찾은 상자의 가운데는 붙인 그림 안에 있어야 한다
        const h = hits.find((c) => c.type === LIE_FIXTURES[n].type)!;
        const cx = (h.box.left + h.box.right) / 2;
        const cy = (h.box.top + h.box.bottom) / 2;
        expect(cx).toBeGreaterThan(x);
        expect(cx).toBeLessThan(x + fg.width);
        expect(cy).toBeGreaterThan(y);
        expect(cy).toBeLessThan(y + fg.height);
        expect(h.clues.length).toBeGreaterThanOrEqual(2);
      });

  test("실제 게임 화면의 시작 안내 창(오른쪽 아래 LIE DETECTOR 'N초 후 … 시작됩니다')", () => {
    const hits = okOf(notice);
    expect(hits.length).toBeGreaterThanOrEqual(1);
    expect(hits[0].type).toBe("LD_WINDOW");
    expect(hits[0].box.left).toBeGreaterThan(1000);
    expect(hits[0].box.top).toBeGreaterThan(380);
  });

  test("크기가 조금 달라도(0.85배·1.15배) 찾는다", () => {
    const miss: string[] = [];
    return (async () => {
      for (const n of NAMES)
        for (const k of [0.85, 1.15]) {
          const fg = await loadLie(n, k);
          const bg = full.f01;
          if (!okOf(paste(bg, fg, (bg.width - fg.width) >> 1, ((bg.height - fg.height) >> 1) - 40)).some((c) => c.type === LIE_FIXTURES[n].type)) miss.push(`${n}×${k}`);
        }
      expect(miss).toEqual([]);
    })();
  });

  test("Worker 경로(drawImage로 1/2 줄인 그림, scale 1)도 같은 결과", () => {
    for (const n of ["wiki_click_5x", "user_sentence_select", "wiki_mushroom_order", "user_audio_keypad", "wiki_text_captcha"] as LieFixture[]) {
      const bg = full.f01;
      const fg = lie[n];
      const img = half(paste(bg, fg, (bg.width - fg.width) >> 1, ((bg.height - fg.height) >> 1) - 40));
      const hits = findLieDetector(img, imgRect(img), 1).filter((c) => c.ok);
      expect(hits.map((h) => h.type), n).toContain(LIE_FIXTURES[n].type);
    }
    const nh = half(notice);
    expect(findLieDetector(nh, imgRect(nh), 1).some((c) => c.ok)).toBe(true);
  });
});

describe("카운트다운 숫자 모양 요약(초가 바뀌는지 보는 시간 단서)", () => {
  const shade = (img: Img, k: number): Img => ({ ...img, data: img.data.map((v, i) => (i % 4 === 3 ? v : Math.min(255, Math.round(v * k)))) });
  const cdOf = (im: Img) => findLieDetector(im, imgRect(im)).filter((c) => c.type === "COUNTDOWN_TEXT" && c.digitThumb);
  for (const n of ["wiki_click_5x", "wiki_click_2x", "user_click_5x"] as LieFixture[])
    test(`${n}: 밝기 ±2%에는 같은 숫자, 오른쪽 자리를 지우면 다른 숫자`, () => {
      const img = paste(full.f01, lie[n], 560, 250);
      const base = cdOf(img).find((c) => c.ok)!;
      expect(base.digitThumb).toHaveLength(THUMB_W * THUMB_H);
      for (const k of [0.98, 1.02]) {
        const s = Math.max(...cdOf(shade(img, k)).map((c) => similarity(c.digitThumb!, base.digitThumb!)));
        expect(s, `밝기 ${k}`).toBeGreaterThanOrEqual(SAME_DIGITS);
      }
      // 오른쪽 자리 숫자(상자 오른쪽 절반)를 바로 왼쪽 바탕색으로 덮어 '다른 숫자'를 흉내 낸다
      const d = base.digits!;
      const ch = { ...img, data: new Uint8ClampedArray(img.data) };
      const mid = Math.round((d.left + d.right) / 2) + 1;
      for (let y = d.top - 2; y < d.bottom + 2; y++)
        for (let x = mid; x < d.right + 2; x++) {
          const i = (y * img.width + x) * 4;
          const j = (y * img.width + d.left - 8) * 4;
          [ch.data[i], ch.data[i + 1], ch.data[i + 2]] = [img.data[j], img.data[j + 1], img.data[j + 2]];
        }
      for (const c of cdOf(ch)) expect(similarity(c.digitThumb!, base.digitThumb!)).toBeLessThan(SAME_DIGITS);
    });
});

describe("거짓말 탐지기 감지: 오탐 금지", () => {
  for (const k of KEYS)
    test(`사냥·마을 화면 ${k} → 없음`, () => {
      expect(okOf(full[k])).toEqual([]);
    });

  test("단서 1개만 맞는 것은 ok가 아니다(근소 탈락으로만 돌려줌)", () => {
    for (const k of KEYS) for (const c of findLieDetector(full[k], imgRect(full[k]))) expect(c.clues.length < 2 || !c.ok).toBe(true);
  });

  test("버섯 창의 흰 판(밝은 회색 판 + 테두리)만으로는 숫자 듣기 창으로 보지 않는다(파란 버튼 필요)", () => {
    const bg = full.f01;
    const fg = lie.user_mushroom_order;
    const hits = okOf(paste(bg, fg, 400, 200));
    expect(hits.map((h) => h.type)).toEqual(["MUSHROOM"]);
  });

  test("노란 글줄만 있고 위에 카운트다운이 없으면 아니다", () => {
    const bg = full.f01;
    const fg = lie.wiki_click_5x;
    // 카운트다운(위쪽 1/4)을 잘라 내고 붙인다
    const cut = { ...fg, data: fg.data.slice(Math.round(fg.height * 0.27) * fg.width * 4), height: fg.height - Math.round(fg.height * 0.27) };
    expect(okOf(paste(bg, cut, 500, 300)).filter((h) => h.type === "COUNTDOWN_TEXT")).toEqual([]);
  });

  test("하늘색 상자에 빨간 글자가 없으면 한글 입력형이 아니다", () => {
    const bg = full.f01;
    const fg = { ...lie.wiki_text_captcha, data: new Uint8ClampedArray(lie.wiki_text_captcha.data) };
    for (let i = 0; i < fg.data.length; i += 4) {
      const [r, g, b] = [fg.data[i], fg.data[i + 1], fg.data[i + 2]];
      if (r > g + 30 && r > b + 10) [fg.data[i], fg.data[i + 1], fg.data[i + 2]] = [78, 177, 213];
    }
    expect(okOf(paste(bg, fg, 500, 300)).filter((h) => h.type === "TEXT_CAPTCHA")).toEqual([]);
  });

  test("1366×768 한 번 검사 시간(Node): 200ms 이하", () => {
    const t = performance.now();
    for (let i = 0; i < 3; i++) findLieDetector(full.f05, imgRect(full.f05));
    expect((performance.now() - t) / 3).toBeLessThan(200);
  });
});
