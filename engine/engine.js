/* DGIST course planner engine — pure logic, no DOM.
   Works in the browser (window.Planner) and in Node (module.exports). */
(function (root) {
  "use strict";

  const SEASON_ORDER = { spring: 1, summer: 2, fall: 3, winter: 4 };
  const SEASON_LABEL = { spring: "Spring", summer: "Summer", fall: "Fall", winter: "Winter" };
  const RESTRICTED_DEPT = "Department of Semiconductor Engineering";
  const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

  const semKey = (year, season) => year * 10 + SEASON_ORDER[season];
  const semId = (year, season) => `${year}-${season}`;
  const semLabel = (year, season) => `${year} ${SEASON_LABEL[season]}`;
  const baseCode = (c) => c.replace(/[a-z]+$/, "");
  const toMin = (t) => { const [h, m] = t.split(":").map(Number); return h * 60 + m; };

  /* ---------------- Excel row parsing (mirrors build_data.py) ---------------- */
  const DAY_RE = /(Mon|Tue|Wed|Thu|Fri|Sat|Sun)(\d\d:\d\d)-(\d\d:\d\d)\(([^)]*)\)/g;
  const CODE_RE = /\(([A-Z]{2,5}\d{3}[a-z]?)\)/g;

  function parseSlots(s) {
    const out = []; let m; DAY_RE.lastIndex = 0;
    while ((m = DAY_RE.exec(s || ""))) out.push({ day: m[1], start: m[2], end: m[3], room: m[4].trim().replace(/\s*-\s*/g, "-") });
    return out;
  }
  function parsePrereq(s) {
    if (!s || !s.trim()) return [];
    return s.split(/,\s*(?=\([A-Z]{2,5}\d{3})/).map((g) => [...g.matchAll(CODE_RE)].map((m) => m[1])).filter((g) => g.length);
  }
  function parseTracks(s) {
    return (s || "").split("/").map((t) => t.trim()).filter(Boolean).map((t) => {
      let name = t.replace("(*)", "").trim();
      if (name === "Computer science and Engineering") name = "Computer Science and Engineering";
      return { name, primary: t.endsWith("(*)") };
    });
  }
  /* rows: array of arrays (sheet_to_json header:1). Returns parsed section rows. */
  function parseSheetRows(rows) {
    const hi = rows.findIndex((r) => r && r.some((c) => String(c).trim() === "Course Number"));
    if (hi < 0) throw new Error("Could not find a 'Course Number' header row — is this an OfferedCourses export?");
    const hdr = rows[hi].map((h) => String(h).trim());
    const col = (r, name) => { const i = hdr.indexOf(name); return i < 0 ? "" : String(r[i] == null ? "" : r[i]).trim(); };
    const out = [];
    for (const r of rows.slice(hi + 1)) {
      const code = col(r, "Course Number");
      if (!code) continue;
      out.push({
        code, sec: col(r, "Section"),
        title: col(r, "Course Title").replace(/\s*-\s*EMI \(English-Medium Instruction\) course/, "").trim(),
        instructor: col(r, "Instructor"), dept: col(r, "Department"), classification: col(r, "Classification"),
        category: col(r, "Course Category"), field: col(r, "Course Fields"), area: col(r, "Course Areas"),
        tracks: parseTracks(col(r, "Track")), credits: parseFloat(col(r, "Credit")) || 0,
        type: col(r, "Theory/Lab"), english: col(r, "Delivered in English") === "Y",
        slots: parseSlots(col(r, "Day/Time/Class Room")), prereqRaw: col(r, "Prerequisite Course"),
        prereq: parsePrereq(col(r, "Prerequisite Course")), remarks: col(r, "Remarks"),
      });
    }
    return out;
  }

  /* ---------------- Language (display strings only; ids like need.why / pred.status stay English) ---------------- */
  let LANG = "en";
  const TRACK_KO = { "Computer Science and Engineering": "컴퓨터공학", "Electronics Engineering": "전자공학", "Physics": "물리학", "Chemistry": "화학",
    "Life Science": "생명과학", "Brain Science": "뇌과학", "Mechanical Engineering": "기계공학", "Materials Science and Engineering": "신소재공학",
    "Chemical Engineering": "화학공학" };
  const SHORT_KO = { CSE: "컴퓨터공학", EE: "전자공학", PHY: "물리학", CHEM: "화학", LS: "생명과학", BR: "뇌과학", MECH: "기계공학", MSE: "신소재공학", CE: "화학공학" };
  const SEASON_KO = { spring: "봄학기", summer: "여름학기", fall: "가을학기", winter: "겨울학기", Spring: "봄학기", Summer: "여름학기", Fall: "가을학기", Winter: "겨울학기" };
  const KO = {
    "Basic Science — Math (mandatory)": "기초과학 — 수학 (필수)", "Basic Science — Math (choose 1)": "기초과학 — 수학 (택1)",
    "Basic Science — Physics (mandatory)": "기초과학 — 물리 (필수)", "Basic Science — Physics lab": "기초과학 — 물리 실험",
    "Basic Science — Chemistry (mandatory)": "기초과학 — 화학 (필수)", "Basic Science — Life Science": "기초과학 — 생명과학",
    "Basic Science — Life Science lab": "기초과학 — 생명과학 실험", "Basic Engineering — CS (mandatory)": "기초공학 — 컴퓨터 (필수)",
    "Basic Engineering — elective (choose 1)": "기초공학 — 선택 (택1)", "HSS — writing (mandatory)": "인문사회 — 글쓰기 (필수)",
    "HSS — required for 2025+ entrants": "인문사회 — 2025학번 이후 필수", "Global Communication — English (mandatory)": "글로벌 커뮤니케이션 — 영어 (필수)",
    "One of: Engineering Math II / Linear Algebra / Prob & Stats with R": "택1: 공학수학II / 선형대수 / R을 이용한 확률과 통계",
    "General Physics Lab I or II": "일반물리실험 I 또는 II", "General Biology I or Introduction to Biology": "일반생물학 I 또는 생물학개론",
    "Engineering elective: Creative Mech. Design / Intro Chem. Eng. / Circuit Theory (Lecture+Lab)": "공학 선택: 창의기계설계 / 화학공학개론 / 회로이론 (이론+실습)",
    "Scientific Writing": "과학 글쓰기", "Academic Writing or Scientific Writing": "학술 글쓰기 또는 과학 글쓰기",
    "Basic Science (Math + Phys/Chem/Bio)": "기초과학 (수학 + 물리/화학/생명)", "Basic Engineering — CS": "기초공학 — 컴퓨터",
    "Basic Engineering — elective": "기초공학 — 선택", "Humanities & Social Sciences": "인문사회", "English": "영어",
    "Basic total": "기초 합계", "Non-Track / Convergence": "비트랙 / 융합", "Research — UGRP": "연구 — UGRP",
    "Field training — Internship": "현장실습 — 인턴십", "Advanced total": "심화 합계", "Graduation total": "졸업 학점 합계",
    "Advanced credits (other track)": "심화 학점 (다른 트랙)", "Advanced credits": "심화 학점", "HSS elective credits": "인문사회 선택 학점",
    "Non-Track/Convergence credits": "비트랙/융합 학점", "Advanced credits (convergence)": "심화 학점 (융합)", "Basic Science credits": "기초과학 학점",
    "UGRP research (6 cr required)": "UGRP 연구 (6학점 필수)", "Scientific Writing fits with UGRP II": "UGRP II와 함께 듣기 좋은 과학 글쓰기",
    "Internship (1 cr required) — fits a summer/winter session": "인턴십 (1학점 필수) — 계절학기에 적합", "Internship (1 cr required)": "인턴십 (1학점 필수)",
    "Forced by user": "사용자가 직접 추가", "only seen in other seasons": "다른 학기에만 개설됨", "not in loaded tables": "개설 기록 없음",
    "never offered in loaded terms; curriculum places it here": "개설 기록 없음; 교육과정상 이 학기", "no data for this season; curriculum guide": "이 학기 데이터 없음; 교육과정 가이드 기준",
    "General Physics II (required for EE)": "일반물리 II (전자공학 필수)", "Circuit Theory & Measurement Lecture (required for EE)": "회로이론과 계측법 이론 (전자공학 필수)",
    "Circuit Theory & Measurement Lab (required for EE)": "회로이론과 계측법 실습 (전자공학 필수)", "Linear Algebra (required for CSE)": "선형대수 (컴퓨터공학 필수)",
    "General Physics II (required for Physics)": "일반물리 II (물리학 필수)", "General Chemistry II (required for Chemistry)": "일반화학 II (화학 필수)",
    "General Biology I (required for Life Science)": "일반생물학 I (생명과학 필수)", "General Biology II (required for Life Science)": "일반생물학 II (생명과학 필수)",
    "Creative Mechanical Design (required for MECH)": "창의기계설계 (기계공학 필수)", "General Chemistry II (required for MSE)": "일반화학 II (신소재공학 필수)",
    "Introduction to Chemical Engineering (required for CE)": "화학공학개론 (화학공학 필수)",
  };
  const KO_RE = [
    [/^(\w+) major required$/, (m, t) => `${SHORT_KO[t] || t} 전공 필수`],
    [/^(\w+) minor required$/, (m, t) => `${SHORT_KO[t] || t} 부전공 필수`],
    [/^(\w+) (major|minor) lab \(choose 1\)$/, (m, t, k) => `${SHORT_KO[t] || t} ${k === "minor" ? "부전공" : "전공"} 실험 (택1)`],
    [/^Track: (.+)$/, (m, t) => `트랙: ${TRACK_KO[t] || t}`],
    [/^Minor: (.+) \(≤6 shared cr\.\)$/, (m, t) => `부전공: ${TRACK_KO[t] || t} (공유 6학점 이하)`],
    [/^2nd major: (.+) \(≤6 shared cr\.\)$/, (m, t) => `복수전공: ${TRACK_KO[t] || t} (공유 6학점 이하)`],
    [/^Track elective \((.+)\)$/, (m, t) => `트랙 선택 (${t.split(", ").map((x) => SHORT_KO[x] || x).join(", ")})`],
    [/^Advanced credits — track elective \((.+)\)$/, (m, t) => `심화 학점 — 트랙 선택 (${t.split(", ").map((x) => SHORT_KO[x] || x).join(", ")})`],
    [/^Unlocks (\d+) required courses?$/, (m, n) => `필수 과목 ${n}개의 선수과목`],
    [/^not offered since (\d+)$/, (m, y) => `${y}년 이후 미개설`],
    [/^(\d+)\/(\d+) (Spring|Summer|Fall|Winter) terms$/, (m, a, b, sn) => `최근 ${SEASON_KO[sn]} ${b}번 중 ${a}번 개설`],
    [/^(\d+) of: (.+)$/, (m, n, rest) => `${n}과목 이수: ${rest}`],
  ];
  const GROUP_KO = { Math: "수학", Physics: "물리", Chemistry: "화학", "Life Science": "생명과학", "Basic Engineering": "기초공학",
    Humanities: "인문사회", English: "영어", Totals: "합계", Advanced: "심화", Track: "트랙" };
  function trGroup(g) {
    if (LANG !== "ko" || !g) return g;
    if (GROUP_KO[g]) return GROUP_KO[g];
    const m = /^Track: (\w+)( \(minor\))?$/.exec(g);
    return m ? `트랙: ${SHORT_KO[m[1]] || m[1]}${m[2] ? " (부전공)" : ""}` : g;
  }
  function tr(str) {
    if (LANG !== "ko" || !str || typeof str !== "string") return str;
    if (KO[str]) return KO[str];
    for (const [re, f] of KO_RE) if (re.test(str)) return str.replace(re, f);
    return str;
  }
  function setLang(lang) { LANG = lang === "ko" ? "ko" : "en"; return LANG; }
  const getLang = () => LANG;
  const courseTitle = (c) => (c ? (LANG === "ko" && c.titleKo) || c.title || c.code : "");
  const trackName = (name) => (LANG === "ko" && TRACK_KO[name]) || name;
  const STATUS_KO = { confirmed: "개설 확정", likely: "개설 유력", possible: "개설 가능", unlikely: "개설 어려움", manual: "수동", "not offered": "미개설", unknown: "알 수 없음" };
  const statusLabel = (st) => (LANG === "ko" && STATUS_KO[st]) || st;

  /* ---------------- Catalog ---------------- */
  function normalizeSemester(s) {
    if (s.year && s.season) return { ...s, id: semId(s.year, s.season), key: semKey(s.year, s.season), label: semLabel(s.year, s.season) };
    const year = parseInt(s.label, 10);
    return { ...s, year, id: semId(year, s.season), key: semKey(year, s.season), label: semLabel(year, s.season) };
  }

  function buildCatalog(data, semestersIn) {
    const semesters = semestersIn.map(normalizeSemester).sort((a, b) => a.key - b.key);
    // equivalence classes: explicit list + same base code (BS201a ≈ BS201b)
    const parent = {};
    const find = (x) => (parent[x] === undefined || parent[x] === x ? (parent[x] = x) : (parent[x] = find(parent[x])));
    const union = (a, b) => { parent[find(a)] = find(b); };
    const allCodes = new Set();
    semesters.forEach((s) => s.rows.forEach((r) => allCodes.add(r.code)));
    data.curriculumOnly.forEach((c) => allCodes.add(c.code));
    data.equiv.forEach((g) => g.forEach((c) => { allCodes.add(c); union(g[0], c); }));
    const byBase = {};
    allCodes.forEach((c) => { const b = baseCode(c); if (byBase[b]) union(byBase[b], c); else byBase[b] = c; });
    const classOf = {};
    allCodes.forEach((c) => { const r = find(c); (classOf[r] = classOf[r] || []).push(c); });
    const equivOf = (c) => classOf[find(c)] || [c];

    const courses = {};
    for (const s of semesters) {
      for (const r of s.rows) {
        const restricted = r.dept === RESTRICTED_DEPT;
        let c = courses[r.code];
        if (!c) c = courses[r.code] = { code: r.code, offerings: {}, restrictedOnly: true };
        if (!restricted) c.restrictedOnly = false;
        // latest semester wins for course metadata (source of truth)
        if (!restricted || c.restrictedOnly) {
          Object.assign(c, { title: r.title, titleKo: r.titleKo || c.titleKo, credits: r.credits, category: r.category, field: r.field, area: r.area,
            tracks: r.tracks, type: r.type, prereq: r.prereq, prereqRaw: r.prereqRaw, lastSeen: s.id, classification: r.classification });
        }
        if (!restricted) (c.offerings[s.id] = c.offerings[s.id] || []).push(r);
      }
    }
    for (const cc of data.curriculumOnly) {
      if (equivOf(cc.code).some((e) => courses[e] && !courses[e].restrictedOnly)) continue;
      courses[cc.code] = { ...cc, offerings: {}, restrictedOnly: false, curriculumOnly: true };
    }
    for (const code of Object.keys(courses)) {
      const c = courses[code];
      if (c.restrictedOnly) { delete courses[code]; continue; }
      if ((!c.prereq || !c.prereq.length) && data.pdfPrereq[code]) c.prereq = data.pdfPrereq[code];
      c.guide = data.guideSem[code] || c.guide || null;
      c.level = parseInt((code.match(/\d/) || ["1"])[0], 10);
    }
    // research pseudo-courses (codes not published in the offered-course tables)
    courses.UGRP1 = { code: "UGRP1", title: "UGRP I", credits: 3, category: "Advanced", field: "Research", area: "UGRP", tracks: [], prereq: [], offerings: {}, guide: "3-1", level: 3, pseudo: true };
    courses.UGRP2 = { code: "UGRP2", title: "UGRP II", credits: 3, category: "Advanced", field: "Research", area: "UGRP", tracks: [], prereq: [["UGRP1"]], offerings: {}, guide: "3-2", level: 3, pseudo: true };
    // canonical code of an equivalence class = the alias offered most recently (old codes stay for history/"done")
    const lastKey = (c) => { const ids = Object.keys((courses[c] || {}).offerings || {}); return ids.length ? Math.max(...ids.map((id) => semesters.find((s) => s.id === id).key)) : (courses[c] && courses[c].curriculumOnly ? 1 : 0); };
    const canonicalOf = (code) => {
      const cls = equivOf(code).filter((c) => courses[c]);
      return cls.length ? cls.reduce((best, c) => (lastKey(c) > lastKey(best) || (lastKey(c) === lastKey(best) && c < best) ? c : best), cls[0]) : code;
    };
    return { semesters, courses, equivOf, canonicalOf };
  }

  /* ---------------- Profile helpers ---------------- */
  function bucketOf(c, profile) {
    if (!c) return "other";
    // AI Basics (BE201 ≡ CSE204): basic engineering for ≤2024 entrants, CSE track for 2025+
    if (c.code === "BE201" || c.code === "CSE204") return profile.cohort >= 2025 ? "track" : "beng";
    const a = c.area;
    if (["Mathematics", "Physics", "Chemistry", "Biology"].includes(a)) return "bsci";
    if (a === "Computer Engineering") return "beng";
    if (a === "Engineering Selection") return "beng_el";
    if (a === "Writing·Reading") return "hss";
    if (a === "English") return "eng";
    if (a === "Track" || a === "Major Advanced") return "track";
    if (a === "Non-Track/Convergence") return "conv";
    if (a === "UGRP") return "ugrp";
    if (a === "URP") return "urp";
    if (a === "Thesis") return "thesis";
    if (a === "Internship") return "intern";
    return c.category === "Basic" ? "basic_other" : "adv_other";
  }
  function tracksOf(c, profile) {
    if (profile.cohort >= 2025 && c.code === "BE201") return ["Computer Science and Engineering"];
    if (profile.cohort <= 2024 && c.code === "CSE204") return [];
    return (c.tracks || []).map((t) => t.name);
  }

  /* ---------------- Requirement evaluation ---------------- */
  function makeHas(cat, done) {
    const cache = {};
    return (code) => {
      if (code in cache) return cache[code];
      return (cache[code] = cat.equivOf(code).some((e) => done.has(e)) || done.has(code));
    };
  }

  function needsFor(data, cat, profile) {
    const C = (code) => cat.courses[code] || cat.courses[cat.equivOf(code).find((e) => cat.courses[e])] || null;
    const name = (code) => (C(code) ? courseTitle(C(code)) : code);
    const N = [];
    const all = (group, codes, why) => codes.forEach((code) => N.push({ group, kind: "any", label: name(code), any: [code], why }));
    const anyOf = (group, label, codes, why) => N.push({ group, kind: "any", label, any: codes, why });
    // Basic science
    all("Math", ["BS102a", "BS101"], "Basic Science — Math (mandatory)");
    anyOf("Math", "One of: Engineering Math II / Linear Algebra / Prob & Stats with R", ["BS201b", "BS203a", "BS202a"], "Basic Science — Math (choose 1)");
    all("Physics", ["BS103a"], "Basic Science — Physics (mandatory)");
    anyOf("Physics", "General Physics Lab I or II", ["BS104a", "BS106a"], "Basic Science — Physics lab");
    // General Chemistry II is mandatory for 2025+ entrants (confirmed by a 2025 CSE student; the Track Guide in
    // build_data.py lists it only as a Chemistry/MSE track requirement)
    all("Chemistry", profile.cohort >= 2025 ? ["BS118", "BS119", "BS113"] : ["BS118", "BS113"], "Basic Science — Chemistry (mandatory)");
    N.push({ group: "Life Science", kind: "any", label: "General Biology I or Introduction to Biology", any: ["BS116", "BS114"], why: "Basic Science — Life Science", exclusive: true });
    all("Life Science", ["BS115"], "Basic Science — Life Science lab");
    // Basic engineering
    all("Basic Engineering", profile.cohort <= 2024 ? ["BE101a", "BE202", "BE201"] : ["BE101a", "BE202"], "Basic Engineering — CS (mandatory)");
    N.push({ group: "Basic Engineering", kind: "sets", label: "Engineering elective: Creative Mech. Design / Intro Chem. Eng. / Circuit Theory (Lecture+Lab)",
      sets: [["BE203"], ["BE204"], ["BE205", "BE206"]], why: "Basic Engineering — elective (choose 1)" });
    // HSS & English
    // Academic Writing is for Korean students; international (fall-intake) students take Scientific Writing
    if (intakeOf(profile) === "fall") anyOf("Humanities", "Scientific Writing", ["HSS301a"], "HSS — writing (mandatory)");
    else anyOf("Humanities", "Academic Writing or Scientific Writing", ["HSS109a", "HSS301a"], "HSS — writing (mandatory)");
    if (profile.cohort >= 2025) all("Humanities", ["HSS118", "HSS119", "HSS120"], "HSS — required for 2025+ entrants");
    all("English", ["GC101", "GC102"], "Global Communication — English (mandatory)");
    // Track requirements
    const trackNeeds = (tname, mode) => {
      const t = data.tracks[tname]; if (!t) return;
      const g = `Track: ${t.short}${mode === "minor" ? " (minor)" : ""}`;
      const spec = mode === "minor" ? t.minor : t.major;
      (spec.all || []).forEach((code) => N.push({ group: g, kind: "any", label: name(code), any: [code], why: `${t.short} ${mode} required`, track: tname, core: true }));
      if (spec.oneOf) N.push({ group: g, kind: "any", label: spec.oneOf.map(name).join(" or "), any: spec.oneOf, why: `${t.short} ${mode} lab (choose 1)`, track: tname, core: true });
      if (spec.nOf) N.push({ group: g, kind: "nOf", n: spec.nOf, of: spec.of, label: `${spec.nOf} of: ${spec.of.map(name).join(", ")}`, why: `${t.short} minor required`, track: tname, core: true });
      (t.basic || []).forEach((b) => N.push({ group: g, kind: "any", label: tr(b.label), any: b.any, why: b.label, track: tname, trackBasic: true }));
    };
    if (profile.track) trackNeeds(profile.track, "major");
    if (profile.track2 && profile.track2Mode !== "none" && profile.track2 !== profile.track) trackNeeds(profile.track2, profile.track2Mode);
    return N;
  }

  function creditTotals(cat, profile, done, extra) {
    const t = { bsci: 0, beng: 0, beng_el: 0, hss: 0, eng: 0, track: 0, conv: 0, ugrp: 0, urp: 0, thesis: 0, intern: 0, startup: 0, basic: 0, advanced: 0, total: 0, t1: 0, t2: 0, shared: 0 };
    const seen = new Set();
    for (const code of done) {
      const c = cat.courses[code] || cat.courses[cat.equivOf(code).find((e) => cat.courses[e])];
      if (!c) continue;
      const key = cat.equivOf(c.code).slice().sort()[0];
      if (seen.has(key)) continue; seen.add(key);
      const b = bucketOf(c, profile);
      if (t[b] !== undefined) t[b] += c.credits;
      const adv = b === "track" || c.category === "Advanced";
      if (adv) t.advanced += c.credits; else t.basic += c.credits;
      if (b === "track") {
        const tr = tracksOf(c, profile);
        const in1 = tr.includes(profile.track), in2 = profile.track2 && tr.includes(profile.track2);
        if (in1) t.t1 += c.credits;
        if (in2 && in1) t.shared += c.credits; else if (in2) t.t2 += c.credits;
      }
    }
    for (const k of ["ugrp", "urp", "thesis", "intern", "startup"]) { t[k] += +extra[k] || 0; t.advanced += +extra[k] || 0; }
    t.basic += +extra.basicOther || 0; t.advanced += +extra.advOther || 0;
    // FGLP (summer study abroad): 0-8 credits counted as HSS (basic), non-track/convergence or track (advanced)
    const fg = extra.fglp || {};
    const fgc = Math.max(0, Math.min(8, +fg.credits || 0));
    if (fgc) {
      if (fg.as === "track") { t.track += fgc; t.t1 += fgc; t.advanced += fgc; }
      else if (fg.as === "conv") { t.conv += fgc; t.advanced += fgc; }
      else { t.hss += fgc; t.basic += fgc; }
    }
    t.t2 += Math.min(6, t.shared);
    t.urp = Math.min(t.urp, 4); t.thesis = Math.min(t.thesis, 2); t.startup = Math.min(t.startup, 6);
    t.total = t.basic + t.advanced;
    return t;
  }

  function creditNeeds(profile) {
    const L = [
      { id: "bsci", group: "Math", label: "Basic Science (Math + Phys/Chem/Bio)", need: 27 },
      { id: "beng", group: "Basic Engineering", label: "Basic Engineering — CS", need: profile.cohort <= 2024 ? 9 : 6 },
      { id: "beng_el", group: "Basic Engineering", label: "Basic Engineering — elective", need: 3 },
      { id: "hss", group: "Humanities", label: "Humanities & Social Sciences", need: profile.cohort <= 2024 ? 15 : 18 },
      { id: "eng", group: "English", label: "English", need: 4 },
      { id: "basic", group: "Totals", label: "Basic total", need: 58 },
    ];
    if (profile.track) L.push({ id: "t1", group: "Track", label: `Track: ${profile.track}`, need: 27 });
    if (profile.track2 && profile.track2Mode !== "none" && profile.track2 !== profile.track)
      L.push({ id: "t2", group: "Track", label: `${profile.track2Mode === "minor" ? "Minor" : "2nd major"}: ${profile.track2} (≤6 shared cr.)`, need: profile.track2Mode === "minor" ? 18 : 27 });
    L.push({ id: "conv", group: "Advanced", label: "Non-Track / Convergence", need: 6 });
    L.push({ id: "ugrp", group: "Advanced", label: "Research — UGRP", need: 6 });
    L.push({ id: "intern", group: "Advanced", label: "Field training — Internship", need: 1 });
    L.push({ id: "advanced", group: "Totals", label: "Advanced total", need: 72 });
    L.push({ id: "total", group: "Totals", label: "Graduation total", need: 130 });
    return L;
  }

  function needMet(n, has) {
    if (n.kind === "any") return n.any.some(has);
    if (n.kind === "sets") return n.sets.some((s) => s.every(has));
    if (n.kind === "nOf") return n.of.filter(has).length >= n.n;
    return false;
  }

  function evaluate(data, cat, profile, done, extra) {
    const has = makeHas(cat, done);
    const needs = needsFor(data, cat, profile).map((n) => ({ ...n, label: tr(n.label), whyText: tr(n.why), groupText: trGroup(n.group), met: needMet(n, has) }));
    const totals = creditTotals(cat, profile, done, extra);
    // A credit line is closed only when it has the credits AND its required courses are passed: surplus credits
    // (e.g. extra physics) can't stand in for a missing required course. left = max(credits short, credits of
    // unmet required courses of that line); counted = need - left. UI shows these, never raw "have".
    const crOf = (code) => { const c = cat.courses[code] || cat.courses[cat.equivOf(code).find((e) => cat.courses[e])]; return c && c.credits ? c.credits : 3; };
    const needCr = (n) => n.kind === "any" ? Math.min(...n.any.map(crOf))
      : n.kind === "sets" ? Math.min(...n.sets.map((s) => s.reduce((a, x) => a + crOf(x), 0)))
      : n.kind === "nOf" ? n.of.map(crOf).sort((a, b) => a - b).slice(0, n.n).reduce((a, b) => a + b, 0) : 0;
    const lineNeeds = (c) => {
      const plain = (groups) => needs.filter((n) => !n.track && groups.includes(n.group));
      switch (c.id) {
        case "bsci": return plain(["Math", "Physics", "Chemistry", "Life Science"]);
        case "beng": return plain(["Basic Engineering"]).filter((n) => !/elective/i.test(n.why || ""));
        case "beng_el": return plain(["Basic Engineering"]).filter((n) => /elective/i.test(n.why || ""));
        case "hss": return plain(["Humanities"]);
        case "eng": return plain(["English"]);
        case "t1": return needs.filter((n) => n.track === profile.track && !n.trackBasic);
        case "t2": return needs.filter((n) => n.track === profile.track2 && !n.trackBasic);
        default: return [];
      }
    };
    const credits = creditNeeds(profile).map((c) => {
      const have = totals[c.id];
      const mandatoryLeft = lineNeeds(c).filter((n) => !n.met).reduce((s, n) => s + needCr(n), 0);
      const left = c.group === "Totals" ? Math.max(0, c.need - have) : Math.max(0, c.need - have, mandatoryLeft);
      return { ...c, label: tr(c.label), groupText: trGroup(c.group), have, left, counted: c.need - left, mandatoryLeft, met: left === 0 };
    });
    const graduated = needs.every((n) => n.met) && credits.every((c) => c.met);
    return { needs, credits, totals, graduated };
  }

  /* ---------------- Offering prediction ---------------- */
  function seasonOfGuide(g) { return g ? (g.endsWith("-1") ? "spring" : g.endsWith("-2") ? "fall" : null) : null; }

  function predictOffering(cat, code, target) {
    const p = predictOfferingRaw(cat, code, target);
    if (LANG === "ko" && p && p.history) return { ...p, history: tr(p.history) };
    return p;
  }
  function predictOfferingRaw(cat, code, target) {
    const c = cat.courses[code];
    if (!c) return { prob: 0, status: "unknown" };
    if (c.pseudo) return { prob: target.season === "spring" || target.season === "fall" ? 1 : 0, status: "manual", sections: [] };
    const loadedTarget = cat.semesters.find((s) => s.id === target.id);
    if (loadedTarget) {
      const secs = c.offerings[target.id];
      return secs ? { prob: 1, status: "confirmed", sections: secs, basis: target.id } : { prob: 0, status: "not offered", sections: [] };
    }
    const same = cat.semesters.filter((s) => s.season === target.season && s.key < target.key);
    const offeredIds = Object.keys(c.offerings);
    if (offeredIds.length && cat.semesters.length) {
      const latestYear = cat.semesters[cat.semesters.length - 1].year;
      const lastYear = Math.max(...offeredIds.map((id) => parseInt(id, 10)));
      if (lastYear < latestYear - 1) return { prob: 0.05, status: "unlikely", sections: [], history: `not offered since ${lastYear}` };
    }
    const hits = same.filter((s) => c.offerings[s.id]);
    if (same.length) {
      if (hits.length) {
        const last = hits[hits.length - 1];
        const prob = hits.length / same.length;
        return { prob, status: prob >= 0.75 ? "likely" : "possible", sections: c.offerings[last.id], basis: last.id, history: `${hits.length}/${same.length} ${SEASON_LABEL[target.season]} terms` };
      }
      const other = Object.keys(c.offerings).length > 0;
      const gs = seasonOfGuide(c.guide);
      if (!other && gs === target.season) return { prob: 0.35, status: "possible", sections: [], history: "never offered in loaded terms; curriculum places it here" };
      return { prob: other ? 0.1 : 0.05, status: "unlikely", sections: [], history: other ? `only seen in other seasons` : "not in loaded tables" };
    }
    const gs = seasonOfGuide(c.guide);
    return gs === target.season ? { prob: 0.5, status: "possible", sections: [], history: "no data for this season; curriculum guide" } : { prob: 0.1, status: "unlikely", sections: [] };
  }

  /* group a course's sections into a timetable signature */
  function sectionSig(sec) { return sec.slots.map((s) => `${s.day} ${s.start}-${s.end} @${s.room}`).join(", "); }

  function regularity(cat, code) {
    const c = cat.courses[code]; if (!c) return null;
    const terms = Object.keys(c.offerings);
    const rooms = {}; const times = {};
    terms.forEach((t) => c.offerings[t].forEach((sec) => sec.slots.forEach((s) => {
      rooms[s.room] = (rooms[s.room] || new Set()).add(t);
      const k = `${s.day} ${s.start}`; times[k] = (times[k] || new Set()).add(t);
    })));
    const topRoom = Object.entries(rooms).sort((a, b) => b[1].size - a[1].size)[0];
    const topTime = Object.entries(times).sort((a, b) => b[1].size - a[1].size)[0];
    return { terms: terms.length, room: topRoom ? topRoom[0] : null, roomTerms: topRoom ? topRoom[1].size : 0, time: topTime ? topTime[0] : null, timeTerms: topTime ? topTime[1].size : 0 };
  }

  /* Predicted room occupancy for a term: every likely-running course's sections, grouped by room. */
  function roomForecast(cat, target, opts) {
    opts = opts || {};
    const minProb = opts.minProb == null ? 0.3 : opts.minProb;
    if (!target.label) target = normalizeSemester({ ...target, rows: [] });
    const rooms = {}; const unplaced = [];
    for (const code of Object.keys(cat.courses).sort()) {
      const c = cat.courses[code];
      if (c.pseudo) continue;
      const p = predictOffering(cat, code, target);
      if (!["confirmed", "likely", "possible"].includes(p.status) || p.prob < minProb) continue;
      const slots = (p.sections || []).flatMap((sec) => sec.slots.map((sl) => ({ sec, sl })));
      if (!slots.length) { unplaced.push({ code, title: c.title, status: p.status, prob: p.prob }); continue; }
      for (const { sec, sl } of slots) {
        const room = sl.room || "TBA";
        (rooms[room] = rooms[room] || []).push({ code, sec: sec.sec, title: c.title, instructor: sec.instructor,
          day: sl.day, start: sl.start, end: sl.end, status: p.status, prob: p.prob, basis: p.basis || null });
      }
    }
    const di = (d) => { const i = DAYS.indexOf(d); return i < 0 ? 9 : i; };
    Object.values(rooms).forEach((l) => l.sort((a, b) => di(a.day) - di(b.day) || toMin(a.start) - toMin(b.start) || a.code.localeCompare(b.code)));
    return { term: target, rooms, unplaced };
  }

  /* ---------------- Recommendation ---------------- */
  function prereqOk(c, has) { return (c.prereq || []).every((g) => g.some(has)); }
  function missingPrereqs(c, has) { return (c.prereq || []).filter((g) => !g.some(has)); }

  function slotsConflict(a, b) {
    for (const x of a) for (const y of b) if (x.day === y.day && toMin(x.start) < toMin(y.end) && toMin(y.start) < toMin(x.end)) return true;
    return false;
  }

  function nextTerms(fromYear, fromSeason, n, regularOnly) {
    const seasons = regularOnly ? ["spring", "fall"] : ["spring", "summer", "fall", "winter"];
    let i = seasons.indexOf(fromSeason), y = fromYear; const out = [];
    if (i < 0) i = 0;
    for (let k = 0; k < n; k++) { i++; if (i >= seasons.length) { i = 0; y++; } out.push({ year: y, season: seasons[i], id: semId(y, seasons[i]), key: semKey(y, seasons[i]), label: semLabel(y, seasons[i]) }); }
    return out;
  }

  /* ---------------- Intake (Korean students start in spring, international in fall) ----------------
     Semester index n is 1-based and counts regular semesters of study. guideSem "Y-S" is ordinal:
     the S-th semester of year Y of study (1-1 = first semester, whatever the intake season).
     Course offering predictions stay on the school calendar: intake does not change when a course runs. */
  const intakeOf = (profile) => (profile && profile.intake === "fall" ? "fall" : "spring");
  function semesterTerm(profile, n) {
    const fall = intakeOf(profile) === "fall";
    const k = (fall ? 1 : 0) + (n - 1); // spring-based offset
    const year = (profile.cohort || 2025) + Math.floor(k / 2);
    const season = k % 2 === 0 ? "spring" : "fall";
    return { year, season, id: semId(year, season), key: semKey(year, season), label: semLabel(year, season), index: n };
  }
  function nextTermFor(profile) { return semesterTerm(profile, (profile.semestersDone || 0) + 1); }
  /* which semester of study a calendar term is for this student: {index, grade, half, guide:"2-1"} (index < 1 = before enrollment) */
  function semesterIndexOf(profile, term) {
    const base = semesterTerm(profile, 1);
    const ord = (t) => t.year * 2 + (t.season === "fall" ? 1 : 0); // regular terms only; summer/winter count as the preceding term
    const s = term.season === "summer" ? "spring" : term.season === "winter" ? "fall" : term.season;
    const index = ord({ year: term.year, season: s }) - ord(base) + 1;
    const grade = Math.floor((index - 1) / 2) + 1, half = ((index - 1) % 2) + 1;
    return { index, grade, half, guide: index >= 1 ? `${grade}-${half}` : null };
  }
  const guideIndex = (g) => { const m = /^(\d)-(\d)$/.exec(g || ""); return m ? (+m[1] - 1) * 2 + +m[2] : null; };

  /* Plan one term. done: Set of completed codes. Returns {picks, eligible, blocked}. */
  function planTerm(data, cat, profile, done, extra, target, opts) {
    opts = opts || {};
    const seasonalTerm = target.season === "summer" || target.season === "winter";
    const cap = seasonalTerm ? (opts.maxCredits || profile.seasonalMaxCredits || 6) : (opts.maxCredits || profile.maxCredits || 18);
    const grade = opts.grade || Math.floor((profile.semestersDone || 0) / 2) + 1;
    const has = makeHas(cat, done);
    const ev = evaluate(data, cat, profile, done, extra);
    const unmet = ev.needs.filter((n) => !n.met);
    const cred = Object.fromEntries(ev.credits.map((c) => [c.id, c.need - c.have]));
    const myTracks = [profile.track, profile.track2Mode !== "none" ? profile.track2 : null].filter(Boolean);

    // which codes are required (for unlock scoring)
    const requiredCodes = new Set(); const coreCodes = new Set();
    unmet.forEach((n) => (n.any || n.of || (n.sets || []).flat()).forEach((c) => { requiredCodes.add(c); if (n.core) coreCodes.add(c); }));
    const unlockCount = (code) => {
      const eq = new Set(cat.equivOf(code));
      let n = 0, core = 0;
      requiredCodes.forEach((rc) => { const r = cat.courses[rc]; if (r && (r.prereq || []).some((g) => g.some((x) => eq.has(x) || cat.equivOf(x).some((e) => eq.has(e))))) { n++; if (coreCodes.has(rc)) core++; } });
      return { n, core };
    };

    // alternatives of an already-met exclusive need (e.g. Intro Bio after Gen Bio I) are never suggested
    const excluded = new Set();
    ev.needs.filter((n) => n.met && n.exclusive).forEach((n) => n.any.forEach((x) => cat.equivOf(x).forEach((e) => excluded.add(e))));
    const force = new Set(opts.force || []);
    const advGap = cred.advanced;
    const hitsNeed = (n, code) => {
      const m = (x) => cat.equivOf(x).includes(code);
      return (n.any && n.any.some(m)) || (n.of && n.of.some(m)) || (n.sets && n.sets.some((st) => st.some(m)));
    };

    const cands = [];
    const blocked = [];
    const unlikely = [];
    for (const code of Object.keys(cat.courses)) {
      const c = cat.courses[code];
      if (has(code) || excluded.has(code)) continue;
      if (cat.canonicalOf && cat.canonicalOf(code) !== code) continue; // old alias of a current course
      if (intakeOf(profile) === "fall" && cat.equivOf("HSS109a").includes(code)) continue; // Korean-only course
      if (c.pseudo && grade < 3) continue;
      const b = bucketOf(c, profile);
      if (["urp", "thesis"].includes(b)) continue; // planned manually
      if (b === "ugrp" && cred.ugrp <= 0) continue;
      if (b === "intern" && (cred.intern <= 0 || grade < 2 || c.credits > cred.intern)) continue;
      if (b === "intern" && profile.seasonal && !seasonalTerm) continue; // seasonal mode: internships go to summer/winter
      const pred = predictOffering(cat, code, target);
      if (pred.prob <= 0.05) continue;
      const reasons = [];
      let score = 0;
      const needsHit = unmet.filter((n) => hitsNeed(n, code));
      needsHit.forEach((n) => {
        const choose = (n.any && n.any.length > 1) || n.sets || n.kind === "nOf";
        score += n.trackBasic ? 130 : choose ? 55 : 100; reasons.push(n.why);
      });
      const tr = tracksOf(c, profile);
      if (b === "track") {
        const inMine = myTracks.filter((t) => tr.includes(t));
        const shortName = inMine.map((t) => (data.tracks[t] ? data.tracks[t].short : t)).join(", ");
        if (inMine.length) {
          const short1 = cred.t1 > 0 && tr.includes(profile.track);
          const short2 = cred.t2 > 0 && tr.includes(profile.track2);
          const prim = (c.tracks || []).filter((t) => t.primary && inMine.includes(t.name)).length * 6;
          if (short1 || short2) { score += 22 + prim; if (!needsHit.length) reasons.push(`Track elective (${shortName})`); }
          else if (advGap > 0) { score += 14 + prim; if (!needsHit.length) reasons.push(`Advanced credits — track elective (${shortName})`); }
        } else if (advGap > 0 && !needsHit.length) { score += 8; reasons.push("Advanced credits (other track)"); }
        else if (!needsHit.length) score -= 40;
      }
      if (b === "adv_other" && advGap > 0) { score += 8; reasons.push("Advanced credits"); }
      if (b === "hss" && cred.hss > 0) { score += 24; if (!needsHit.length) reasons.push("HSS elective credits"); }
      if (b === "conv") {
        if (cred.conv > 0) { score += 20; if (!needsHit.length) reasons.push("Non-Track/Convergence credits"); }
        else if (advGap > 0) { score += 8; reasons.push("Advanced credits (convergence)"); }
      }
      if (b === "bsci" && cred.bsci > 0 && !needsHit.length) { score += 12; reasons.push("Basic Science credits"); }
      if (b === "ugrp" && cred.ugrp > 0) { score += 70; reasons.push("UGRP research (6 cr required)"); }
      if (intakeOf(profile) === "fall" && cat.equivOf("HSS301a").includes(code) && needsHit.length) {
        if (has("UGRP1") || (+extra.ugrp || 0) >= 3) { score += 40; reasons.push("Scientific Writing fits with UGRP II"); }
        else if (grade < 4) continue; // wait until UGRP I is done (year 4 fallback keeps graduation possible)
      }
      if (b === "intern") { score += 40 + (grade >= 3 ? 20 : 0) + (seasonalTerm ? 60 : 0); reasons.push(seasonalTerm ? "Internship (1 cr required) — fits a summer/winter session" : "Internship (1 cr required)"); }
      if (b === "eng" && !needsHit.length) score -= 30;
      if ((b === "beng" || b === "beng_el") && !needsHit.length) score -= 20;
      const { n: u, core: uCore } = unlockCount(code);
      // prerequisites of required track courses matter more (long chains, e.g. EE304 -> EE302)
      if (u) { score += 18 * (u - uCore) + 45 * uCore; reasons.push(`Unlocks ${u} required course${u > 1 ? "s" : ""}`); }
      if (c.guide) {
        const gy = parseInt(c.guide, 10);
        if (gy <= grade) score += 8; else if (gy === grade + 1) score -= 8; else score -= 30;
      } else if (c.level > grade + 1) score -= 25;
      if (!prereqOk(c, has)) { if (score > 20) blocked.push({ code, c, missing: missingPrereqs(c, has), score }); continue; }
      const raw = score;
      score *= 0.4 + 0.6 * pred.prob; // keep rotating electives (prob 0.25-0.5) in play, still prefer regular ones
      if (pred.status === "unlikely" && !force.has(code)) { if (raw > 20) unlikely.push({ code, c, score: raw, reasons: [...new Set(reasons)], pred, bucket: b }); continue; }
      if (force.has(code)) { score = Math.max(score, raw, 1000); reasons.unshift("Forced by user"); }
      if (score <= 5) continue;
      cands.push({ code, c, score, reasons: [...new Set(reasons)], pred, bucket: b, needs: needsHit });
    }
    cands.sort((a, b) => b.score - a.score || a.code.localeCompare(b.code));

    // greedy pick with section/time-conflict handling and requirement de-duplication
    const picks = []; let credits = 0; const pickedSlots = [];
    const pickedSet = new Set();
    const hasOrPicked = (x) => has(x) || cat.equivOf(x).some((e) => pickedSet.has(e));
    let hssAdded = 0, convAdded = 0, bsciAdded = 0, trackAdded = 0, advAdded = 0, internAdded = 0;
    const left = (gap, added) => Math.max(0, gap || 0) - added > 0;
    for (const cd of cands) {
      if (credits + cd.c.credits > cap) continue;
      const forced = force.has(cd.code);
      const serves = cd.needs;
      const isAdv = cd.bucket === "track" || cd.c.category === "Advanced";
      // newly picked alternative of an exclusive need blocks the others
      if (!forced && unmet.some((n) => n.exclusive && hitsNeed(n, cd.code) && needMet(n, hasOrPicked))) continue;
      if (!forced) {
        const openNeeds = serves.filter((n) => !needMet(n, hasOrPicked));
        if (serves.length && !openNeeds.length) {
          // every need it serves is already covered by an earlier pick — keep only as a credit filler
          if (!(cd.bucket === "track" && (left(cred.t1, trackAdded) || left(advGap, advAdded)))) continue;
        }
        if (!serves.length) {
          if (cd.bucket === "hss" && (!left(cred.hss, hssAdded) || hssAdded >= 6)) continue;
          if (cd.bucket === "conv" && !left(cred.conv, convAdded) && !left(advGap, advAdded)) continue;
          if (cd.bucket === "bsci" && !left(cred.bsci, bsciAdded)) continue;
          if (cd.bucket === "track" && !left(Math.max(cred.t1 || 0, cred.t2 || 0), trackAdded) && !left(advGap, advAdded)) continue;
          if (cd.bucket === "adv_other" && !left(advGap, advAdded)) continue;
          if (cd.bucket === "intern" && !left(cred.intern, internAdded)) continue;
        }
      }
      // choose a section without conflicts
      let section = null;
      const secs = cd.pred.sections || [];
      if (secs.length) {
        section = secs.find((s) => !slotsConflict(s.slots, pickedSlots)) || null;
        if (!section) continue;
        pickedSlots.push(...section.slots);
      }
      picks.push({ ...cd, section });
      pickedSet.add(cd.code);
      credits += cd.c.credits;
      if (cd.bucket === "hss") hssAdded += cd.c.credits;
      if (cd.bucket === "conv") convAdded += cd.c.credits;
      if (cd.bucket === "bsci") bsciAdded += cd.c.credits;
      if (cd.bucket === "track") trackAdded += cd.c.credits;
      if (cd.bucket === "intern") internAdded += cd.c.credits;
      if (isAdv) advAdded += cd.c.credits;
    }
    blocked.sort((a, b) => b.score - a.score);
    unlikely.sort((a, b) => b.score - a.score);
    if (LANG === "ko") [picks, cands, unlikely].forEach((list) => list.forEach((x) => { x.reasons = x.reasons.map(tr); }));
    return { picks, credits, eligible: cands, blocked, unlikely, evaluation: ev, grade };
  }

  function roadmap(data, cat, profile, done, extra, start, maxTerms) {
    start = start.label ? start : normalizeSemester({ ...start, rows: [] });
    // maxTerms counts regular semesters; with profile.seasonal the summer/winter sessions in between are added too
    const n = maxTerms || 10;
    const isReg = (t) => t.season === "spring" || t.season === "fall";
    const terms = [start];
    let regs = isReg(start) ? 1 : 0;
    for (const t of nextTerms(start.year, start.season, 4 * n, !profile.seasonal)) {
      if (regs >= n) break;
      terms.push(t);
      if (isReg(t)) regs++;
    }
    const cur = new Set(done); const ex = { ...extra };
    const out = [];
    let sem = profile.semestersDone || 0;
    for (const t of terms) {
      const ev = evaluate(data, cat, profile, cur, ex);
      if (ev.graduated) break;
      const grade = Math.floor(sem / 2) + 1;
      const seasonal = !isReg(t);
      const r = planTerm(data, cat, profile, cur, ex, t, { grade, maxCredits: seasonal ? (profile.seasonalMaxCredits || 6) : profile.maxCredits });
      if (seasonal && !r.picks.length) continue; // empty summer/winter session: skip it, keep going
      out.push({ term: t, grade, picks: r.picks, credits: r.credits, seasonal });
      r.picks.forEach((p) => cur.add(p.code));
      if (!seasonal) sem++;
      if (!r.picks.length) break;
    }
    const final = evaluate(data, cat, profile, cur, ex);
    return { terms: out, final };
  }

  const api = { parseSheetRows, buildCatalog, evaluate, planTerm, roadmap, predictOffering, regularity, roomForecast, nextTerms, sectionSig,
    setLang, getLang, tr, trGroup, courseTitle, trackName, statusLabel, TRACK_KO,
    semesterTerm, nextTermFor, semesterIndexOf, guideIndex,
    slotsConflict, bucketOf, makeHas, missingPrereqs, normalizeSemester, semId, semKey, semLabel, SEASON_LABEL, DAYS, toMin };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.Planner = api;
})(typeof window !== "undefined" ? window : globalThis);
