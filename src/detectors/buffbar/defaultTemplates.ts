import type { BuffClass } from "./matcher";

/**
 * 앱에 함께 넣는 기본 견본(fixture 02에서 원본 크기로 자름, tests/templates.gen.test.ts가 만든다).
 * 4배 쿠폰·소형 재획비는 원본 화면이 없어 사용자가 앱의 "아이콘 등록"으로 넣는다.
 */
export const DEFAULT_FILES = {
  SOL_JANUS: "sol_janus.png",
  ERDA_FOUNTAIN: "erda_fountain.png",
  EXP_COUPON_3X: "exp_coupon_3x.png",
  WEALTH_POTION: "wealth_potion.png",
} as const satisfies Partial<Record<BuffClass, string>>;
