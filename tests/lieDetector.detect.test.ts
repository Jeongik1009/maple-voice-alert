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
    for (const n of ["wiki_click_5x", "user_sentence_select", "wiki_mushroom_order", "user_audio_keypad", "wiki_text_captcha", "user_blue_captcha_red", "user_blue_captcha_cyan"] as LieFixture[]) {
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

describe("파란 판 한글 입력형(2026-12-20 실제 게임에서 못 알린 탐지기)", () => {
  const INGAME = {
    user_ingame_captcha_red_1365x760: { left: 290, top: 70, right: 528, bottom: 290 },
    user_ingame_captcha_cyan_1356x750: { left: 395, top: 122, right: 633, bottom: 340 },
  };
  const shots = {} as Record<keyof typeof INGAME, Img>;
  beforeAll(async () => {
    for (const k of Object.keys(INGAME) as (keyof typeof INGAME)[]) shots[k] = await loadFixture(`lie_detector/${k}.png`);
  });
  const blueOf = (img: Img, scale: 1 | 2 = 2) => findLieDetector(img, imgRect(img), scale).filter((c) => c.ok && c.type === "BLUE_CAPTCHA");

  for (const k of Object.keys(INGAME) as (keyof typeof INGAME)[])
    test(`${k}: 게임 화면 그대로 → 파란 판 + 글자 그림 띠(+ 노란 초 숫자)`, () => {
      const p = INGAME[k];
      const hits = blueOf(shots[k]);
      expect(hits).toHaveLength(1);
      const b = hits[0].box;
      expect(b.left).toBeGreaterThanOrEqual(p.left - 10);
      expect(b.right).toBeLessThanOrEqual(p.right + 10);
      expect(b.top).toBeGreaterThanOrEqual(p.top - 10);
      expect(b.bottom).toBeLessThanOrEqual(p.bottom + 10);
      expect(hits[0].clues).toEqual(["빨강·하늘색 글자 그림", "파란 판", "노란 초 숫자"]);
      // Worker 경로(1/2로 줄여 넘김)
      expect(blueOf(half(shots[k]), 1)).toHaveLength(1);
    });

  test("뒤 화면의 스킬 효과가 반투명 판에 비쳐도(다른 게임 화면을 10~15% 섞음) 대부분 찾는다", () => {
    // 실제 기록: 판 뒤 효과 때문에 검사 몇 번에 한 번씩 놓침. 상태 기계는 한 번 놓친 것을 봐준다.
    let seed = 11;
    const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
    const bgs = KEYS.map((k) => full[k]);
    let ok = 0;
    let n = 0;
    for (const k of Object.keys(INGAME) as (keyof typeof INGAME)[]) {
      const img = shots[k];
      const p = INGAME[k];
      for (let i = 0; i < 12; i++) {
        const a = 0.1 + 0.05 * rnd();
        const bg = bgs[Math.floor(rnd() * bgs.length)];
        const ox = Math.floor(rnd() * 600);
        const oy = Math.floor(rnd() * 300);
        const v = { ...img, data: new Uint8ClampedArray(img.data) };
        for (let y = p.top; y < p.bottom; y++)
          for (let x = p.left; x < p.right; x++) {
            const s = (y * img.width + x) * 4;
            const t = (((y + oy) % bg.height) * bg.width + ((x + ox) % bg.width)) * 4;
            for (let c = 0; c < 3; c++) v.data[s + c] = Math.round((1 - a) * img.data[s + c] + a * bg.data[t + c]);
          }
        n++;
        if (blueOf(v).length) ok++;
      }
    }
    expect(ok / n).toBeGreaterThanOrEqual(0.9);
  });

  test("파란 판 없이 글자 그림 띠만 게임 화면에 있으면 아니다", () => {
    const src = shots.user_ingame_captcha_red_1365x760;
    const strip = { left: 313, top: 202, right: 511, bottom: 249 };
    const w = strip.right - strip.left;
    const h = strip.bottom - strip.top;
    const data = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) data.set(src.data.subarray(((strip.top + y) * src.width + strip.left) * 4, ((strip.top + y) * src.width + strip.right) * 4), y * w * 4);
    for (const k of KEYS) expect(blueOf(paste(full[k], { data, width: w, height: h }, 600, 400)), k).toEqual([]);
  });

  test("글자 그림 띠가 없는 파란 판(예: 다른 파란 창)은 아니다", () => {
    const img = shots.user_ingame_captcha_cyan_1356x750;
    const v = { ...img, data: new Uint8ClampedArray(img.data) };
    // 띠를 판 색(진한 파랑)으로 덮는다
    for (let y = 250; y < 300; y++)
      for (let x = 415; x < 620; x++) {
        const i = (y * img.width + x) * 4;
        [v.data[i], v.data[i + 1], v.data[i + 2]] = [44, 92, 150];
      }
    expect(blueOf(v)).toEqual([]);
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

  // 2026-12-20 진단: 오디움 '잠긴 문 뒤 실험실 2' 위쪽 벽의 하늘색 빛 로봇 머리 무늬가 파란 판 한글 입력형으로 세 번 잘못 알림.
  // Worker가 보는 1/2 그림(683폭)의 위쪽 200줄만 잘라 둔 것(아래쪽 캐릭터 이름·채팅은 뺌). scale 1로 검사.
  for (const f of ["neg_odium_lab_wall_a_683x200", "neg_odium_lab_wall_b_683x200"])
    test(`실제 오탐 화면 ${f} → 없음`, async () => {
      const img = await loadFixture(`lie_detector/${f}.png`);
      const all = findLieDetector(img, imgRect(img), 1);
      expect(all.filter((c) => c.ok)).toEqual([]);
    });

  // 2026-12-29 진단: 파란 벽 앞 다른 유저의 빨간 "MVP 레드" 칭호 띠를 파란 판 한글 입력형으로 4번 잘못 알림. 칭호 둘레만(이름표 없는 부분).
  // 크기(진짜의 절반)와 색(하늘색 글자 없음)이 따로 걸러야 하므로 2배로 키운 것도 본다.
  for (const k of [1, 2])
    test(`실제 오탐 화면: 빨간 칭호 띠 ${k}배 → 없음`, async () => {
      const src = await loadFixture("lie_detector/neg_red_title_106x75.png");
      const img = { width: src.width * k, height: src.height * k, data: new Uint8ClampedArray(src.data.length * k * k) };
      for (let y = 0; y < img.height; y++)
        for (let x = 0; x < img.width; x++) {
          const i = (Math.floor(y / k) * src.width + Math.floor(x / k)) * 4;
          img.data.set(src.data.subarray(i, i + 4), (y * img.width + x) * 4);
        }
      expect(findLieDetector(img, imgRect(img), 1).filter((c) => c.ok)).toEqual([]);
    });

  // 2026-12-27 진단: 알림 전 후보까지만 갔던 두 화면(버프 두 줄 사이의 하늘, 장비 설명창 옆의 청록 벽)
  for (const f of ["neg_sky_between_buffs_110x44", "neg_wall_by_tooltip_110x70"])
    test(`실제 오탐 후보 ${f} → 없음`, async () => {
      const img = await loadFixture(`lie_detector/${f}.png`);
      expect(findLieDetector(img, imgRect(img), 1).filter((c) => c.ok)).toEqual([]);
    });

  // 2026-12-26 진단: 아르테리아 '최하층 통로 6'의 파란 벽 앞에서 몬스터·검 둘레의 하늘색 빛을 파란 판 한글 입력형으로 잘못 알림.
  // 1/2 그림에서 후보 둘레만(이름표 없는 부분). scale 1로 검사.
  for (const f of ["neg_blue_glow_a_125x90", "neg_blue_glow_b_110x85", "neg_blue_glow_c_110x85"])
    test(`실제 오탐 화면 ${f} → 없음`, async () => {
      const img = await loadFixture(`lie_detector/${f}.png`);
      expect(findLieDetector(img, imgRect(img), 1).filter((c) => c.ok)).toEqual([]);
    });

  // 2026-12-24 진단: 이벤트 진행 글("레벨 범위 몬스터 (챌린저스 …) 2066 / 40000" 5줄)과 그 위 노란 배경 조각을 클릭형으로 잘못 알림.
  // neg_sky_box: 발판과 나무 사이 하늘 + 빨간 MISS·복숭아를 한글 입력형 후보로 봄(알림까지는 안 감).
  // Worker가 보는 1/2 그림(512폭)의 위쪽만. scale 1로 검사.
  for (const f of ["neg_event_progress_a_512x90", "neg_event_progress_b_512x90", "neg_sky_box_512x130"])
    test(`실제 오탐 화면 ${f} → 없음`, async () => {
      const img = await loadFixture(`lie_detector/${f}.png`);
      expect(findLieDetector(img, imgRect(img), 1).filter((c) => c.ok)).toEqual([]);
    });

  test("한글 입력형은 반투명하게 다른 화면이 5% 비쳐도, 1px 어긋나도 찾는다", () => {
    for (const n of ["wiki_text_captcha", "user_text_captcha"] as const)
      for (const k of KEYS)
        for (const d of [0, 1]) {
          const bg = full[k];
          const img = paste(bg, lie[n], 500 + d, 250 + d);
          for (let i = 0; i < img.data.length; i++) img.data[i] = Math.round(img.data[i] * 0.95 + bg.data[i] * 0.05);
          expect(okOf(img).map((h) => h.type), `${n} ${k} ${d}`).toContain("TEXT_CAPTCHA");
        }
  });

  test("파란 판이 화면 위로 잘려 띠 위쪽이 안 보이면 아니다", () => {
    const fg = lie.user_blue_captcha_red;
    const bg = full.f01;
    // 판을 화면 맨 위에 붙여 띠 위 판(안내 글줄·초 숫자 자리)이 화면 밖으로 나가게 한다
    const cut = { ...fg, data: fg.data.slice(110 * fg.width * 4), height: fg.height - 110 };
    expect(okOf(paste(bg, cut, 500, 0)).filter((h) => h.type === "BLUE_CAPTCHA")).toEqual([]);
  });

  test("1366×768 한 번 검사 시간(Node): 200ms 이하", () => {
    const t = performance.now();
    for (let i = 0; i < 3; i++) findLieDetector(full.f05, imgRect(full.f05));
    expect((performance.now() - t) / 3).toBeLessThan(200);
  });
});
