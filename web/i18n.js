/* DGIST Course Planner — UI language (agent-c, bus #171). Load right after config.js.
   window.I18N = { lang, t(key, vars), set(lang), tr(text) }.
   - lang: localStorage "dgistPlanner.lang", else navigator.language starting with "ko", else "en".
   - t(key, vars): Korean for an English UI string (the key IS the English text), "{name}" placeholders filled from vars.
   - The page's own text is translated by a small DOM translator: every text node and the placeholder/title/
     aria-label/data-title/data-sub attributes are looked up in KO (exact match), then in PATTERNS (numbers,
     terms, "a · b" segments, emoji prefixes). It runs on load and on every DOM change, so modules don't need
     to be rewritten; new code can still call I18N.t() directly. Mark a subtree data-no-i18n to leave it alone.
   - Course titles: when lang is "ko", rows of data/data.json get title = titleKo (titleEn keeps the original),
     and Planner.setLang("ko") is called before the first render (engine strings come back in Korean).
   - set(lang) stores the choice and reloads the page (the simplest way to re-run every render with the engine
     in the new language). */
(function () {
  "use strict";
  const KEY = "dgistPlanner.lang";
  let lang = "en";
  try { lang = localStorage.getItem(KEY) || ""; } catch (e) { lang = ""; }
  if (lang !== "ko" && lang !== "en") lang = /^ko\b/i.test(navigator.language || "") ? "ko" : "en";
  // ?lang=ko|en in the URL wins (handy for links and tests); it is not stored
  const qp = /[?&]lang=(ko|en)\b/.exec(location.search); if (qp) lang = qp[1];
  document.documentElement.lang = lang;

  /* ------------------------------------------------------------------ dictionary (EN -> KO) */
  const KO = {
    // brand, nav, tabs
    "DGIST Planner": "DGIST 플래너", "Plan your way to graduation": "졸업까지의 길을 계획하세요", "DGIST Course Planner": "DGIST 수강 플래너",
    "Plan": "계획", "More": "더보기", "Overview": "개요", "My courses": "내 과목", "Next semester": "다음 학기", "Roadmap": "로드맵",
    "Course map": "과목 지도", "Assistant": "어시스턴트", "Rooms": "강의실", "Data": "데이터", "Settings": "설정", "Navigation": "메뉴",
    "Search courses": "과목 검색", "Setup guide": "설정 가이드", "Quick search": "빠른 검색", "Shortcuts": "단축키", "Close": "닫기", "close": "닫기",
    "Close panels": "패널 닫기", "Jump": "이동", "Ctrl": "Ctrl", "Enter": "Enter", "Esc": "Esc", "move": "이동", "open": "열기",
    "Where you are and what's left until graduation": "지금 위치와 졸업까지 남은 것",
    "Tell the planner what you've already passed": "이미 이수한 과목을 알려 주세요",
    "Courses that fit: prerequisites done, likely to run, no time clashes": "들을 수 있는 과목: 선수과목 충족, 개설 예정, 시간 충돌 없음",
    "Semester by semester until you graduate": "졸업까지 학기별 계획",
    "Your semesters as a staircase; lines show which course unlocks which": "학기를 계단처럼: 선은 어떤 과목이 어떤 과목의 선수과목인지 보여줍니다",
    "Ask about your plan, courses or goals. It checks prerequisites, offerings and your track rules": "계획, 과목, 목표에 대해 물어보세요. 선수과목, 개설 여부, 트랙 요건을 확인합니다",
    "Which rooms are busy, and how stable each course's room and time is": "사용 중인 강의실과 과목별 강의실·시간의 안정성",
    "Offered Courses tables the predictions are built from": "예측에 쓰이는 개설 과목표",
    "Your profile, appearance and data": "프로필, 화면, 데이터",
    "Tell it what you want to become. It picks courses that fit your plan": "되고 싶은 것을 말해 주세요. 계획에 맞는 과목을 골라 드립니다",
    // overview
    "Credit wheel": "학점 휠", "Your trajectory": "나의 진행", "Credit requirements": "학점 요건", "Required courses": "필수 과목",
    "Each slice is one requirement. Hover to see it, click to filter the checklist.": "조각 하나가 요건 하나입니다. 마우스를 올리면 보이고, 클릭하면 체크리스트가 걸러집니다.",
    "Credits per semester (planned) and the climb to 130.": "학기별 학점(계획)과 130학점까지의 과정.",
    "130 credits in total: 58 basic + 72 advanced, with track rules for your enrollment year.": "총 130학점: 기초 58 + 심화 72, 입학 연도별 트랙 요건 적용.",
    "Credits by requirement": "요건별 학점", "Only what's left": "남은 것만", "Hide what you've already closed": "이미 채운 요건 숨기기",
    "of 130 credits": "/ 130학점", "credits left": "학점 남음", "cr left": "학점 남음", "Any courses to reach 130": "130학점까지 아무 과목",
    "Add the courses you've passed": "이수한 과목을 추가하세요",
    "Import them from the portal or tick them in My courses, then the plan fills in.": "포털에서 가져오거나 '내 과목'에서 체크하면 계획이 채워집니다.",
    "Import from portal": "포털에서 가져오기", "Tick courses": "과목 체크하기", "Import my courses": "내 과목 가져오기",
    "Graduation-ready after": "졸업 가능 시점", "Graduation total": "졸업 총계", "Total": "합계", "Total after": "이후 합계",
    "Basic total": "기초 합계", "Advanced total": "심화 합계", "Basic": "기초", "Advanced": "심화",
    "Your semesters": "나의 학기", "planned → planned": "계획 → 계획", "siblings": "같은 그룹",
    "No prerequisites from your passed courses": "이수한 과목 중 선수과목 없음", "from a passed course": "이수한 과목에서",
    "✓ Passed": "✓ 이수", "🎓 Nothing left. Every requirement is closed.": "🎓 남은 것이 없습니다. 모든 요건을 채웠습니다.",
    "Each column is a semester, climbing toward graduation. Hover a course to light up everything it needs and everything it unlocks.": "열 하나가 한 학기입니다. 과목에 마우스를 올리면 필요한 과목과 열리는 과목이 표시됩니다.",
    // requirement / area names used by the web (engine labels come translated from Planner)
    "Basic Science (Math + Phys/Chem/Bio)": "기초과학 (수학 + 물리/화학/생물)", "Basic Science credits": "기초과학 학점",
    "Basic science": "기초과학", "Basic eng.": "기초공학", "Basic eng. elective": "기초공학 선택", "Basic engineering": "기초공학",
    "Convergence": "융복합", "English": "영어", "HSS": "인문사회", "Internship": "인턴십", "Track": "트랙", "UGRP": "UGRP",
    "Math": "수학", "Humanities": "인문", "Humanities & Social Sciences": "인문사회", "Humanities (HSS)": "인문사회 (HSS)",
    "HSS / English": "인문사회 / 영어", "Research / internship": "연구 / 인턴십", "HSS elective credits": "인문사회 선택 학점",
    "Non-Track / Convergence": "비트랙 / 융복합", "Non-Track/Convergence credits": "비트랙/융복합 학점", "Non-track / convergence": "비트랙 / 융복합",
    "Major (track)": "전공 (트랙)", "Research — UGRP": "연구 — UGRP", "Field training — Internship": "현장실습 — 인턴십", "Internship (1 cr required)": "인턴십 (1학점 필수)",
    "Required": "필수", "Requirements": "요건", "Courses": "과목", "Course": "과목", "Credits": "학점", "Semester": "학기",
    // my courses
    "Paste your transcript": "성적표 붙여넣기", "Or tick them one by one": "또는 하나씩 체크하세요",
    "Or copy course codes from anywhere and paste them here. Codes are picked out automatically.": "또는 어디서든 과목 코드를 복사해 여기에 붙여넣으세요. 코드는 자동으로 인식됩니다.",
    "Search by code or title, e.g. CSE2 or linear algebra": "코드나 과목명으로 검색 (예: CSE2, 선형대수)", "Clear all": "모두 지우기",
    "No matches": "일치하는 과목 없음", "✨ Fill standard plan up to my semester": "✨ 내 학기까지 표준 이수 계획 채우기",
    "Fill standard plan up to my semester": "내 학기까지 표준 이수 계획 채우기", "Import from DGIST portal": "DGIST 포털에서 가져오기",
    "Import from the DGIST portal": "DGIST 포털에서 가져오기", "Refresh from DGIST portal": "DGIST 포털에서 새로고침", "Refresh my courses": "내 과목 새로고침",
    // plan
    "Plan for": "계획 학기", "Weekly timetable": "주간 시간표", "Add a course": "과목 추가", "+ add": "+ 추가", "take": "수강", "Take it anyway": "그래도 수강",
    "Remove from plan": "계획에서 빼기", "Blocked by prerequisites": "선수과목 미충족", "Unlikely this term": "이번 학기 개설 어려움",
    "Change a section, remove a course or add one below. Click any course code for details.": "분반을 바꾸거나 과목을 빼고 아래에서 추가하세요. 과목 코드를 누르면 상세 정보가 나옵니다.",
    "Nothing to recommend for this term.": "이번 학기에 추천할 과목이 없습니다.", "Time conflict:": "시간 충돌:", "no timetable data": "시간표 정보 없음",
    "No time/room data for this term.": "이번 학기 시간·강의실 정보 없음.", "Section · time · room": "분반 · 시간 · 강의실",
    "in the loaded timetable": "불러온 시간표에 있음", "in your plan": "계획에 있음", "required course missing": "필수 과목 미이수",
    "Mon": "월", "Tue": "화", "Wed": "수", "Thu": "목", "Fri": "금", "Sat": "토", "Sun": "일",
    // status (engine ids; Planner.statusLabel is used when present)
    "confirmed": "개설 확정", "likely": "개설 유력", "possible": "개설 가능", "unlikely": "개설 어려움", "not offered": "미개설",
    "probably not this term": "이번 학기는 어려울 듯", "ran every past same-season term": "지난 같은 학기에 매번 개설됨",
    "ran sometimes / guide puts it here": "가끔 개설됨 / 가이드상 이 학기", "passed": "이수", "✓ passed": "✓ 이수",
    // roadmap
    "Roadmap to graduation": "졸업 로드맵", "Start term": "시작 학기", "Max terms": "최대 학기 수", "after this term": "이 학기 이후", "no courses": "과목 없음",
    "All requirements are already met. 🎓": "모든 요건을 이미 충족했습니다. 🎓", "Nothing can be planned from this term.": "이 학기부터는 계획할 수 있는 과목이 없습니다.",
    "Each term assumes all earlier picks are passed. Availability is predicted from past tables of the same season; hover a course for the reasons.": "각 학기는 앞서 고른 과목을 모두 이수했다고 가정합니다. 개설 여부는 지난 같은 학기 시간표로 예측하며, 과목에 마우스를 올리면 이유가 보입니다.",
    "Courses that never appear in the loaded tables can't be scheduled; raise max credits or check the Next term tab's \"unlikely\" list.": "불러온 시간표에 한 번도 없는 과목은 배치할 수 없습니다. 최대 학점을 늘리거나 '다음 학기' 탭의 '개설 어려움' 목록을 확인하세요.",
    // course drawer / palette
    "Prerequisites": "선수과목", "Unlocks": "다음 과목", "Forecast": "개설 예측", "Will it run?": "개설될까?", "Usually": "보통", "Room": "강의실",
    "✓ I passed this": "✓ 이수했어요", "Unmark passed": "이수 표시 취소", "None, you can take it any time.": "없음. 언제든 들을 수 있습니다.",
    "Not in the catalog.": "카탈로그에 없는 과목입니다.", "Recommended for": "권장 시기", "Why": "이유", "What kind": "구분", "Starts": "시작",
    "Open its details": "상세 보기", "Click a course code": "과목 코드를 누르세요",
    "Search a course (CSE201, linear…) or type a command": "과목 검색 (CSE201, 선형…) 또는 명령 입력", "Search any course or command": "과목이나 명령 검색",
    "Go to Overview": "개요로 이동", "Go to My courses": "내 과목으로 이동", "Go to Next term plan": "다음 학기 계획으로 이동",
    "Go to Roadmap to graduation": "졸업 로드맵으로 이동", "Go to Rooms forecast": "강의실 예측으로 이동", "Go to Data & upload": "데이터·업로드로 이동",
    "Open setup guide": "설정 가이드 열기", "Switch theme": "테마 바꾸기", "Click again to reset": "한 번 더 누르면 초기화", "Click again to clear": "한 번 더 누르면 지워집니다",
    "Programs": "프로그램", "Profile": "프로필",
    // settings
    "Appearance": "화면", "Your data": "내 데이터", "System": "시스템", "Light": "라이트", "Dark": "다크", "System theme": "시스템 테마",
    "System theme (click to switch)": "시스템 테마 (눌러서 변경)", "Light theme (click to switch)": "라이트 테마 (눌러서 변경)", "Dark theme (click to switch)": "다크 테마 (눌러서 변경)",
    "Follow your device": "기기 설정 따르기", "Bright and clean": "밝고 깔끔하게", "Easy on the eyes": "눈이 편하게",
    "Everything in the planner follows these. Changes apply instantly.": "플래너 전체에 적용됩니다. 변경 사항은 바로 반영됩니다.",
    "Korean student": "한국인 학생", "International student": "외국인 학생", "Started in spring": "봄학기 입학", "Started in fall": "가을학기 입학",
    "Spring intake (Korean)": "봄학기 입학 (한국인)", "Fall intake (International)": "가을학기 입학 (외국인)",
    "2nd track": "두 번째 트랙", "2nd major": "복수전공", "Minor": "부전공", "minor": "부전공", "No": "아니요", "Enrolled": "입학 연도",
    "Semesters done": "이수한 학기", "Max credits / term": "학기당 최대 학점", "Max credits per session": "계절학기당 최대 학점",
    "Plan summer and winter sessions": "여름·겨울 계절학기 계획", "Summer & winter sessions": "여름·겨울 계절학기",
    "If you stay on campus between semesters, the roadmap can use summer and winter courses, and puts the internship there.": "방학에도 학교에 있다면 로드맵에 계절학기 과목을 넣고 인턴십도 그때 배치합니다.",
    "Credits earned outside the regular timetable.": "정규 시간표 밖에서 얻은 학점.", "Count them as": "인정 영역",
    "Summer study at a partner university abroad (1st and 2nd year). Usually 6–8 credits. Ask the International Affairs Team how yours are recognized.": "1·2학년 해외 협정대학 여름 학기. 보통 6–8학점이며, 인정 방식은 국제협력팀에 문의하세요.",
    "Import from DGIST portal ": "DGIST 포털에서 가져오기", "Courses, semester and intake": "과목, 학기, 입학 시기", "Run setup guide again": "설정 가이드 다시 실행",
    "Track, year, courses": "트랙, 입학 연도, 과목", "Export backup": "백업 내보내기", "Save your plan as a file": "계획을 파일로 저장",
    "Restore backup": "백업 복원", "Load a saved file": "저장한 파일 불러오기", "Reset everything": "모두 초기화", "Clear profile and courses": "프로필과 과목 지우기",
    "Stored only in this browser.": "이 브라우저에만 저장됩니다.", "Language": "언어",
    // wizard
    "Track": "트랙", "Where you are": "현재 상황", "Ready": "완료", "What do you study?": "무엇을 전공하나요?",
    "Pick your main track. You can change it any time.": "주전공 트랙을 고르세요. 언제든 바꿀 수 있습니다.", "Doing a 2nd major or a minor?": "복수전공이나 부전공을 하나요?",
    "Continue →": "계속 →", "Skip for now": "나중에 하기", "← Back": "← 이전", "Where are you now?": "지금 어디쯤인가요?",
    "This sets your graduation rules and which courses fit your year.": "졸업요건과 학년에 맞는 과목이 정해집니다.", "I am a…": "나는…",
    "My 1st semester was in spring": "첫 학기가 봄학기였어요", "My 1st semester was in fall": "첫 학기가 가을학기였어요", "I entered DGIST in": "DGIST 입학",
    "Semesters I've finished": "마친 학기 수", "Credits I want per semester": "학기당 원하는 학점", "Just starting": "이제 시작",
    "12 · light": "12 · 가볍게", "18 · normal": "18 · 보통", "21 · heavy": "21 · 많이",
    "Which courses have you passed?": "어떤 과목을 이수했나요?", "Choose the easiest way. You can fix individual courses later in": "가장 쉬운 방법을 고르세요. 개별 과목은 나중에 여기서 고칠 수 있어요:",
    "Log in once: courses, semester and intake are filled in for you. Password is encrypted, never stored.": "한 번만 로그인하면 과목, 학기, 입학 시기가 채워집니다. 비밀번호는 암호화되며 저장되지 않습니다.",
    "Use the standard plan": "표준 이수 계획 사용", "Paste from the portal": "포털에서 붙여넣기",
    "Copy your course list and paste it. Course codes are found automatically.": "과목 목록을 복사해 붙여넣으세요. 과목 코드는 자동으로 찾습니다.",
    "Keep what I already entered": "이미 입력한 것 유지", "I'm just starting, nothing yet": "이제 시작해서 아직 없어요", "Nothing to add yet.": "아직 추가할 것이 없습니다.",
    "You're all set!": "준비 완료!", "credits to go.": "학점 남았습니다.", "Plan next semester": "다음 학기 계획하기", "Courses that fit, with times and rooms": "시간과 강의실까지 맞춘 과목",
    "See road to graduation": "졸업까지의 길 보기", "Semester by semester": "학기별로", "Check my progress": "진행 상황 확인", "What's still missing": "아직 부족한 것",
    "Algorithms, systems, AI": "알고리즘, 시스템, AI", "Circuits, signals, devices": "회로, 신호, 소자", "From quantum to cosmos": "양자에서 우주까지",
    "Molecules and reactions": "분자와 반응", "Cells, genes, life": "세포, 유전자, 생명", "Neurons and behaviour": "뉴런과 행동",
    "Robots, machines, design": "로봇, 기계, 설계", "Materials from atoms up": "원자부터 시작하는 재료", "Processes and energy": "공정과 에너지",
    "Your plan is ready 🎉": "계획이 준비됐어요 🎉",
    // portal import dialog
    "Portal login ID": "포털 아이디", "Password": "비밀번호", "Send the 2-step code by": "2단계 인증 코드 받는 방법", "E-mail": "이메일", "SMS": "문자",
    "Enter the code": "코드 입력", "I'll type it": "직접 입력", "Read it from Gmail": "Gmail에서 읽기", "Gmail address": "Gmail 주소", "Gmail app password": "Gmail 앱 비밀번호",
    "Cancel": "취소", "Continue": "계속", "Import courses": "과목 가져오기", "Use these courses": "이 과목 사용", "Keep courses I already entered": "이미 입력한 과목 유지",
    "Cancel import": "가져오기 취소", "Yes, cancel the import": "네, 가져오기를 취소합니다", "Log in again": "다시 로그인", "Use saved login (this computer)": "저장된 로그인 사용 (이 컴퓨터)",
    "or log in with another account": "또는 다른 계정으로 로그인", "This takes 5–20 seconds.": "5–20초 걸립니다.", "Count this semester as completed": "이번 학기를 이수한 것으로 계산",
    "Leave it off to plan around them: they stay out of your passed courses.": "끄면 이번 학기 과목은 이수 과목에서 빠지고 그 주변으로 계획합니다.",
    "Fills in the courses you've passed, your enrollment year and semesters. Failed or withdrawn courses are skipped.": "이수한 과목, 입학 연도, 학기를 채워 줍니다. 낙제·철회 과목은 제외됩니다.",
    "Log in once. Your passed courses, semester and intake are filled in automatically. Your password is encrypted in the browser and never stored.": "한 번만 로그인하세요. 이수 과목, 학기, 입학 시기가 자동으로 채워집니다. 비밀번호는 브라우저에서 암호화되며 저장되지 않습니다.",
    "Import is temporarily unavailable. You can tick the courses you've taken by hand in": "가져오기를 잠시 사용할 수 없습니다. 들은 과목은 여기서 직접 체크할 수 있어요:",
    "Developer note": "개발자 메모", "You can close this window and come back: the login waits here for a few minutes.": "이 창을 닫았다가 돌아와도 됩니다. 로그인은 몇 분간 유지됩니다.",
    "The code e-mail (or an SMS forwarded to Gmail) is read once and the app password is dropped.": "코드 메일(또는 Gmail로 전달된 문자)을 한 번 읽은 뒤 앱 비밀번호는 폐기됩니다.",
    "Opens the online planner, where portal import works": "포털 가져오기가 되는 온라인 플래너를 엽니다",
    // assistant
    "What do you want to get out of DGIST?": "DGIST에서 무엇을 얻고 싶나요?", "Planner assistant": "플래너 어시스턴트", "Send": "보내기", "Thinking…": "생각 중…",
    "Clear chat": "대화 지우기", "Copy": "복사", "Copied": "복사됨", "Edit": "수정", "Add all": "모두 추가", "Goals": "목표", "Later": "나중에", "Planning": "계획",
    "Good alternatives": "좋은 대안", "Here's what I can do": "제가 할 수 있는 것", "Message the assistant": "어시스턴트에게 메시지", "new line": "줄바꿈", "send ·": "보내기 ·",
    "Ask anything, e.g. “Can I take CSE301 next semester?”": "무엇이든 물어보세요. 예: “다음 학기에 CSE301 들을 수 있어?”",
    "Ask the same question again": "같은 질문 다시 하기", "Put this question back in the box": "이 질문을 입력창에 다시 넣기", "↓ New message": "↓ 새 메시지",
    "Open Overview": "개요 열기", "Open Plan": "계획 열기", "Open Roadmap": "로드맵 열기", "See it in the Roadmap": "로드맵에서 보기", "Add your courses": "과목 추가하기",
    "Mark courses as passed": "이수 과목 표시하기", "Your plan is empty": "계획이 비어 있습니다", "You can graduate now": "지금 졸업할 수 있습니다",
    "You meet every graduation requirement": "모든 졸업요건을 충족했습니다", "You meet every graduation requirement.": "모든 졸업요건을 충족했습니다.",
    "Credit areas still short": "아직 부족한 학점 영역", "No 2nd track set": "두 번째 트랙 없음", "Drop 2nd track": "두 번째 트랙 빼기",
    "Which track for the 2nd major/minor?": "복수전공/부전공 트랙은?", "That's your main track": "주전공 트랙입니다", "No summer/winter data": "계절학기 정보 없음",
    "No English-taught courses found": "영어 강의를 찾지 못했습니다", "Load must be 12–21 credits": "학점은 12–21 사이여야 합니다",
    "The AI service isn't available right now, so this answer comes from the course data.": "지금은 AI를 사용할 수 없어 과목 데이터로 답했습니다.",
    "The AI has hit its question limit for now, so this answer comes from the course data.": "AI 질문 한도에 도달해 과목 데이터로 답했습니다.",
    "The AI had a hiccup, so this answer comes from the course data.": "AI에 잠시 문제가 있어 과목 데이터로 답했습니다.",
    "The AI took too long to answer, so here's what the course data says. Press Try again to ask the AI once more.": "AI 응답이 너무 오래 걸려 과목 데이터로 답했습니다. 다시 시도를 누르면 AI에 다시 물어봅니다.",
    "Stopped. Edit your question or press Try again.": "중지했습니다. 질문을 고치거나 다시 시도를 누르세요.", "Try again": "다시 시도",
    "You haven't added any passed courses yet, so answers assume you're starting from zero.": "아직 이수 과목이 없어서 처음부터 시작한다고 가정합니다.",
    "You haven't marked any passed courses, so this assumes you're starting from zero.": "이수 과목 표시가 없어서 처음부터 시작한다고 가정합니다.",
    "Buttons in my answers change your plan or settings right away. Everything stays in this browser.": "답변 속 버튼은 계획이나 설정을 바로 바꿉니다. 모든 것은 이 브라우저에만 남습니다.",
    "You're welcome! Anything else about your plan?": "천만에요! 계획에 대해 더 궁금한 것이 있나요?",
    "🎓 You already meet every requirement.": "🎓 이미 모든 요건을 충족했습니다.", "🎓 Nothing left to plan: you meet every requirement.": "🎓 더 계획할 것이 없습니다. 모든 요건을 충족했습니다.",
    "🎓 You already meet every graduation requirement. Ask me about electives or a 2nd major.": "🎓 이미 모든 졸업요건을 충족했습니다. 선택 과목이나 복수전공에 대해 물어보세요.",
    "AI answers (Gemini) based on your profile and the course catalog. Double-check before registering.": "프로필과 과목 카탈로그를 바탕으로 한 AI(Gemini) 답변입니다. 수강신청 전에 꼭 확인하세요.",
    "Offline mode: the AI is unavailable right now, so this matches keywords in course titles.": "오프라인 모드: 지금은 AI를 쓸 수 없어 과목명 키워드로 찾습니다.",
    "Not offered in any loaded term (curriculum only)": "불러온 학기에 개설된 적 없음 (교육과정에만 있음)",
    "No matching course titles in the loaded tables. Try a more specific field.": "불러온 시간표에 맞는 과목명이 없습니다. 분야를 더 구체적으로 말해 보세요.",
    "The loaded tables have no summer or winter sessions, so I can't predict them yet.": "불러온 시간표에 계절학기가 없어서 아직 예측할 수 없습니다.",
    "Seasonal sessions are also a good time for the 1-credit internship.": "계절학기는 1학점 인턴십을 하기에도 좋은 시기입니다.",
    "UGRP research and the internship are planned by hand. Enter them in Settings when you sign up.": "UGRP 연구와 인턴십은 직접 계획합니다. 신청하면 설정에 입력하세요.",
    "Something went wrong while I was looking at your data. Try rephrasing, or reload the page if it keeps happening.": "데이터를 보다가 문제가 생겼습니다. 다르게 물어보거나 계속되면 새로고침하세요.",
    "I didn't catch a question there. Try one of these:": "질문을 잘 못 알아들었어요. 이렇게 물어보세요:",
    "Showing the first 3 courses. Ask about the others separately.": "처음 3과목만 보여 드립니다. 나머지는 따로 물어보세요.",
    "Pick another section on the Plan tab, or remove one of them.": "계획 탭에서 다른 분반을 고르거나 하나를 빼세요.",
    "Heavier terms finish sooner, but more than 18 credits is a lot alongside UGRP.": "학점을 많이 들으면 빨리 끝나지만, UGRP와 함께 18학점 넘게는 벅찹니다.",
    "Lighter terms are fine, but watch the prerequisite chains: they can push required courses back a year.": "가볍게 들어도 괜찮지만 선수과목 연결을 조심하세요. 필수 과목이 1년 밀릴 수 있습니다.",
    "You don't have a 2nd major or minor set.": "복수전공이나 부전공이 설정되어 있지 않습니다.",
    "I already passed": "이미 이수했어요", "I want to work on AI after graduation": "졸업 후 AI 분야에서 일하고 싶어요",
    "I also want to become a semiconductor specialist": "반도체 전문가도 되고 싶어요", "Robotics, but keep my load light": "로봇공학, 하지만 학점은 가볍게",
    "Which courses could I take in summer?": "여름에 들을 수 있는 과목은?",
    // rooms / campus map
    "Campus map": "캠퍼스 지도", "DGIST campus map": "DGIST 캠퍼스 지도", "Directions": "길찾기", "Between my classes": "수업 사이 이동", "Busy rooms": "사용 중인 강의실",
    "Busy now": "지금 사용 중", "Day": "요일", "Time of day": "시간", "Now": "지금", "From": "출발", "Swap": "바꾸기", "Swap from and to": "출발·도착 바꾸기",
    "Floors": "층", "Elevator": "엘리베이터", "Stairs": "계단", "EXIT": "출구", "Housing": "기숙사", "Research": "연구동", "Classes": "강의동",
    "Hyeonpung creek": "현풍천", "Science &amp; Technology Park": "과학기술단지", "Science & Technology Park": "과학기술단지", "Show this floor": "이 층 보기",
    "Show whole campus": "캠퍼스 전체 보기", "Route from here": "여기서 출발", "Route to here": "여기로 도착", "Route floors:": "경로 층:", "Zoom in": "확대", "Zoom out": "축소",
    "♿ Step-free": "♿ 계단 없이", "♿ step-free": "♿ 계단 없이", "☂ indoors all the way": "☂ 끝까지 실내로", "show →": "보기 →",
    "Click a building to see its floors. Pick two rooms to get walking directions.": "건물을 누르면 층이 보입니다. 강의실 두 곳을 고르면 걷는 길을 알려 드립니다.",
    "Rooms with a class at this time are highlighted on the map": "이 시간에 수업이 있는 강의실이 지도에 표시됩니다",
    "Enter both a start and a destination.": "출발지와 도착지를 모두 입력하세요.", "Type two rooms, e.g.": "강의실 두 곳을 입력하세요. 예:",
    ", or click a room on the floor plan.": ", 또는 층 평면도에서 강의실을 누르세요.", "Pick courses in": "과목을 고르세요:", "Next term plan": "다음 학기 계획",
    "to see how long the walk between them takes.": "수업 사이 걷는 시간을 볼 수 있습니다.",
    "Building": "건물", "Room / course filter": "강의실 / 과목 필터", "Min. probability": "최소 확률", "Term": "학기", "Usual room": "주 강의실", "Usual start": "주 시작 시간",
    "Ran in": "개설 횟수", "No rooms match.": "맞는 강의실이 없습니다.", "No matching course with timetable data.": "시간표 정보가 있는 과목이 없습니다.",
    "Expected to run, no time/room data": "개설 예정, 시간·강의실 정보 없음", "Time &amp; room stability by course": "과목별 시간·강의실 안정성", "Time & room stability by course": "과목별 시간·강의실 안정성",
    "From all loaded tables: how many terms the course ran, and in how many of them it used its most common room and start time.": "불러온 모든 시간표 기준: 몇 학기 개설됐는지, 그중 몇 번 같은 강의실·시작 시간이었는지.",
    "code or title": "코드 또는 과목명",
    // data tab
    "Loaded Offered Courses tables": "불러온 개설 과목표", "Offered Courses": "개설 과목", "Add a table (.xls / .xlsx)": "시간표 추가 (.xls / .xlsx)",
    "Load table": "시간표 불러오기", "Choose a file first.": "먼저 파일을 고르세요.", "Enter a valid year.": "올바른 연도를 입력하세요.", "Reading…": "읽는 중…",
    "Year": "연도", "Season": "학기", "File": "파일", "Rows": "행 수", "Source": "출처", "Open to undergrads": "학부생 수강 가능", "Export": "내보내기",
    "tables loaded": "시간표", "courses in catalog": "카탈로그 과목", "tracks": "트랙", "curriculum-only": "교육과정 전용", "uploaded in browser": "브라우저에서 업로드", "remove": "삭제",
    "The latest table is the source of truth for codes, titles, credits and prerequisites. Older tables are only used to predict whether, when and where a course runs": "최신 시간표가 코드, 과목명, 학점, 선수과목의 기준입니다. 이전 시간표는 과목의 개설 여부와 시간·장소 예측에만 씁니다",
    "from the portal. The file is parsed in your browser and kept in this browser only; replacing an already loaded term overrides it.": "포털에서 받으세요. 파일은 브라우저에서 읽고 이 브라우저에만 보관하며, 이미 있는 학기를 올리면 덮어씁니다.",
    // misc / seasons
    "Spring": "봄학기", "Summer": "여름 계절학기", "Fall": "가을학기", "Winter": "겨울 계절학기", "spring": "봄", "fall": "가을", "summer": "여름", "winter": "겨울",
    "Korean · spring intake": "한국인 · 봄학기 입학", "International · fall intake": "외국인 · 가을학기 입학", "Korean": "한국인", "Intl": "외국인",
    "Academic Writing or Scientific Writing": "학술적 글쓰기 또는 과학적 글쓰기", "Linear Algebra (required for CSE)": "선형대수 (CSE 필수)",
    "General Physics Lab I or II": "일반물리실험 I 또는 II", "General Biology I or Introduction to Biology": "일반생물학 I 또는 생물학개론",
    "Track elective (CSE)": "트랙 선택 (CSE)", "HSS — required for 2025+ entrants": "인문사회 — 2025학번부터 필수", "HSS — writing (mandatory)": "인문사회 — 글쓰기 (필수)",
    "Global Communication — English (mandatory)": "글로벌 커뮤니케이션 — 영어 (필수)", "Basic Engineering — CS": "기초공학 — 컴퓨터", "Basic Engineering — CS (mandatory)": "기초공학 — 컴퓨터 (필수)",
    "Basic Engineering — elective": "기초공학 — 선택", "Basic Engineering — elective (choose 1)": "기초공학 — 선택 (1과목)",
    "Basic Science — Chemistry (mandatory)": "기초과학 — 화학 (필수)", "Basic Science — Life Science": "기초과학 — 생명과학", "Basic Science — Life Science lab": "기초과학 — 생명과학실험",
    "Basic Science — Math (mandatory)": "기초과학 — 수학 (필수)", "Basic Science — Physics (mandatory)": "기초과학 — 물리 (필수)", "Basic Science — Physics lab": "기초과학 — 물리실험",
    "CSE major required": "CSE 전공필수", "Unlocks 1 required course": "필수 과목 1개의 선수과목", "Guide": "가이드",
    "One of: Engineering Math II / Linear Algebra / Prob & Stats with R": "택1: 공업수학 II / 선형대수 / R을 이용한 확률통계",
    "Engineering elective: Creative Mech. Design / Intro Chem. Eng. / Circuit Theory (Lecture+Lab)": "공학 선택: 창의기계설계 / 화학공학개론 / 회로이론 (강의+실험)",
    "basis": "근거", "Counts toward": "인정 영역", "Instructor": "교수", "Basic Engineering": "기초공학", "Basic Science": "기초과학",
    "See the courses →": "과목 보기 →", "Global Communication": "글로벌 커뮤니케이션",
    // catalog areas / fields shown as group headers
    "Mathematics": "수학", "Biology": "생물학", "Physics": "물리학", "Chemistry": "화학", "Startup": "창업", "Writing·Reading": "글쓰기·읽기",
    "Music/Physical Education": "음악/체육", "Computer Engineering": "컴퓨터공학", "Engineering Selection": "공학 선택", "Convergence Biology": "융합생물학",
    "Non-Track/Convergence": "비트랙/융복합", "Life Science": "생명과학", "Brain Science": "뇌과학", "Electronic Engineering": "전자공학",
    "Mechanical Engineering": "기계공학", "Materials Science": "신소재공학", "Social Science": "사회과학", "Foreign Language": "외국어", "Liberal Arts": "교양",
    // roadmap / rooms / assistant extras
    "regular semesters only": "정규 학기만", "with summer and winter sessions": "계절학기 포함", "E7 · Consilience Hall": "E7 · 융복합대학",
    "E7 floors follow the official Consilience Hall guide; other buildings are schematic. Walking at 75 m/min.": "E7 층은 공식 융복합대학 안내도를 따르고, 다른 건물은 개략도입니다. 걷는 속도 75 m/분 기준.",
    "Solid = confirmed (table for this term is loaded); dashed = predicted from the last same-season table. Red outline = two courses predicted in the same room at the same time.": "실선 = 확정 (이번 학기 시간표가 있음), 점선 = 지난 같은 학기 시간표로 예측. 빨간 테두리 = 같은 시간 같은 강의실에 두 과목이 예측됨.",
    "AI can make mistakes. Check the course page before registering.": "AI는 실수할 수 있습니다. 수강신청 전에 과목 페이지를 확인하세요.",
    "Do I have time conflicts?": "시간 충돌이 있어?", "How many credits do I still need?": "몇 학점이 더 필요해?", "What should I take next semester?": "다음 학기에 뭘 들어야 해?",
    "When can I graduate?": "언제 졸업할 수 있어?", "Which courses can I take in summer?": "여름에 들을 수 있는 과목은?", "Shift+Enter": "Shift+Enter", "Your": "나의",
    "As": "이수 형태", "To": "도착", "Go": "찾기", "Main gate": "정문", "Rear gate": "후문", "Target term": "계획 학기",
  };

  /* ------------------------------------------------------------------ patterns for text with numbers / terms */
  const SEASON = { Spring: "봄학기", Summer: "여름 계절학기", Fall: "가을학기", Winter: "겨울 계절학기" };
  const termKo = (y, s) => `${y} ${SEASON[s] || s}`;
  const P = window.Planner;
  const trackKo = (name) => { try { const p = window.Planner; if (p && p.trackName) { const k = p.trackName(name); if (k && k !== name) return k; } } catch (e) { /* engine without it */ } return null; };
  const PATTERNS = [
    [/^(\d{4}) (Spring|Summer|Fall|Winter)( session)?( \(timetable\))?$/, (m, y, s, ses, tt) => termKo(y, s) + (tt ? " (시간표)" : "")],
    [/^(\d+) courses? passed$/, "$1과목 이수"], [/^(\d+) courses? recognised$/, "$1과목 인식"], [/^(\d+) courses?$/, "$1과목"],
    [/^(\d+) ?\/ ?(\d+) cr$/, "$1 / $2학점"], [/^(\d+) ?\/ ?(\d+) met$/, "$1 / $2 충족"], [/^(\d+)% done$/, "$1% 완료"],
    [/^(\d+) credits to go$/, "졸업까지 $1학점"], [/^(\d+) credits? left$/, "$1학점 남음"], [/^(\d+(?:\.\d+)?) cr$/, "$1학점"], [/^(\d+) credits?$/, "$1학점"],
    [/^(\d+) semesters? done$/, "$1학기 이수"], [/^(\d+)\/(\d+) terms$/, "$1/$2학기"], [/^\((\d+) semesters\)\.?$/, "($1학기)"],
    [/^(\d+) timetables$/, "시간표 $1개"], [/^latest (.+)$/, (m, x) => "최신 " + tr(x)], [/^Class of (\d{4})( \(fall\))?$/, (m, y, f) => `${y}학번${f ? " (가을)" : ""}`],
    [/^sem (\d+) next$/, "다음 $1학기"], [/^(\d+)\/130 cr$/, "$1/130학점"], [/^(.+) plan$/, (m, x) => tr(x) + " 계획"],
    [/^Planning (.+?)( →)?$/, (m, x, a) => tr(x) + " 계획 중" + (a || "")], [/^Guide: year (\d), sem (\d)$/, "가이드: $1학년 $2학기"], [/^Year (\d)$/, "$1학년"],
    [/^through (.+)$/, (m, x) => tr(x) + "까지"], [/^needs (.+)$/, "$1 필요"], [/^➕ Add to (.+)$/, (m, x) => "➕ " + tr(x) + "에 추가"],
    [/^Add to (.+)$/, (m, x) => tr(x) + "에 추가"], [/^Go to (.+)$/, (m, x) => tr(x) + "(으)로 이동"], [/^Show (.+) on the campus map$/, "캠퍼스 지도에서 $1 보기"],
    [/^(\d+) rooms$/, "강의실 $1곳"], [/^(\d+) slots$/, "수업 $1개"], [/^Loaded (\d+) rows for (.+)\. Reloading…$/, (m, n, t) => `${tr(t)} ${n}행을 불러왔습니다. 새로고침 중…`],
    [/^Unlocks (\d+) required courses?$/, "필수 과목 $1개의 선수과목"], [/^Counts toward: (.+)$/, (m, x) => "인정 영역: " + tr(x)], [/^→ (.+)$/, (m, x) => "→ " + tr(x)],
    [/^Track: (.+)$/, (m, x) => "트랙: " + tr(x)], [/^(.+): (\d+(?:\.\d+)?) cr$/, (m, x, n) => `${tr(x)}: ${n}학점`],
    [/^(Basic science|Basic eng\.|Basic eng\. elective|Convergence|English|HSS|Internship|Track|UGRP) (\d+)$/, (m, x, n) => `${tr(x)} ${n}`],
    [/^(confirmed|likely|possible|unlikely|not offered) (\d+%)$/, (m, s, p) => `${statusKo(s)} ${p}`], [/^(confirmed|likely|possible|unlikely)$/, (m, s) => statusKo(s)],
    [/^About (\d+) more semesters? at (\d+) credits\. (\d+) required courses? still open\.$/, "$2학점씩 약 $1학기 더 남았습니다. 필수 과목 $3개가 남아 있습니다."],
    [/^About (\d+) more semesters? at (\d+) credits\.$/, "$2학점씩 약 $1학기 더 남았습니다."],
    [/^(\d+) required courses? still open\.?$/, "필수 과목 $1개가 남아 있습니다."], [/^Your limit is (\d+) credits$/, "최대 $1학점까지입니다"],
    [/^Try (\d+) cr \/ semester$/, "학기당 $1학점으로"], [/^Change load from (\d+) to (\d+) credits$/, "학점을 $1에서 $2로 변경"], [/^Add all (\d+)$/, "$1개 모두 추가"],
    [/^§(\d+) (.+)$/, (m, n, rest) => "§" + n + " " + days(rest)], [/^(Mon|Tue|Wed|Thu|Fri|Sat|Sun)( \d.*)$/, (m, d, rest) => days(d + rest)],
    [/^(.+) \(([A-Z]{2,5})\)$/, (m, name, s) => { const k = trackKo(name) || KO[name]; return k ? `${k} (${s})` : null; }],
    [/^(\d+) floors?$/, "$1개 층"], [/^(Spring|Fall) (\d{4})$/, (m, s, y) => termKo(y, s)],
    [/^(\d+) courses? entered right now\.$/, "지금 $1과목 입력됨."],
    [/^Ticks the (\d+) required courses? the Track Guide puts in your first (\d+) semesters?\.$/, "트랙 가이드가 처음 $2학기에 배치한 필수 과목 $1개를 체크합니다."],
    [/^(\d+) \/ 130 cr now$/, "현재 $1 / 130학점"], [/^Graduates after (.+)$/, (m, x) => tr(x) + " 이후 졸업"], [/^manual (\d+%)$/, "수동 $1"],
    [/^(\d+) terms, (\d+) cr total\.?$/, "$1학기, 총 $2학점."], [/^up to (\d+) cr\/term$/, "학기당 최대 $1학점"],
    [/^(\d+) rooms with classes in (.+)$/, (m, n, x) => `${tr(x)}에 수업 있는 강의실 ${n}곳`], [/^Room forecast: (.+)$/, (m, x) => "강의실 예측: " + tr(x)],
    [/^Showing (\d+) of (\d+); type to narrow down\.$/, "$2개 중 $1개 표시. 입력해서 좁혀 보세요."], [/^\+ (\d+) other passed courses?$/, "+ 이수한 과목 $1개 더"],
    [/^Add ([A-Z]{2,5}) as a (minor|2nd major)$/, (m, x, k) => `${x}를 ${k === "minor" ? "부전공" : "복수전공"}으로 추가`], [/^Set my load to (\d+) credits$/, "학기당 $1학점으로 설정"],
    [/^Knows your profile: (.+)$/, (m, x) => "내 프로필 반영: " + tr(x)], [/^planning (.+)$/, (m, x) => tr(x) + " 계획"], [/^Can I take ([A-Z]{2,5}\d{3}[a-z]?)\?$/, "$1 들을 수 있어?"],
    [/^Ask about your requirements, a course, or a goal\. I check prerequisites, what runs in (.+) and your track rules, and give you buttons to update your plan\.$/,
      (m, x) => `요건, 과목, 목표에 대해 물어보세요. 선수과목, ${tr(x)} 개설 과목, 트랙 요건을 확인하고 계획을 바로 바꾸는 버튼을 드립니다.`],
    [/^(.+) major$/, (m, x) => (/^[A-Z]{2,5}$/.test(x) ? x + " 전공" : null)], [/^(.+) minor$/, (m, x) => (/^[A-Z]{2,5}$/.test(x) ? x + " 부전공" : null)],
  ];
  const DAY = { Mon: "월", Tue: "화", Wed: "수", Thu: "목", Fri: "금", Sat: "토", Sun: "일" };
  const days = (s) => s.replace(/\b(Mon|Tue|Wed|Thu|Fri|Sat|Sun)\b/g, (d) => DAY[d]);
  const statusKo = (s) => { try { const p = window.Planner; if (p && p.statusLabel) { const k = p.statusLabel(s); if (k && k !== s) return k; } } catch (e) { /* older engine */ } return KO[s] || s; };

  const cache = new Map();
  function tr(s, depth) {
    if (lang !== "ko" || !s) return s;
    if (cache.has(s)) return cache.get(s);
    let out = trCore(s, depth || 0);
    if (out == null) out = s;
    if (cache.size < 20000) cache.set(s, out);
    return out;
  }
  function trCore(s, depth) {
    if (depth > 4) return null;
    if (Object.prototype.hasOwnProperty.call(KO, s)) return KO[s];
    if (!/[A-Za-z]{2}/.test(s)) return null;                                       // nothing English in it
    const tk = trackKo(s); if (tk) return tk;
    for (const [re, rep] of PATTERNS) {
      const m = re.exec(s); if (!m) continue;
      const r = typeof rep === "function" ? rep(...m) : s.replace(re, rep);
      if (r != null) return r;
    }
    // "a · b · c": translate each part
    if (s.includes(" · ")) { const parts = s.split(" · "); const t = parts.map((p) => tr(p, depth + 1)); if (t.some((x, i) => x !== parts[i])) return t.join(" · "); }
    // "2023 Fall, 2024 Spring, …": comma lists where every item translates
    if (s.includes(", ")) { const parts = s.split(", "); const t = parts.map((p) => tr(p, depth + 1)); if (t.every((x, i) => x !== parts[i] || !/[A-Za-z]/.test(parts[i]))) return t.join(", "); }
    // trailing " ·" (label followed by a value in another element)
    const dot = /^(.*[A-Za-z].*?) ·$/.exec(s); if (dot) { const r = tr(dot[1], depth + 1); if (r !== dot[1]) return r + " ·"; }
    // leading "· ": "· 7 terms, 132 cr total."
    const lead = /^· (.+)$/.exec(s); if (lead) { const r = tr(lead[1], depth + 1); if (r !== lead[1]) return "· " + r; }
    // leading emoji / symbol: "🔐 Import from portal"
    const em = /^([^A-Za-z0-9\s(“"'§]+\s*)(.*[A-Za-z].*)$/u.exec(s);
    if (em) { const r = tr(em[2], depth + 1); if (r !== em[2]) return em[1] + r; }
    // trailing " →", "…", ":" or "."
    const tail = /^(.*[A-Za-z].*?)(\s*(?:→|…|:|\.|\?))$/.exec(s);
    if (tail && Object.prototype.hasOwnProperty.call(KO, tail[1])) return KO[tail[1]] + tail[2];
    return null;
  }

  function t(key, vars) {
    let s = lang === "ko" ? tr(key) : key;
    if (vars) s = s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
    return s;
  }

  function set(l) {
    if (l !== "ko" && l !== "en") return;
    try { localStorage.setItem(KEY, l); } catch (e) { /* storage blocked: still switch for this load */ }
    const u = new URL(location.href); u.searchParams.delete("lang");
    if (u.href !== location.href) location.replace(u.href); else location.reload();
  }

  window.I18N = { get lang() { return lang; }, t, tr: (s) => tr(s), set, KO };

  /* ------------------------------------------------------------------ catalog: Korean titles + engine language */
  const origFetch = window.fetch.bind(window);
  window.fetch = async function (input, init) {
    const url = typeof input === "string" ? input : (input && input.url) || "";
    const res = await origFetch(input, init);
    if (!/data\/data\.json(\?|$)/.test(url)) return res;
    try { if (window.Planner && window.Planner.setLang) window.Planner.setLang(lang); } catch (e) { /* engine without i18n */ }
    if (lang !== "ko" || !res.ok) return res;
    try {
      const d = await res.clone().json();
      const swap = (r) => { if (r && r.titleKo && !r.titleEn) { r.titleEn = r.title; r.title = r.titleKo; } };
      (d.semesters || []).forEach((s) => (s.rows || []).forEach(swap));
      (d.curriculumOnly || []).forEach(swap);
      return new Response(JSON.stringify(d), { status: res.status, statusText: res.statusText, headers: { "Content-Type": "application/json; charset=utf-8" } });
    } catch (e) { return res; }
  };
  document.addEventListener("DOMContentLoaded", () => { try { if (window.Planner && window.Planner.setLang) window.Planner.setLang(lang); } catch (e) { /* ignore */ } });

  /* ------------------------------------------------------------------ DOM translator */
  const ATTRS = ["placeholder", "title", "aria-label", "data-title", "data-sub"];
  const SKIP = /^(SCRIPT|STYLE|TEXTAREA|CODE|PRE|NOSCRIPT)$/;
  function skipped(el) {
    for (let e = el; e && e !== document.body; e = e.parentElement) {
      if (SKIP.test(e.tagName) || e.isContentEditable || (e.hasAttribute && e.hasAttribute("data-no-i18n"))) return true;
      if (e.classList && e.classList.contains("me") && e.classList.contains("as-msg")) return true; // the student's own chat messages
    }
    return false;
  }
  function doText(n) {
    const v = n.nodeValue; if (!v || !/[A-Za-z]{2}/.test(v)) return;
    const core = v.trim(); if (!core) return;
    const k = tr(core.replace(/\s+/g, " "));
    if (k !== core && k !== core.replace(/\s+/g, " ")) { const lead = v.match(/^\s*/)[0], trail = v.match(/\s*$/)[0]; n.nodeValue = lead + k + trail; }
  }
  function doEl(el) {
    for (const a of ATTRS) {
      const v = el.getAttribute && el.getAttribute(a);
      if (v && /[A-Za-z]{2}/.test(v)) {
        // multi-line titles ("CSE201 Data Structure\nMon 11:00…"): translate line by line
        const k = v.includes("\n") ? v.split("\n").map((x) => tr(x.trim()) || x).join("\n") : tr(v.trim());
        if (k !== v.trim()) el.setAttribute(a, k);
      }
    }
  }
  function walk(root) {
    if (root.nodeType === 3) { if (root.parentElement && !skipped(root.parentElement)) doText(root); return; }
    if (root.nodeType !== 1 || skipped(root)) return;
    doEl(root);
    const w = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode: (n) => (n.nodeType === 1 && (SKIP.test(n.tagName) || n.hasAttribute("data-no-i18n") || (n.classList.contains("as-msg") && n.classList.contains("me"))) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
    });
    let n; while ((n = w.nextNode())) { if (n.nodeType === 3) doText(n); else doEl(n); }
  }
  let pending = new Set(), scheduled = false;
  function flush() {
    scheduled = false;
    const list = [...pending]; pending = new Set();
    obs.disconnect();
    for (const n of list) if (n.isConnected) walk(n);
    obs.observe(document.body, OBS);
  }
  const OBS = { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS };
  const obs = new MutationObserver((muts) => {
    for (const m of muts) {
      if (m.type === "childList") m.addedNodes.forEach((n) => pending.add(n));
      else pending.add(m.target);
    }
    if (!scheduled) { scheduled = true; queueMicrotask(flush); }
  });

  /* ------------------------------------------------------------------ language switch (topbar + settings) */
  function switchHtml(cls) {
    return `<div class="lang-switch ${cls || ""}" role="group" aria-label="Language / 언어" data-no-i18n>` +
      `<button type="button" data-lang-set="en" class="${lang === "en" ? "on" : ""}" aria-pressed="${lang === "en"}">EN</button>` +
      `<button type="button" data-lang-set="ko" class="${lang === "ko" ? "on" : ""}" aria-pressed="${lang === "ko"}" lang="ko">한국어</button></div>`;
  }
  function addSwitches() {
    if (!document.getElementById("langTop")) {
      const host = document.getElementById("navTools") || document.querySelector(".top-inner") || document.querySelector(".side-foot") || document.querySelector("aside");
      if (host) { const d = document.createElement("div"); d.id = "langTop"; d.innerHTML = switchHtml("top"); host.appendChild(d); }
    }
    if (!document.getElementById("langSet")) {
      const theme = document.getElementById("themeCards");
      const panel = document.querySelector('[data-panel="settings"]');
      if (theme || panel) {
        const box = document.createElement("div");
        box.id = "langSet"; box.className = "lang-set";
        box.innerHTML = `<div class="wiz-label">${lang === "ko" ? "언어" : "Language"} <span class="muted">· Language / 언어</span></div>` + switchHtml("big");
        if (theme) theme.insertAdjacentElement("afterend", box); else panel.appendChild(box);
      }
    }
  }
  document.addEventListener("click", (e) => {
    const b = e.target.closest && e.target.closest("[data-lang-set]");
    if (b && b.dataset.langSet !== lang) set(b.dataset.langSet);
  });
  const CSS = `.lang-switch{display:inline-flex;gap:2px;padding:2px;border:1px solid var(--line,#e2e5eb);border-radius:999px;background:var(--card-2,#f8f9fc)}
  .lang-switch button{font:inherit;font-size:13px;font-weight:600;border:0;background:transparent;color:var(--muted,#64748b);padding:4px 10px;border-radius:999px;cursor:pointer}
  .lang-switch button.on{background:var(--accent,#2f6fde);color:#fff}
  .lang-switch.big button{font-size:15px;padding:8px 18px}
  #langTop{display:flex;justify-content:center;margin:8px 0}
  .lang-set{margin-top:18px;display:flex;flex-direction:column;gap:8px;align-items:flex-start}`;

  function start() {
    const st = document.createElement("style"); st.id = "i18n-css"; st.textContent = CSS; document.head.appendChild(st);
    addSwitches();
    if (lang === "ko") { walk(document.body); obs.observe(document.body, OBS); }
    // the shell (nav, settings panel) may be rebuilt by other modules: re-add the switches when they go missing
    document.addEventListener("planner:render", () => setTimeout(addSwitches, 0));
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start); else start();
})();
