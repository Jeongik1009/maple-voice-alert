import { BUFF_CLASSES, isBuffClass, type BuffClass } from "../detectors/buffbar/matcher";
import { INNER } from "../detectors/buffbar/parser";
import { DEFAULT_FILES } from "../detectors/buffbar/defaultTemplates";
import type { TemplateMsg } from "../worker/protocol";
import { deleteTemplate, listTemplates, putTemplate } from "./db";
import janusUrl from "../detectors/buffbar/defaults/sol_janus.png";
import erdaUrl from "../detectors/buffbar/defaults/erda_fountain.png";
import coupon3Url from "../detectors/buffbar/defaults/exp_coupon_3x.png";
import wealthUrl from "../detectors/buffbar/defaults/wealth_potion.png";
import coupon4Url from "../detectors/buffbar/defaults/exp_coupon_4x.png";
import smallWealthUrl from "../detectors/buffbar/defaults/small_wealth_potion.png";
import refJanus from "../../fixtures/buff_icons/reference/sol_janus.png";
import refErda from "../../fixtures/buff_icons/reference/erda_fountain.png";
import refCoupon3 from "../../fixtures/buff_icons/reference/exp_coupon_3x.png";
import refCoupon4 from "../../fixtures/buff_icons/reference/exp_coupon_4x.png";
import refWealth from "../../fixtures/buff_icons/reference/wealth_potion.png";
import refSmallWealth from "../../fixtures/buff_icons/reference/small_wealth_potion.png";

/**
 * 버프 아이콘 견본(FR-10.2).
 * - 기본 견본: 앱에 들어 있는 6종(fixture 02와 사용자가 게임에서 자른 아이콘, 원본 크기).
 * - 사용자 견본: "아이콘 등록"에서 실제 화면 칸을 원본 크기(30×30) 그대로 IndexedDB에 저장. 같은 분류는 사용자 견본이 우선.
 * - 안내 그림: 사용자가 보내 준 확대 아이콘. 비교에는 쓰지 않고 "이렇게 생긴 아이콘을 고르세요" 안내로만 보여 준다.
 */
const DEFAULT_URL: Record<keyof typeof DEFAULT_FILES, string> = {
  SOL_JANUS: janusUrl,
  ERDA_FOUNTAIN: erdaUrl,
  EXP_COUPON_3X: coupon3Url,
  WEALTH_POTION: wealthUrl,
  EXP_COUPON_4X: coupon4Url,
  SMALL_WEALTH_POTION: smallWealthUrl,
};

export const GUIDE_URL: Record<BuffClass, string> = {
  SOL_JANUS: refJanus,
  ERDA_FOUNTAIN: refErda,
  EXP_COUPON_3X: refCoupon3,
  EXP_COUPON_4X: refCoupon4,
  WEALTH_POTION: refWealth,
  SMALL_WEALTH_POTION: refSmallWealth,
};

const S = INNER.w;

export interface TemplateEntry {
  /** 사용자 견본은 IndexedDB id, 기본 견본은 "default:<분류>" */
  id: string;
  cls: BuffClass;
  user: boolean;
  rgba: Uint8ClampedArray;
  /** 보기용 PNG 주소 */
  url: string;
}

async function decode(src: Blob | string): Promise<Uint8ClampedArray> {
  const blob = typeof src === "string" ? await (await fetch(src)).blob() : src;
  const bmp = await createImageBitmap(blob);
  const cv = new OffscreenCanvas(S, S);
  const ctx = cv.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(bmp, 0, 0);
  bmp.close();
  return ctx.getImageData(0, 0, S, S).data;
}

export async function rgbaToPng(rgba: Uint8ClampedArray): Promise<Blob> {
  const cv = new OffscreenCanvas(S, S);
  const ctx = cv.getContext("2d")!;
  ctx.putImageData(new ImageData(new Uint8ClampedArray(rgba), S, S), 0, 0);
  return cv.convertToBlob({ type: "image/png" });
}

let objectUrls: string[] = [];

/** 기본 + 사용자 견본을 모두 읽는다. 사용자 견본을 읽지 못하면(IndexedDB 불가) 기본만. */
export async function loadAllTemplates(): Promise<TemplateEntry[]> {
  for (const u of objectUrls) URL.revokeObjectURL(u);
  objectUrls = [];
  const out: TemplateEntry[] = [];
  for (const [cls, url] of Object.entries(DEFAULT_URL) as [BuffClass, string][]) {
    try {
      out.push({ id: `default:${cls}`, cls, user: false, rgba: await decode(url), url });
    } catch {
      /* 기본 견본을 못 읽음: 그 분류는 견본 없음으로 표시된다 */
    }
  }
  try {
    for (const t of await listTemplates()) {
      if (!isBuffClass(t.cls) || t.width !== S || t.height !== S) continue;
      const url = URL.createObjectURL(t.png);
      objectUrls.push(url);
      out.push({ id: t.id, cls: t.cls, user: true, rgba: await decode(t.png), url });
    }
  } catch {
    /* IndexedDB 사용 불가 */
  }
  out.sort((a, b) => BUFF_CLASSES.indexOf(a.cls) - BUFF_CLASSES.indexOf(b.cls) || Number(b.user) - Number(a.user));
  return out;
}

export const toMsg = (list: readonly TemplateEntry[]): TemplateMsg[] =>
  list.map((t) => ({ cls: t.cls, rgba: new Uint8ClampedArray(t.rgba), user: t.user }));

export async function saveUserTemplate(cls: BuffClass, rgba: Uint8ClampedArray) {
  const now = Date.now();
  await putTemplate({ id: `${cls}:${now}:${Math.random().toString(36).slice(2, 7)}`, cls, width: S, height: S, png: await rgbaToPng(rgba), createdAt: now });
}

export async function removeUserTemplate(id: string) {
  await deleteTemplate(id);
}

/** 그 분류의 사용자 견본을 모두 지운다(기본 견본으로 되돌리기). */
export async function resetUserTemplates(cls: BuffClass) {
  for (const t of await listTemplates()) if (t.cls === cls) await deleteTemplate(t.id);
}
