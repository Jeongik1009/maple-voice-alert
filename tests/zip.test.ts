import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32, makeZip } from "../src/storage/zip";

describe("zip", () => {
  it("crc32 표준값", () => {
    expect(crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926);
  });

  it("만든 zip을 표준 도구가 풀 수 있다(한글 파일 이름 포함)", () => {
    const enc = new TextEncoder();
    const zip = makeZip([
      { name: "report.json", data: enc.encode('{"ok":true}') },
      { name: "프레임/001.png", data: new Uint8Array([1, 2, 3, 4, 5]) },
    ]);
    const dir = mkdtempSync(join(tmpdir(), "zip-"));
    const p = join(dir, "t.zip");
    writeFileSync(p, zip);
    const out = execFileSync("python3", [
      "-I",
      "-c",
      "import sys,zipfile;z=zipfile.ZipFile(sys.argv[1]);assert z.testzip() is None;print('|'.join(z.namelist()));print(z.read('report.json').decode())",
      p,
    ]).toString();
    expect(out).toContain("report.json|프레임/001.png");
    expect(out).toContain('{"ok":true}');
  });
});
