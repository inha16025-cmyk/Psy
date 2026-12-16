# 미리보기·체크박스 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** 편집기에 서식 반영 미리보기와 체크박스 표시·토글을 더한다.
**Architecture:** 체크 토글은 모델의 제자리 문자 교체로, 미리보기는 별도 모듈 `hwpx-preview.js`가 편집 적용 후 XML + `header.xml`에서 HTML 문자열을 만든다(Node에서 문자열로 시험).
**Spec:** `docs/superpowers/specs/2026-12-16-hwpx-preview-design.md`

## Global Constraints
- 외부 요청 0건. 문서 글자는 항상 escape. 파일의 체크 문자는 바꾸지 않고 표시할 때만 U+FE0E.
- 미리보기 입력 = `applyEdits` 결과 XML(저장과 동일).

## Review Focus
1. 엔티티로 적힌 체크 기호(`&#x2610;`) 토글 → 엔티티 구간을 통째로 교체.
2. 체크만 바꾼 편집이 링크 낀 읽기 전용 문단에서도 저장된다.
3. 체크 + 다른 글자 동시 변경 → 일반 편집 경로(읽기 전용이면 거부).
4. 병합 칸이 있는 표의 열 너비 계산(colSpan>1만 있는 열).
5. header.xml에 없는 IDRef → 기본 서식으로 그리고 오류 없음.

### Task 1: 체크 토글(모델)
- Produces (hwpx-model.js): `CHECK_PAIRS: [string,string][]`, `checkSpots(text) -> {index, char, label}[]`, `toggleAt(text, index) -> string`. para 블록에 `checks:boolean`(체크 기호 존재), 읽기 전용이어도 체크만 바꾸는 편집은 `applyEdits` 허용.
- Tests: `□ 예 □ 아니오` spots/label; toggleAt 왕복; 링크 문단 체크만 변경 저장 → 다른 바이트 동일·linesegarray 유지; 엔티티 체크 교체; 섞인 서식 문단 체크 변경 시 run 유지; 체크+글자 변경한 읽기 전용 문단 throw.

### Task 2: 미리보기 렌더러
- Produces (hwpx-preview.js): `parseHeader(xml) -> Styles`, `renderPreview(sectionXml, styles, images: Map<binId,url>) -> {html, page:{widthMm, marginsMm}}`.
- Tests: charPr height 1400 → `font-size:14pt`, bold → `font-weight:700`; paraPr CENTER → `text-align:center`; 표 칸 너비 비율이 cellSz 비율과 일치, borderFill 테두리 `solid`·배경색; 없는 IDRef 무해; 체크 기호 뒤 U+FE0E; `<script>` 글자 escape; 그림 binaryItemIDRef → `<img src=url>`.

### Task 3: 화면
- [편집]/[미리보기] 탭, 미리보기 종이(너비 비율 맞춤), 안내 문구, 체크 버튼 줄, 분홍 범례, 그림 blob URL.
- e2e: 체크 버튼 탭 → 저장 파일에 ■; 미리보기 전환 시 수정 글자 보임·외부 요청 0·오류 0; 스크린샷 육안 확인.
