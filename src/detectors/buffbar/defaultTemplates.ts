import type { BuffClass } from "./matcher";

/**
 * 앱에 함께 넣는 기본 견본(원본 크기, tests/templates.gen.test.ts가 만든다).
 * - 야누스·파운틴·3배 쿠폰·재획비: fixture 02 칸에서 자름
 * - 4배 쿠폰·소형 재획비: 사용자가 실제 게임에서 자른 아이콘(fixtures/buff_icons/ingame). 왼쪽 테두리가 잘려
 *   없는 픽셀은 투명(비교에서 뺌)
 */
export const DEFAULT_FILES = {
  SOL_JANUS: "sol_janus.png",
  ERDA_FOUNTAIN: "erda_fountain.png",
  EXP_COUPON_3X: "exp_coupon_3x.png",
  WEALTH_POTION: "wealth_potion.png",
  EXP_COUPON_4X: "exp_coupon_4x.png",
  SMALL_WEALTH_POTION: "small_wealth_potion.png",
} as const satisfies Partial<Record<BuffClass, string>>;
