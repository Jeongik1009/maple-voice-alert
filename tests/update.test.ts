import { expect, test } from "vitest";
import { moduleScripts } from "../src/ui/update";

test("빌드된 index.html에서 모듈 스크립트 주소를 뽑는다(새 버전 확인용)", () => {
  const a = `<head><script type="module" crossorigin src="/maple-voice-alert/assets/index-AAA.js"></script></head>`;
  const b = `<head><script type="module" crossorigin src="/maple-voice-alert/assets/index-BBB.js"></script><link rel="stylesheet" href="x.css"></head>`;
  expect(moduleScripts(a)).toBe("/maple-voice-alert/assets/index-AAA.js");
  expect(moduleScripts(a)).not.toBe(moduleScripts(b));
  expect(moduleScripts(`<script src="/x.js"></script>`)).toBe("");
});
