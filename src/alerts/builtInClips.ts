import janusUrl from "../assets/clips/janus.mp3";
import fountainUrl from "../assets/clips/fountain.mp3";
import runeUrl from "../assets/clips/rune.mp3";
import buffsUrl from "../assets/clips/buffs.mp3";
import stopUrl from "../assets/clips/stop.mp3";
import lieUrl from "../assets/clips/lie.mp3";

/**
 * 기본 녹음(사용자가 만든 음성 파일, 2026-12-18). 사이트에 같이 실어 두고, 내 녹음 파일이 없을 때 이것을 튼다.
 * 길이는 ffprobe로 잰 값(재생이 끝났다는 신호가 안 올 때의 대비 시간에 쓴다).
 * 녹음이 없는 알림(시작·화면 이상·미니맵)은 기계 음성으로 말한다.
 */
export interface BuiltInClip {
  id: string;
  name: string;
  durationSec: number;
  url: string;
}

export const BUILT_IN_CLIPS: readonly BuiltInClip[] = [
  { id: "skill:SOL_JANUS", name: "야누스 꺼져가요(기본)", durationSec: 1.464, url: janusUrl },
  { id: "skill:ERDA_FOUNTAIN", name: "파운틴 꺼져가요(기본)", durationSec: 1.488, url: fountainUrl },
  { id: "rune", name: "룬 떴어요(기본)", durationSec: 1.224, url: runeUrl },
  { id: "buffs", name: "버프 꺼져가요(기본)", durationSec: 1.344, url: buffsUrl },
  { id: "stop", name: "사냥 멈췄어요(기본)", durationSec: 1.536, url: stopUrl },
  { id: "lie", name: "거탐 떴어요(기본)", durationSec: 1.344, url: lieUrl },
];
