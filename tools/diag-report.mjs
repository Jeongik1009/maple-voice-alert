// 진단 리포트(zip) 한눈에 보기: node tools/diag-report.mjs <진단.zip> [시간대, 기본 Asia/Seoul]
// 오작동 신고를 받을 때마다 거짓말 탐지기만이 아니라 모든 인식기 기록을 같은 기준으로 훑는다.
import { execFileSync } from "node:child_process";

const [zip, tz = "Asia/Seoul"] = process.argv.slice(2);
if (!zip) throw new Error("사용법: node tools/diag-report.mjs <진단.zip>");
const r = JSON.parse(execFileSync("unzip", ["-p", zip, "report.json"], { maxBuffer: 1 << 28 }).toString());
const w = r.worker;
const at = (ms) => new Date(ms).toLocaleTimeString("ko-KR", { timeZone: tz, hour12: false });
const count = (xs) => Object.entries(xs.reduce((m, x) => ((m[x] = (m[x] ?? 0) + 1), m), {})).sort((a, b) => b[1] - a[1]);
const head = (t) => console.log(`\n== ${t}`);

console.log(r.app, `${Math.round(w.uptimeMs / 60000)}분`, w.frameSizes.map((f) => `${f.w}x${f.h}`).join(" "));
console.log(JSON.stringify(r.settings));

head("말한 알림");
for (const [t, n] of count(r.speech.filter((s) => s.type === "request").map((s) => s.text))) console.log(`${n}번  ${t}`);

head("거짓말 탐지기");
const lie = w.lieLog ?? [];
for (const [t, n] of count(lie.filter((x) => x.lieType).map((x) => `${x.type} ${x.lieType}`))) console.log(`${n}번  ${t}`);
for (const x of lie.filter((x) => x.type === "alert" || x.type === "event" || /[23]\/3/.test(x.text ?? "")))
  console.log(at(x.wall), x.type, x.text, x.lieType ?? "", (x.clues ?? []).join("/"), x.box ? JSON.stringify(x.box) : "");

head("스킬·버프: 끝났는데 알림이 없던 것");
const buff = w.buffLog ?? [];
const NAME = { SOL_JANUS: "솔 야누스", ERDA_FOUNTAIN: "에르다 파운틴", EXP_COUPON_3X: "경험치 3배", EXP_COUPON_4X: "경험치 4배", WEALTH_POTION: "재물 획득의 비약", SMALL_WEALTH_POTION: "소형" };
const KIND = { SOL_JANUS: "janus", ERDA_FOUNTAIN: "fountain", EXP_COUPON_3X: "coupon", EXP_COUPON_4X: "coupon", WEALTH_POTION: "potion", SMALL_WEALTH_POTION: "potion" };
const start = buff.find((x) => x.type === "session")?.wall ?? 0;
const ended = buff.filter((x) => (x.type === "end" || x.type === "renew") && x.predicted <= 0.5 && x.wall > start + 15_000 && r.settings.enabled[KIND[x.cls]]);
const missed = ended.filter((x) => !buff.some((a) => a.type === "alert" && x.wall >= a.wall && x.wall - a.wall < 90_000 && a.text.includes(NAME[x.cls])));
console.log(`끝남 ${ended.length}번 중 ${missed.length}번`);
for (const x of missed) console.log(at(x.wall), x.cls, x.text);
for (const x of buff.filter((x) => x.type === "end" && x.predicted > 10)) console.log(at(x.wall), "남은 시간이 있는데 추적 끝남", x.cls, x.text, x.predicted);
for (const x of buff.filter((x) => x.type === "settings")) console.log(at(x.wall), "설정 바꿈", x.text);

head("미니맵·룬");
for (const x of (w.runeLog ?? []).filter((x) => x.type === "minimap" || x.type === "event")) console.log(at(x.wall), x.text);

head("사냥 멈춤");
for (const x of (w.huntLog ?? []).filter((x) => x.type === "alert" || (x.type === "event" && !x.text.startsWith("데미지 없이")))) console.log(at(x.wall), x.type, x.text);

{
  // 데미지도 뚜렷한 EXP 상승(60칸 이상)도 없던 구간이 설정한 초를 넘겼는데 알림이 없으면 놓친 것
  const secs = (w.huntLog ?? []).filter((x) => x.type === "sec");
  const stops = (w.huntLog ?? []).filter((x) => x.type === "alert").map((x) => x.wall);
  const lim = r.settings.stopThresholdSec * 1000;
  const small = secs.filter((x) => x.exp && x.expN < 60).length;
  console.log(`1초 기록 ${secs.length}개, 경험치 글자가 조금만(60칸 미만) 바뀐 초 ${small}개`);
  let from = null;
  let prev = null;
  for (const x of secs) {
    if (prev && x.wall - prev.wall > 3000) from = null;
    if (from === null || x.dmg >= w.damageModel.threshold || (x.exp && x.expN >= 60)) {
      if (from !== null && x.wall - from > lim + 1000) {
        const a = stops.find((s) => s >= from && s <= x.wall);
        console.log(at(from), `조용했던 ${Math.round((x.wall - from) / 1000)}초:`, a ? `${Math.round((a - from) / 1000)}초 만에 알림` : "알림 없음");
      }
      from = x.wall;
    }
    prev = x;
  }
}

head("화면 이상·성능");
for (const x of w.healthLog ?? []) console.log(JSON.stringify(x));
console.log("판정 간격", JSON.stringify(w.tick), "가장 늦은 처리", w.latencyMaxMs, "ms");

head("그림");
for (const a of r.alertShots ?? []) console.log(a.file, a.text);
