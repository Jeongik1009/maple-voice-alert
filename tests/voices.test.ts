import { describe, it, expect } from "vitest";
import { describeVoice, pickOfflineVoice, pickVoice, rankKoreanVoices, type VoiceLike } from "../src/alerts/voices";

// 사용자 PC(Edge) 진단 리포트에 나온 한국어 음성 + 다른 언어 하나
const EDGE: VoiceLike[] = [
  { name: "Microsoft Heami - Korean (Korean)", voiceURI: "Microsoft Heami - Korean (Korean)", lang: "ko-KR", localService: true },
  {
    name: "Microsoft HyunsuMultilingual Online (Natural) - Korean (Korea)",
    voiceURI: "Microsoft HyunsuMultilingual Online (Natural) - Korean (Korea)",
    lang: "ko-KR",
    localService: false,
  },
  {
    name: "Microsoft InJoon Online (Natural) - Korean (Korea)",
    voiceURI: "Microsoft InJoon Online (Natural) - Korean (Korea)",
    lang: "ko-KR",
    localService: false,
  },
  {
    name: "Microsoft SunHi Online (Natural) - Korean (Korea)",
    voiceURI: "Microsoft SunHi Online (Natural) - Korean (Korea)",
    lang: "ko-KR",
    localService: false,
  },
  { name: "Microsoft Aria Online (Natural) - English (United States)", voiceURI: "aria", lang: "en-US", localService: false },
];

describe("음성 고르기", () => {
  it("따로 고르지 않으면 딱딱한 Heami 대신 SunHi(Natural)를 쓴다", () => {
    expect(pickVoice(EDGE, null)?.name).toContain("SunHi");
  });

  it("한국어 음성만, 자연스러운 음성을 먼저 보여 주고 Heami는 마지막", () => {
    const names = rankKoreanVoices(EDGE).map((v) => v.name);
    expect(names).toHaveLength(4);
    expect(names[0]).toContain("SunHi");
    expect(names[1]).toContain("InJoon");
    expect(names[3]).toContain("Heami");
  });

  it("사용자가 고른 음성이 있으면 그것을 쓴다", () => {
    expect(pickVoice(EDGE, "Microsoft Heami - Korean (Korean)")?.name).toContain("Heami");
    expect(pickVoice(EDGE, "없는 음성")?.name).toContain("SunHi");
  });

  it("온라인 음성이 실패하면 쓸 오프라인 음성은 Heami", () => {
    expect(pickOfflineVoice(EDGE)?.name).toContain("Heami");
  });

  it("목록에 알아보기 쉬운 이름을 붙인다", () => {
    expect(describeVoice(EDGE[3])).toBe("선희 · 밝은 여성 목소리 (자연스러움)");
    expect(describeVoice(EDGE[0])).toBe("해미 · 기본 목소리(기계음) (오프라인)");
  });
});
