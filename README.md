# 🦖 다이노 점프 (Dino Jump)

> **Google AI Studio · Gemini API**로 만든 무료 웹캠 점프 러너 웹 게임
> 웹캠 앞에서 **진짜로 제자리 점프**하면 공룡 '토리'도 점프하고, 무릎을 굽혀 앉으면 숙여요. 카메라가 없으면 키보드·터치로 플레이. Gemini가 **코스를 설계**하고 한 판이 끝나면 **러닝 코치**가 되어 점프 타이밍을 분석해 줍니다.

**🔗 바로 플레이:** https://djai32521.github.io/Dino_Jump/
**🧪 데모 모드(API 키 없이 모든 기능):** https://djai32521.github.io/Dino_Jump/?demo

![다이노 점프 게임 화면](docs/run_ko.png)

## 주요 기능

| 기능 | 설명 |
|---|---|
| 🏃 사막 러너 | 노을 진 사막을 끝없이 달리며 선인장·회전초·새를 피하기. 속도가 점점 빨라짐(360→760) |
| 📷 몸으로 점프 | MediaPipe Pose Landmarker(lite)가 어깨 높이 변화를 감지 → 제자리 점프 = 점프, 앉기 = 숙이기. 시작 시 기준 자세 보정 |
| ⌨️ 대체 조작 | Space·↑ 점프(길게 누르면 더 높이), ↓ 숙이기, 화면 탭 점프 + ⬇ 버튼 |
| 🗺️ AI 코스 디자이너 | "새 떼 주의보"처럼 테마를 말하면 Gemini가 장애물 종류와 간격(초)을 **JSON 패턴**으로 설계 |
| 🧢 AI 러닝 코치 | 점프 거리 평균, 이른/늦은 점프 수, 부딪힌 장애물을 보내면 등급(S~C) + 총평 + 팁 3개 + 연습 과제 |
| ⭐ 별 아치 | 별 5개를 점프로 먹으면 +50점 |
| 🎨 그림 파일 0개 | 공룡·선인장·새·배경 모두 캔버스 도형으로 그림. WebAudio 효과음 |
| 📱 모바일 · 🌐 한/영 | 반응형, `?lang=en` |
| 🔒 개인정보 | 카메라 영상은 브라우저 안에서만 쓰이고 전송되지 않음. API 키는 localStorage에만 저장 |

## 사용 방법

1. **▶ 키보드로 달리기** 또는 **📷 웹캠으로 달리기**를 누릅니다. 웹캠 모드는 1.5~2m 떨어져 어깨~엉덩이가 보이게 선 뒤 잠시 가만히 있으면 기준 자세를 잽니다.
2. AI 기능을 쓰려면 [Google AI Studio](https://aistudio.google.com/apikey)에서 **Get API key**로 무료 키를 발급합니다.
3. 오른쪽 위 **API 키** 버튼에 붙여넣고 저장합니다. 모델은 기본 `gemini-4-neon`(빠름), 필요하면 `gemini-4-carbon`(최고 성능) / `gemini-helium`(가벼움) / 직접 입력.
4. 오른쪽 **🗺️ AI 코스 디자이너**에 테마를 적고, 한 판 끝나면 **🧢 AI 코칭 받기**를 눌러 보세요.

## 핵심 코드 — 어깨 높이로 점프 판정

```js
const sh = (lm[11].y + lm[12].y) / 2, hip = (lm[23].y + lm[24].y) / 2;
const torso = Math.max(0.08, hip - sh);          // 몸통 길이로 정규화 → 카메라 거리와 무관
const up = (POSE.base - sh) / POSE.torso;         // 기준 자세 대비 얼마나 올라갔나
if (up > 0.2 && POSE.cool <= 0) jump();           // 몸통의 20% 이상 올라가면 점프
else if (up < -0.32) setDuck(true);               // 32% 이상 내려가면 숙이기
```

## 핵심 코드 — Gemini가 코스를 JSON으로 설계

```js
const COURSE_SCHEMA = { type: "OBJECT", properties: {
  name: { type: "STRING" }, intro: { type: "STRING" },
  pattern: { type: "ARRAY", items: { type: "OBJECT", properties: {
    type: { type: "STRING", enum: ["cactus_s","cactus_l","cactus_double","tumbleweed","bird_low","bird_high","stars"] },
    gap:  { type: "NUMBER" } } } } } };
```

게임은 받은 패턴을 검증(종류 필터, 간격 0.7~2.6초 clamp)한 뒤 그대로 스폰 큐로 씁니다.

## 기술 스택

- HTML · CSS · JavaScript (빌드 없음, 서버 없음) · Canvas 2D · WebAudio
- [MediaPipe Tasks Vision](https://ai.google.dev/edge/mediapipe) Pose Landmarker — 버튼을 누를 때만 동적 로드
- Google Gemini API (`generateContent` + `responseSchema` 구조화 출력), 헤더 `x-goog-api-key`
- GitHub Pages

## 로컬 실행

```bash
npx serve .   # 또는 python -m http.server
```
웹캠은 `localhost` 또는 HTTPS에서만 켜집니다.

## 시리즈

AI Studio 게임 31선 · **23편**. 이전 편 [버블 슬링샷](https://djai32521.github.io/Bubble_Slingshot/) · 다음 편 [식스 앤 세븐](https://djai32521.github.io/Six_Seven/)

## 라이선스

MIT © djai32521
