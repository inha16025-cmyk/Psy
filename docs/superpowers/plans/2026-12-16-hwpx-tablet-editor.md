# 탭용 HWPX 편집기 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 갤럭시 탭 S7 크롬에서 HWPX 문단·표 칸 글자를 고쳐 새 HWPX로 저장하고, HWP는 읽기 전용으로 보여 주는 단일 HTML 웹앱.

**Architecture:** 순수 로직(ES 모듈: XML 위치 스캐너, HWPX 모델/편집, CFB+HWP 글자 추출)을 Node 테스트로 검증하고, 빌드 스크립트가 모듈·JSZip·CSS를 `hwpx-editor/index.html` 한 파일로 합친다. 편집은 DOM 재직렬화가 아니라 **원문 문자열의 해당 구간만 교체(splice)**해, 고치지 않은 부분은 바이트 단위로 보존한다.

**Tech Stack:** 바닐라 JS(ES2020), JSZip 3.10(npm, 인라인), 브라우저 `DecompressionStream('deflate-raw')`, Node 22 `node:test`, Playwright(UI 확인).

**Spec:** `docs/superpowers/specs/2026-12-16-hwpx-tablet-editor-design.md`

## Global Constraints
- 네트워크 요청 0건(웹폰트·CDN 금지, 시스템 글꼴 사용).
- 저장 파일 이름: `<원래이름>_수정.hwpx`. 원본 덮어쓰기 없음.
- ZIP 출력: `mimetype` 첫 항목·무압축(STORE), 나머지 항목은 원래 순서와 원래 압축 방식.
- 고치지 않은 문단·파일은 바이트 동일.
- 편집한 문단의 `hp:linesegarray`는 삭제.
- 표 구조·서식 편집 없음.
- UI 문구는 한국어.

## 설계 보완 (스펙 대비, 사용자에게 보고할 것)
샘플 조사 결과 `hp:tab`(45회), `hp:nbSpace`(93회), `hp:fwSpace`(32회)가 흔하다. 이들이 있는 문단을 전부 읽기 전용으로 두면 서식 문서 대부분이 막히므로, 편집 가능 요소로 다룬다: 탭=`\t`(원래 `hp:tab` 태그를 순서대로 재사용, 늘어난 탭은 마지막 탭 태그 복제), 줄바꿈 `hp:lineBreak`=`\n`, `hp:nbSpace`=` `, `hp:fwSpace`=`　`. 그 밖의 인라인 요소(형광펜, 제목 표시, 변경 추적 등)가 있으면 읽기 전용.

## Review Focus
1. 하이퍼링크·필드처럼 글자 사이에 컨트롤이 끼어 있는 문단: 글자가 컨트롤 앞뒤로 갈라져 있으면 읽기 전용이어야 한다(합치면 링크 범위가 바뀜).
2. 빈 표 칸(`<hp:run .../>` 자기닫힘, `hp:t` 없음)에 글자 입력: 새 `hp:t`가 생겨야 한다.
3. `&`, `<`, `>` 등 특수문자 입력·기존 엔티티(`&amp;`, `&#x...;`): 왕복 후 정확히 같은 글자.
4. 표 안 표, 글상자 안 문단 같은 중첩 구조: 바깥 문단과 안쪽 문단을 동시에 고쳐도 서로의 구간을 망가뜨리지 않는다.
5. 섹션이 여러 개(`section0.xml`, `section1.xml`…)인 문서: 모든 섹션이 보이고 각각 저장된다.

---

## 파일 구조
- `hwpx-editor/src/xmlscan.js`: `scanXml(str) -> Node` 위치 정보가 있는 최소 XML 트리.
- `hwpx-editor/src/hwpx-model.js`: 섹션 XML → 블록 모델, 편집 적용.
- `hwpx-editor/src/hwpx-file.js`: ZIP 열기/저장.
- `hwpx-editor/src/hwp-text.js`: CFB 파서 + HWP5 본문 글자 추출.
- `hwpx-editor/src/app.js`, `src/style.css`, `src/template.html`: UI.
- `hwpx-editor/build.mjs`: 한 파일로 합치기. `hwpx-editor/package.json`(jszip, 스크립트).
- `hwpx-editor/test/*.test.mjs`, `test/fixtures.mjs`(테스트용 HWPX를 코드로 생성).
- 공개 샘플(hwpxlib/hwplib 시험 파일)은 저장소에 넣지 않고, `SAMPLES_DIR` 환경변수가 있을 때만 추가 테스트로 돈다.

