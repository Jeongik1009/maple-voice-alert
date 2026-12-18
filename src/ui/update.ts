/** HTML 속 모듈 스크립트 주소들. 빌드 결과는 파일 이름에 내용 해시가 붙으므로, 다르면 새 버전이다. */
export function moduleScripts(html: string) {
  return [...html.matchAll(/<script\b[^>]*\btype="module"[^>]*\bsrc="([^"]+)"/g)].map((m) => m[1]).join(",");
}
