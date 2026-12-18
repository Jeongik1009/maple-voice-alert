import { DEFAULT_MODEL, HUE_BINS, MAX_THRESHOLD, MIN_THRESHOLD, type DamageModel } from "./damage";

/**
 * 데미지 스킨 보정(FR-6.3 [권장]). 정상 사냥 중 약 30초 동안 판정마다
 * "새로 생긴 획 픽셀 수"와 그 색 분포를 모아 사용자 데미지 스킨에 맞는 색·임계값을 만든다.
 * - 색: 모인 픽셀의 3% 이상을 차지한 색상 칸만 남긴다(무채색은 항상 허용).
 * - 임계값: 데미지가 보인 판정들의 하위 25% 값의 30%를 MIN_THRESHOLD~MAX_THRESHOLD(2000~4000)로 자른다.
 *   낮추면 락 상태의 효과 움직임(실측 약 450~1400)에 "활동"으로 속고, 높이면 데미지가 드문 순간을 놓쳐 잘못 울린다.
 */
export const CALIBRATE_MS = 30_000;
/** 데미지가 보인 판정이 이보다 적으면 실패 */
export const MIN_ACTIVE_SAMPLES = 8;
const HUE_SHARE = 0.03;

export interface CalibrationResult {
  ok: boolean;
  model?: DamageModel;
  /** 데미지가 보인 판정 수 / 전체 판정 수 */
  activeSamples: number;
  samples: number;
  message: string;
}

export class DamageCalibrator {
  readonly hist = new Array<number>(HUE_BINS).fill(0);
  readonly scores: number[] = [];

  constructor(
    readonly startedAt: number,
    readonly durationMs = CALIBRATE_MS,
  ) {}

  /** 판정 1회 결과(기본 모델로 센 새 획 픽셀 수). 색은 hist에 바로 더한다. */
  add(score: number) {
    this.scores.push(score);
  }

  progress(t: number) {
    return Math.min(1, (t - this.startedAt) / this.durationMs);
  }

  done(t: number) {
    return t - this.startedAt >= this.durationMs;
  }

  finish(now: number): CalibrationResult {
    return makeModel(this.scores, this.hist, now);
  }
}

export function makeModel(scores: number[], hist: number[], now: number): CalibrationResult {
  const active = scores.filter((s) => s >= DEFAULT_MODEL.threshold).sort((a, b) => a - b);
  if (active.length < MIN_ACTIVE_SAMPLES) {
    return {
      ok: false,
      activeSamples: active.length,
      samples: scores.length,
      message: "데미지가 거의 보이지 않았습니다. 사냥이 잘 되는 중에 다시 눌러 주세요.",
    };
  }
  const p25 = active[Math.floor(active.length * 0.25)];
  const threshold = Math.round(Math.min(MAX_THRESHOLD, Math.max(MIN_THRESHOLD, p25 * 0.3)));
  const colored = hist.slice(0, 12).reduce((a, b) => a + b, 0);
  const hues = hist.slice(0, 12).map((n) => colored > 0 && n / colored >= HUE_SHARE);
  return {
    ok: true,
    model: { ...DEFAULT_MODEL, threshold, hues, calibratedAt: now },
    activeSamples: active.length,
    samples: scores.length,
    message: `보정 완료 · 데미지 ${active.length}회 확인`,
  };
}