### Task 1: XML 위치 스캐너

**Interfaces:**
- Produces: `scanXml(src: string) -> {type:'root', children}`; 요소 노드 `{type:'el', name, attrs:{}, start, end, openEnd, closeStart, selfClosing, children, parent}`(start=`<` 위치, end=닫는 태그 끝 다음, openEnd=여는 태그 끝 다음, closeStart=`</` 위치, 자기닫힘이면 openEnd=closeStart=end); 텍스트 노드 `{type:'text', raw, start, end}`. `decodeEntities(raw)`, `escapeText(s)`.

- [ ] Step 1: 테스트 `xmlscan.test.mjs`: 선언·주석·CDATA 건너뜀; `<a x="1"><b/>t&amp;</a>`에서 a.start=0, b.selfClosing, 텍스트 raw `t&amp;`, decode→`t&`; 위치로 잘라 낸 부분문자열이 원문과 같음; `escapeText('a<&>')==='a&lt;&amp;&gt;'`; `&#xAC00;`→`가`.
- [ ] Step 2: 실패 확인 `node --test hwpx-editor/test` → FAIL.
- [ ] Step 3: 구현(정규식 없는 단일 패스, 태그 이름 불일치 시 throw).
- [ ] Step 4: 통과 확인. Step 5: 커밋.

### Task 2: HWPX 섹션 모델과 편집

**Interfaces:**
- Consumes: Task 1.
- Produces: `buildSection(xml: string, sectionIndex: number) -> Block[]`; Block = `{kind:'para', id, text, editable, reason?, mixed}` | `{kind:'table', id, rows, cols, cells:[{row, col, rowSpan, colSpan, paras: Block[]}]}` | `{kind:'box', id, paras: Block[]}`. id 형식 `s{섹션}-p{문단 시작 오프셋}`. `applyEdits(xml: string, edits: Map<id,string>) -> string`.
- 규칙: 문단의 직계 `hp:run` 안의 항목을 순서대로 본다. 글자 있는 `hp:t` 사이에 다른 항목(ctrl, 표, 도형 등)이 끼면 읽기 전용(reason `'글자 사이에 링크·필드 등이 있어요'`). `hp:t`에 허용 외 자식이 있으면 읽기 전용(`'형광펜·변경 추적 등 특수 표시가 있어요'`). 서로 다른 `charPrIDRef`의 run에 글자가 나뉘면 `mixed:true`. 표·글상자(`hp:subList`)는 그 문단 블록 **뒤에** 순서대로 나온다. 글자가 없고 편집 대상 `hp:t`도 없는 문단(예: 표만 담은 문단)은 블록을 내지 않는다, 단 표 칸·글상자 안의 문단은 비어 있어도 낸다.
- 편집: 새 글자는 첫 글자 있는 `hp:t`(없으면 첫 `hp:t`, 그것도 없으면 마지막 run 끝에 새 `<hp:t>`; 자기닫힘 run은 열림/닫힘으로 바꿈)에 넣고 나머지 글자 있는 `hp:t`는 `<hp:t/>`로 비운다. 문단에 run이 없으면 읽기 전용. 편집 문단의 `hp:linesegarray` 제거. 모든 구간 교체는 시작 위치 내림차순으로 적용.

- [ ] Step 1: `test/fixtures.mjs`에 `sectionXml(bodyParas)`와 `makeHwpx(sections) -> Promise<Uint8Array>` 작성(최소 mimetype, version.xml, META-INF/container.xml, Contents/content.hpf, header.xml, section*.xml).
- [ ] Step 2: 테스트 `hwpx-model.test.mjs`: 단순 문단 text/edit 왕복; 다른 문단 바이트 동일; 2×2 표 + 병합 칸 rowSpan/colSpan; 빈 칸 입력 → `<hp:t>새글</hp:t>` 생성(Review 2); `a<b&c` 왕복(Review 3); 링크 사이 글자 → editable false(Review 1); 탭 2개 문단 → text `x\ty\tz`, 편집 후 원래 tab 태그 보존, 탭 3개로 늘리면 마지막 태그 복제; 형광펜 → 읽기 전용; 표 안 표 + 바깥 문단 동시 편집(Review 4); 편집 문단에 linesegarray 없음.
- [ ] Step 3: 실패 확인. Step 4: 구현. Step 5: 통과 확인. Step 6: 커밋.

