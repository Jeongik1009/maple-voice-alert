# CLAUDE.md — 메이플스토리 사냥 음성 알리미

## 프로젝트 한 줄 요약
메이플스토리 창을 브라우저 화면 공유로 받아 화면 인식으로 상태를 감지하고, 시력이 좋지 않은 사용자에게 **음성(TTS)과 PiP 상태창**으로 알려 주는 정적 웹앱.

## 먼저 읽을 것
1. `SPEC.md`: 요구사항 전체. **[필수]**는 반드시 지키고, **[권장]**은 더 나은 방법이 있으면 바꿔도 된다. 바꿀 때는 이유를 PR·커밋 메시지에 남긴다.
2. `fixtures/README.md`와 `fixtures/labels.json`: 테스트용 스크린샷과 정답.

## 절대 규칙
- 게임에 **키보드·마우스 입력을 보내는 코드는 작성하지 않는다.** 화면을 읽고 소리를 내는 것만 한다.
- 거짓말 탐지기를 자동으로 풀거나 정답을 알려 주는 기능을 만들지 않는다.
- 무거운 ML 모델(TF.js 등)을 쓰지 않는다. 고전적인 영상처리로 해결한다.
- 서버를 두지 않는다. 정적 웹앱으로 만든다.

## 작업 방식
- 시작할 때 **계획 모드**로 SPEC.md를 읽고, M0 구현 계획을 먼저 제안한 뒤 사용자 승인을 받는다.
- 개발은 SPEC §9의 **M0 → M1 → M2 → M3 → M4** 순서로 진행한다. 각 단계가 끝나면 수용 기준을 확인하고, 사용자에게 실제 게임에서 확인할 항목을 정리해 알린다. 사용자 확인 후 다음 단계로 넘어간다.
- 인식기(Detector)는 `{data, width, height}` 입력을 받는 순수 함수로 만들고, `fixtures/`로 **Vitest 단위 테스트**를 먼저 작성한다.
- fixture 스크린샷은 사용자가 손으로 자른 것이라 크기가 조금씩 다르다(1353×763, 1367×763, 1368×753). 절대 좌표를 하드코딩하지 말고 모서리 기준 + 자동 탐지로 처리한다.
- 확대된 아이콘 이미지(`*_zoomed.png`, `*_scaled.png`)는 실제 템플릿으로 쓰지 않는다. 실제 템플릿은 앱의 "템플릿 등록" 기능으로 모은다.
- 위키에서 가져온 거짓말 탐지기 이미지(`lie_detector/wiki_*.png`)의 아래쪽 남색 캡션 띠는 게임 화면이 아니다. 잘라내고 쓴다.
- `labels.json`에서 `verified: false`인 항목은 추정값이다. 테스트가 그 항목 때문에 실패하면 코드를 억지로 맞추지 말고 사용자에게 확인을 요청한다.

## 권장 스택
TypeScript, Vite, Preact, Web Worker + OffscreenCanvas, Web Speech API, Document Picture-in-Picture API, localStorage + IndexedDB, Vitest(+ sharp 또는 @napi-rs/canvas로 PNG 로드).

## 권장 폴더 구조
```
src/
  capture/      FrameSource (display, replay), Layout(게임 영역·ROI 계산)
  worker/       DetectorScheduler, worker 진입점
  detectors/    buffbar/ (parser, matcher, number, tracker), huntingStop/, minimap/, rune/, lieDetector/, health/
  alerts/       AlertManager, tts
  ui/           세션 시작·설정, 템플릿 등록, 보정, PiP, 디버그 오버레이
  storage/      settings(localStorage), templates·frames(IndexedDB)
tests/          fixture 기반 단위 테스트
fixtures/       스크린샷과 labels.json
```

## 용어
세션, 버프창, ROI, 동꼽 락, 리액션 스킬: SPEC §2 참고.