### Task 3: HWPX 파일 열기/저장

**Interfaces:**
- Consumes: Task 2, JSZip.
- Produces: `openHwpx(bytes: Uint8Array, JSZip) -> Promise<{zip, sections:[{path, xml, blocks}]}>`(섹션은 `Contents/content.hpf` spine 순서, 없으면 파일 이름 숫자 순); `saveHwpx(doc, edits: Map) -> Promise<Uint8Array>`; `editedName(name) -> string`.

- [ ] Step 1: 테스트: 섹션 2개 문서 열기(Review 5); 저장 후 다시 열어 고친 글자 확인; 출력 ZIP 첫 항목 `mimetype` STORE, 항목 순서·압축 방식 원본과 동일, 고치지 않은 항목 내용 동일; `editedName('a.hwpx')==='a_수정.hwpx'`; `SAMPLES_DIR`이 있으면 모든 샘플 HWPX를 열고 첫 편집 가능 문단을 고쳐 저장→재열기 성공(오류 폴더 파일은 열기 실패해도 예외 메시지만 확인).
- [ ] Step 2~5: 실패 확인, 구현(원본 압축 방식은 로드 시 기록해 항목별 `compression` 지정), 통과, 커밋.

### Task 4: HWP 읽기 전용 글자 추출

**Interfaces:**
- Produces: `readHwp(bytes: Uint8Array, inflateRaw: (Uint8Array)=>Promise<Uint8Array>) -> Promise<{ok:true, paras:string[]} | {ok:false, message:string}>`.
- CFB: 512바이트 헤더, DIFAT(헤더 109 + 체인), FAT, 디렉터리, 미니 스트림(4096 미만). HWP: `FileHeader` 서명 `HWP Document File`, 속성 offset 36: bit0 압축, bit1 암호(→ `'암호가 걸린 문서예요'`), bit2 배포용(→ `'배포용 문서라 열 수 없어요'`). `BodyText/Section{n}` 레코드: 헤더 32비트(tag 10비트, level 10비트, size 12비트, 0xFFF면 다음 4바이트), `HWPTAG_PARA_TEXT=67`. 글자: UTF-16LE; 코드 0,10,13,24~31은 1글자 크기(10→`\n`, 30·31→공백), 그 외 32 미만은 8글자 크기(9→`\t`).

- [ ] Step 1: 테스트: CFB 헤더 서명 아님 → `{ok:false}`; `SAMPLES_DIR` 있으면 `changing-paragraph-text.hwp` 글자 비어 있지 않음, `distribution.hwp` → 배포용 메시지.
- [ ] Step 2~5: 실패 확인, 구현, 통과, 커밋.

### Task 5: 화면과 빌드

**Interfaces:**
- Consumes: Task 2~4 전부.
- 빌드: `node hwpx-editor/build.mjs` → `src/*.js`에서 `import`/`export` 줄을 제거해 이어 붙이고, `node_modules/jszip/dist/jszip.min.js`와 CSS를 `template.html`에 넣어 `hwpx-editor/index.html` 생성.
- 화면: 상단 바(열기·저장 버튼, 파일 이름, 고친 개수). 가로(너비 ≥ 900px) 2단: 왼쪽 문서(문단 한 줄 미리보기, 표는 CSS grid + span, 읽기 전용은 회색+자물쇠, 고친 곳은 강조색), 오른쪽 편집칸(textarea, 위치 표시 "표 1 · 2행 3열", mixed 경고, 되돌리기 버튼). 세로는 1단, 편집칸은 하단 시트. HWP면 읽기 전용 배너 "PC 한글에서 HWPX로 저장하면 고칠 수 있어요". 저장은 Blob 다운로드. 고친 것이 있으면 `beforeunload` 경고. 오류는 화면 배너로.

- [ ] Step 1: 빌드 후 Playwright(1280×800, 800×1280)로: fixtures HWPX 업로드 → 표 칸 탭 → 입력 → 저장 다운로드 → `openHwpx`로 재열기해 글자 확인; 네트워크 요청이 페이지 자신 외 0건; 스크린샷 육안 확인.
- [ ] Step 2: 실패 확인 → 구현 → 통과 → 커밋.

### Task 6: 마무리
- [ ] `hwpx-editor/README.md`(한국어: 쓰는 법, 한계, 처음 저장 파일은 PC/맥 한글로 확인), 전체 테스트, 커밋·푸시, 비공개 아티팩트로 게시.
