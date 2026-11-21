/* DGIST Course Planner — campus map, floors and room-to-room directions (agent-b).
   Shown at the top of the Rooms tab: timetable.js calls CampusMap.mount(host, ctx, forecast).
   Plain JS + inline SVG, no libraries, no build step.

   Geometry is a schematic drawn from the official DGIST campus guide and the 3D guide of
   E7 Consilience Hall (levels G / L / 2 / 3, 2018). E7 room positions follow that guide; the other
   buildings get a schematic one-corridor floor plan with rooms placed by number. Which E7 level
   connects to which floor of E1–E6 is an assumption (LINKS below). Fix any table below if it's off. */
(function () {
  "use strict";
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const NS = "http://www.w3.org/2000/svg";
  const LS_KEY = "dgistPlanner.campusMap.v1";
  const lsGet = () => { try { return JSON.parse(localStorage.getItem(LS_KEY) || "{}") || {}; } catch (e) { return {}; } };
  const lsSet = (v) => { try { localStorage.setItem(LS_KEY, JSON.stringify(v)); } catch (e) { /* ignore */ } };

  /* ================= tunables ================= */
  const M_PER_UNIT = 0.8;   // metres per map unit (E1→E6 spine ≈ 260 m)
  const WALK = 75;          // walking speed, m/min
  const STAIRS_M = 18;      // one flight of stairs costs as much as walking 18 m
  const LIFT_M = 28;        // each end of an elevator ride (wait + ride) costs 28 m
  const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

  const F = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => String(a + i));
  const rect = (x, y, w, h) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
  const rrect = (cx, cy, w, h, deg) => {
    const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
    return [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]].map(([x, y]) => [cx + x * c - y * s, cy + x * s + y * c]);
  };

  /* ================= buildings =================
     cat: acad | admin | lib | res | dorm | sport | fac
     axis: the main corridor, t=0 → t=1 in map units. floors: bottom → top.
     ext: corridor extent per floor (default [0,1]). stairs / lifts: t positions of cores. */
  const B = {
    E1: { name: "Main Administration", cat: "admin", floors: F(1, 10), axis: [[158, 534], [244, 534]],
      polys: [[[150, 500], [244, 500], [244, 516], [290, 516], [290, 570], [150, 570]]], stairs: [0.25, 0.8], lifts: [0.55] },
    E2: { name: "Materials Science & Eng.", cat: "acad", floors: F(1, 6), axis: [[122, 471], [216, 471]],
      polys: [rect(132, 457, 84, 28), rect(118, 449, 32, 44)], stairs: [0.08, 0.9], lifts: [0.8] },
    E3: { name: "Information & Communication Eng.", cat: "acad", floors: F(1, 6), axis: [[124, 392], [216, 392]],
      polys: [rect(132, 379, 84, 26), rect(120, 372, 32, 40)], stairs: [0.08, 0.9], lifts: [0.8] },
    E4: { name: "Brain & Cognitive Sci. · New Biology", cat: "acad", floors: F(1, 4), axis: [[94, 325], [216, 325]],
      polys: [rect(100, 311, 116, 28), rect(90, 303, 34, 44)], stairs: [0.08, 0.9], lifts: [0.8] },
    E5: { name: "Robotics & Mechanical Eng.", cat: "acad", floors: F(1, 5), axis: [[118, 260], [216, 260]],
      polys: [rect(126, 247, 90, 26), rect(114, 239, 32, 42)], stairs: [0.08, 0.9], lifts: [0.8] },
    E6: { name: "Energy Science & Eng.", cat: "acad", floors: F(1, 6), axis: [[134, 189], [216, 189]],
      polys: [rect(132, 175, 84, 28), rect(146, 163, 52, 13)], stairs: [0.08, 0.9], lifts: [0.8] },
    E7: { name: "Consilience Hall", cat: "acad", floors: ["G", "L", "2", "3"], axis: [[248, 500], [248, 175]],
      polys: [[[216, 166], [278, 166], [278, 250], [290, 262], [290, 470], [278, 482], [278, 500], [216, 500]]],
      ext: { G: [0, 0.4], 3: [0.3, 0.78] }, stairs: [0.04, 0.24, 0.46, 0.68, 0.92], lifts: [0.16, 0.6] },
    E8: { name: "Central Library", cat: "lib", floors: F(1, 5), axis: [[302, 308], [362, 308]], round: [296, 286, 70, 44], stairs: [0.2], lifts: [0.7] },
    R1: { name: "Research Administration", cat: "res", floors: F(1, 4), axis: [[526, 459], [622, 459]], polys: [rect(522, 436, 104, 46)], stairs: [0.15], lifts: [0.5] },
    R2: { name: "Research Building R2", cat: "res", floors: F(1, 4), axis: [[434, 459], [504, 459]], polys: [rect(430, 442, 78, 34)], stairs: [0.15], lifts: [0.5] },
    R3: { name: "Research Building R3", cat: "res", floors: F(1, 4), axis: [[434, 404], [504, 404]], polys: [rect(430, 388, 78, 32)], stairs: [0.15], lifts: [0.5] },
    R4: { name: "Convergence Research Center", cat: "res", floors: F(1, 4), axis: [[526, 404], [592, 404]], polys: [rect(522, 388, 74, 32)], stairs: [0.15], lifts: [0.5] },
    R5: { name: "IBS Plant Aging Research", cat: "res", floors: F(1, 4), axis: [[578, 331], [632, 331]], polys: [rect(574, 314, 62, 34)], stairs: [0.15], lifts: [0.5] },
    R6: { name: "Core Research Facilities I", cat: "res", floors: F(1, 3), axis: [[434, 342], [500, 342]], polys: [[[430, 320], [504, 320], [504, 364], [470, 364], [470, 352], [430, 352]]], stairs: [0.15], lifts: [0.5] },
    R7: { name: "University-Industry Cooperation", cat: "res", floors: F(1, 4), axis: [[504, 691], [578, 691]], polys: [rect(500, 668, 82, 46)], stairs: [0.15], lifts: [0.5] },
  };
  // places without floor plans: [id, name, cat, shape, door point, road node]
  const PLACES = [
    ["E9", "Laboratory Animal Center", "fac", { circle: [150, 292, 8] }, [150, 292], "w3"],
    ["E10", "Core Research Facilities II", "fac", { circle: [184, 292, 7] }, [184, 292], "w3"],
    ["E14", "Green House", "fac", { polys: [rect(746, 408, 22, 14)] }, [757, 404], "n8"],
    ["E15", "Outdoor Concert Hall", "fac", { arc: [772, 372, 15] }, [772, 360], "n9"],
    ["S1", "Sports Complex", "sport", { polys: [rrect(866, 794, 112, 66, -8)] }, [850, 758], "d4"],
    ["H101", "Staff Dormitory", "dorm", { polys: [rrect(928, 326, 64, 22, -18)] }, [928, 340], "n9"],
    ["H201", "Student Dormitory", "dorm", { polys: [rrect(962, 424, 38, 18, -30)] }, [962, 438], "d1"],
    ["H202", "Student Dormitory", "dorm", { polys: [rrect(1010, 420, 38, 18, -30)] }, [1010, 434], "h1"],
    ["H203", "Student Dormitory", "dorm", { polys: [rrect(1036, 460, 38, 18, -30)] }, [1036, 474], "h1"],
    ["H204", "Student Dormitory", "dorm", { polys: [rrect(988, 498, 38, 18, -30)] }, [988, 512], "d2"],
    ["H205", "Student Dormitory", "dorm", { polys: [rrect(1080, 416, 38, 18, -30)] }, [1080, 430], "h1"],
    ["H206", "Student Dormitory", "dorm", { polys: [rrect(1132, 420, 38, 18, -30)] }, [1132, 434], "h2"],
    ["H207", "Student Dormitory", "dorm", { polys: [rrect(1096, 470, 38, 18, -30)] }, [1096, 484], "h2"],
    ["H301", "Married Student Apartment", "dorm", { polys: [rrect(990, 590, 38, 18, -30)] }, [990, 604], "h3"],
    ["H302", "Married Student Apartment", "dorm", { polys: [rrect(1084, 556, 38, 18, -30)] }, [1084, 570], "h3"],
    ["H401", "Faculty Apartment", "dorm", { polys: [rrect(992, 642, 38, 18, -30)] }, [992, 656], "h4"],
    ["H402", "Faculty Apartment", "dorm", { polys: [rrect(1062, 612, 38, 18, -30)] }, [1062, 626], "h4"],
    ["H501", "Global Residence", "dorm", { polys: [rrect(964, 700, 40, 20, -30)] }, [956, 690], "d3"],
  ];
  const PLACE = Object.fromEntries(PLACES.map(([id, name, cat, shape, door, road]) => [id, { id, name, cat, shape, door, road }]));
  const PLACE_LIST = Object.values(PLACE);

  /* ================= roads ================= */
  const NODES = {
    n1: [86, 140], n2: [372, 140], n3: [632, 140], n4: [658, 170],
    w1: [86, 189], w2: [86, 260], w3: [86, 325], w4: [86, 392], w5: [86, 471], w6: [86, 524], w7: [112, 588], e1s: [192, 604], rb1: [374, 608],
    v246: [372, 246], n5: [372, 292], v366: [372, 363], v404: [372, 404], v459: [372, 459], v540: [372, 540],
    r6n: [467, 292], r5n: [605, 292], n6: [658, 292], e404: [658, 404], e459: [658, 459], rb2: [658, 610],
    n8: [740, 330], n9: [800, 345], d1: [940, 455], d2: [956, 560], d3: [912, 690], d4: [800, 730],
    h1: [1040, 478], h2: [1112, 516], h3: [1034, 600], h4: [1012, 664],
    r7n: [540, 609], rg1: [374, 700], gate_rear: [318, 752], mg1: [716, 690], mg2: [772, 770], mg3: [762, 890], gate_main: [734, 946],
  };
  const ROADS = [
    ["n1", "n2", "n3", "n4"], ["n1", "w1", "w2", "w3", "w4", "w5", "w6", "w7", "e1s", "rb1"],
    ["n2", "v246", "n5", "v366", "v404", "v459", "v540", "rb1"], ["n4", "n6", "e404", "e459", "rb2"],
    ["n5", "r6n", "r5n", "n6", "n8", "n9"], ["rb1", "r7n", "rb2"], ["rb1", "rg1", "gate_rear"],
    ["rb2", "mg1", "mg2", "mg3", "gate_main"], ["n9", "d1", "d2", "d3", "d4", "mg2"], ["d1", "h1", "h2"], ["d2", "h3", "h4"],
  ];
  // building doors: [building, floor, t, outside point, road node, label]
  const DOORS = [
    ["E7", "L", 0.42, [300, 363], "v366", "main entrance"],
    ["E7", "L", 0.78, [300, 246], "v246", "north-east entrance"],
    ["E1", "1", 0.4, [192, 582], "e1s", "main entrance"],
    ["E1", "1", 1, [300, 540], "v540", "east entrance"],
    ["E2", "1", 0, [108, 471], "w5", "west entrance"],
    ["E3", "1", 0, [110, 392], "w4", "west entrance"],
    ["E4", "1", 0, [84, 325], "w3", "west entrance"],
    ["E5", "1", 0, [104, 260], "w2", "west entrance"],
    ["E6", "1", 0, [120, 189], "w1", "west entrance"],
    ["E8", "1", 1, [370, 308], "n5", "entrance"],
    ["R1", "1", 1, [632, 459], "e459", "entrance"],
    ["R2", "1", 0, [424, 459], "v459", "entrance"],
    ["R3", "1", 0, [424, 404], "v404", "entrance"],
    ["R4", "1", 1, [602, 404], "e404", "entrance"],
    ["R5", "1", 0.5, [605, 308], "r5n", "entrance"],
    ["R6", "1", 0.5, [467, 314], "r6n", "entrance"],
    ["R7", "1", 0.5, [540, 662], "r7n", "entrance"],
  ];
  // indoor connections between buildings: [b1, floor1, t1, b2, floor2, t2]. E7 levels vs E1–E6 floors are an assumption.
  const spineT = (y) => +((500 - y) / 325).toFixed(3); // t on the E7 axis for a wing at map y
  const LINKS = [
    ["E7", "G", 0, "E1", "1", 1], ["E7", "L", 0, "E1", "2", 1], ["E7", "2", 0, "E1", "3", 1],
    ...[["E2", 471], ["E3", 392], ["E4", 325], ["E5", 260], ["E6", 189]].flatMap(([b, y]) =>
      [["E7", "L", spineT(y), b, "1", 1], ["E7", "2", spineT(y), b, "2", 1]]),
  ];

  /* ================= E7 Consilience Hall rooms (from the 3D guide) =================
     [code, floor, t, side n|s, size 1–5, name, block?]  side n = the wing side of the corridor */
  const E7ROOMS = [
    ["G01", "G", 0.14, "n", 3, "Lecture room"], ["G02", "G", 0.22, "n", 3, "Lecture room"], ["G03", "G", 0.3, "n", 3, "Lecture room"],
    ["G04–G11", "G", 0.2, "s", 5, "Faculty offices", 1],
    ["L01", "L", 0.03, "s", 1, "Student lounge"], ["L02", "L", 0.06, "s", 1, "Startup education"], ["L03", "L", 0.08, "s", 1, "Lecturers' room"],
    ["L04", "L", 0.1, "s", 1, "Faculty council"], ["L05", "L", 0.12, "s", 1, "MOI program office"], ["L07–L17", "L", 0.2, "s", 4, "Faculty offices", 1],
    ["L18", "L", 0.29, "s", 1, "Meeting room"], ["L35", "L", 0.34, "s", 1, "Student counseling"], ["L36", "L", 0.37, "s", 1, "Student council"],
    ["L37–L44", "L", 0.74, "s", 4, "Student unions & clubs", 1],
    ["L20", "L", 0.08, "n", 2, "Lecture room"], ["L21", "L", 0.13, "n", 3, "Lecture room"], ["L22", "L", 0.19, "n", 3, "Lecture room"],
    ["L23", "L", 0.24, "n", 2, "Seminar room"], ["L24", "L", 0.27, "n", 1, "Archive"], ["L25", "L", 0.3, "n", 2, "Seminar room"],
    ["L26", "L", 0.33, "n", 1, "MOI lounge"], ["L27", "L", 0.37, "n", 2, "Lecture room"], ["L28", "L", 0.41, "n", 2, "Lecture room"],
    ["L29", "L", 0.48, "n", 4, "Auditorium"], ["L30", "L", 0.55, "n", 2, "Lecture room"], ["L31", "L", 0.59, "n", 2, "Group study"], ["L34", "L", 0.66, "n", 2, "UGRP Café"],
    ["201–218", "2", 0.16, "s", 5, "Faculty offices", 1], ["231", "2", 0.33, "s", 1, "Student lounge"], ["232", "2", 0.36, "s", 1, "Reading room"],
    ["HC", "2", 0.64, "s", 1, "Health center"], ["261", "2", 0.7, "s", 2, "Global Lounge"], ["267", "2", 0.76, "s", 1, "Convenience store"],
    ["268", "2", 0.79, "s", 1, "Stationery & copy"], ["269", "2", 0.82, "s", 1, "Snack bar"],
    ["220", "2", 0.03, "n", 1, "Dean's office"], ["221", "2", 0.06, "n", 1, "Office"], ["222", "2", 0.08, "n", 1, "Office"],
    ["223", "2", 0.12, "n", 3, "Lecture room"], ["224", "2", 0.18, "n", 3, "Lecture room"], ["225", "2", 0.23, "n", 1, "Seminar room"],
    ["226", "2", 0.25, "n", 1, "Studio"], ["227", "2", 0.27, "n", 1, "Seminar room"], ["228", "2", 0.29, "n", 1, "Startup Sauna"],
    ["229", "2", 0.32, "n", 2, "Lecture room"], ["230", "2", 0.36, "n", 3, "Lecture room"], ["233", "2", 0.4, "n", 2, "Lecture room"],
    ["234", "2", 0.43, "n", 1, "Seminar room"], ["235", "2", 0.46, "n", 2, "Lecture room"], ["236", "2", 0.5, "n", 3, "Lecture room"],
    ["237", "2", 0.54, "n", 2, "Group study"], ["238", "2", 0.565, "n", 1, "Group study"], ["239", "2", 0.585, "n", 1, "Group study"],
    ["240", "2", 0.61, "n", 1, "Seminar room"], ["241", "2", 0.67, "n", 3, "Lecture room"], ["242", "2", 0.72, "n", 3, "Lecture room"],
    ["CAF", "2", 0.88, "n", 4, "Student cafeteria"],
    ["301–306", "3", 0.42, "n", 3, "Club rooms", 1], ["307", "3", 0.5, "n", 2, "Lecture room"], ["308–317", "3", 0.62, "n", 4, "Club rooms", 1],
    ["318", "3", 0.66, "s", 1, "Club union"],
  ];
  // friendly names that resolve to a room or place (shown in the From / To suggestions)
  const ALIASES = {
    "Main gate": "o:gate_main", "Rear gate": "o:gate_rear",
    "Student cafeteria (E7 2F)": "E7-CAF", "Global Lounge (E7-261)": "E7-261", "Auditorium (E7-L29)": "E7-L29",
    "UGRP Café (E7-L34)": "E7-L34", "Health center (E7 2F)": "E7-HC", "Convenience store (E7-267)": "E7-267",
    "Library (E8)": "E8", "Sports Complex (S1)": "S1",
  };

  /* ================= small geometry helpers ================= */
  const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const axisLen = (b) => dist(B[b].axis[0], B[b].axis[1]);
  const ext = (b, f) => (B[b].ext && B[b].ext[f]) || [0, 1];
  const inExt = (b, f, t) => { const [a, z] = ext(b, f); return t >= a - 1e-6 && t <= z + 1e-6; };
  const pathD = (pts, dy) => "M" + pts.map((p) => `${p[0].toFixed(1)},${(p[1] + (dy || 0)).toFixed(1)}`).join("L") + "Z";
  const centroid = (pts) => { let x = 0, y = 0; pts.forEach((p) => { x += p[0]; y += p[1]; }); return [x / pts.length, y / pts.length]; };
  function smooth(pts, closed) { // Catmull-Rom → cubic Bézier
    const n = pts.length, P = (i) => pts[closed ? (i + n) % n : Math.max(0, Math.min(n - 1, i))];
    let d = `M${pts[0][0]},${pts[0][1]}`;
    for (let i = 0; i < (closed ? n : n - 1); i++) {
      const p0 = P(i - 1), p1 = P(i), p2 = P(i + 1), p3 = P(i + 2);
      d += `C${(p1[0] + (p2[0] - p0[0]) / 6).toFixed(1)},${(p1[1] + (p2[1] - p0[1]) / 6).toFixed(1)} ${(p2[0] - (p3[0] - p1[0]) / 6).toFixed(1)},${(p2[1] - (p3[1] - p1[1]) / 6).toFixed(1)} ${p2[0]},${p2[1]}`;
    }
    return d + (closed ? "Z" : "");
  }
  const floorLabel = (b, f) => (b === "E7" ? (f === "G" || f === "L" ? `level ${f}` : `${f}F`) : `${f}F`);
  const floorShort = (b, f) => (b === "E7" && (f === "G" || f === "L") ? f : `${f}F`);
  const fIndex = (b, f) => B[b].floors.indexOf(f);
  const bName = (b) => (B[b] ? `${b} ${B[b].name}` : PLACE[b] ? `${b} ${PLACE[b].name}` : b);
  const fmtMin = (m) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
  const fmtGap = (m) => (m >= 90 ? `${Math.floor(m / 60)} h${m % 60 ? " " + (m % 60) + " min" : ""}` : `${m} min`);
  const toMin = (s) => { const m = /^(\d{1,2}):(\d{2})/.exec(s || ""); return m ? +m[1] * 60 + +m[2] : null; };

  /* ================= room codes ================= */
  const e7Map = {};
  E7ROOMS.forEach(([c, f, t, side, size, name, block]) => { e7Map["E7-" + c] = { code: "E7-" + c, b: "E7", f, t, side, size, name, block: !!block }; });

  function parseRoom(raw) {
    const s = String(raw || "").trim().toUpperCase().replace(/\s+/g, "");
    if (e7Map[s]) return e7Map[s];
    const m = /^([ER]\d{1,2})-?([GLB]?)(\d{1,4})([A-Z]?)$/.exec(s);
    if (!m || !B[m[1]]) return null;
    const b = m[1], letter = m[2], d = m[3], suf = m[4];
    let f, nn;
    if (letter) { f = letter; nn = +d; }
    else if (d.length === 4) { f = String(+d.slice(0, 2)); nn = +d.slice(2); }
    else if (d.length === 3) { f = d[0]; nn = +d.slice(1); }
    else return null;
    if (!B[b].floors.includes(f)) return null;
    const code = `${b}-${letter}${d}${suf}`;
    if (e7Map[code]) return e7Map[code];
    const [a, z] = ext(b, f);
    const t = b === "E7" ? a + (z - a) * Math.min(0.95, 0.04 + nn / 70) : 0.1 + 0.8 * Math.min(1, Math.max(0, (nn - 1) / 29));
    return { code, b, f, t, side: nn % 2 ? "s" : "n", size: 2, name: "", block: false };
  }

  /* ================= state ================= */
  const st = {
    built: false, root: null, svg: null, view: null, fit: null,
    ctx: null, fc: null, term: null,
    knownRooms: new Set(),     // every room code seen in any loaded table
    extraRooms: new Set(),     // rooms typed by the user that aren't in the tables
    hours: {}, slots: {},      // per room (selected term): weekly hours, slot list
    bld: "E7", floor: "L", room: null,
    day: "Mon", min: 630,
    route: null, stepFree: false,
    plan: null, planTerm: null, myDay: null,
  };
  const saved = lsGet();
  if (saved.stepFree) st.stepFree = true;

  // the planner fires this after every render: keep the latest plan for "my day"
  document.addEventListener("planner:render", (e) => {
    const d = e.detail || {};
    st.plan = d.plan || null; st.planTerm = d.term || null;
    if (st.built) renderMyDay();
  });

  /* ================= floor layouts ================= */
  const layoutCache = {};
  function roomsOn(b, f) {
    const list = [];
    const seen = new Set();
    if (b === "E7") Object.values(e7Map).forEach((r) => { if (r.f === f) { list.push({ ...r }); seen.add(r.code); } });
    [...st.knownRooms, ...st.extraRooms].forEach((code) => {
      if (seen.has(code)) return;
      const r = parseRoom(code);
      if (r && r.b === b && r.f === f && !seen.has(r.code)) { list.push({ ...r }); seen.add(r.code); }
    });
    if (b !== "E7") { // grey filler blocks so a floor looks like a floor
      [0.22, 0.42, 0.62, 0.8].forEach((t, i) => ["n", "s"].forEach((side) => {
        if (!list.some((r) => r.side === side && Math.abs(r.t - t) < 0.1)) list.push({ code: `${b}:${f}:fill${i}${side}`, b, f, t, side, size: 2, name: "", filler: true });
      }));
    }
    return list;
  }
  const SIZE_W = [0, 40, 60, 84, 110, 132];
  function layoutFloor(b, f) {
    const key = b + ":" + f;
    if (layoutCache[key]) return layoutCache[key];
    const [t0, t1] = ext(b, f);
    const rooms = roomsOn(b, f);
    const gap = 5;
    const need = Math.max(...["n", "s"].map((sd) => rooms.filter((r) => r.side === sd).reduce((s, r) => s + SIZE_W[r.size] + gap, 0)));
    const W = Math.max(1000, Math.ceil((need * 1.12) / Math.max(0.2, t1 - t0)) + 80);
    const X = (t) => 40 + ((t - t0) / (t1 - t0)) * (W - 80), invX = (x) => t0 + ((x - 40) / (W - 80)) * (t1 - t0);
    const lo = X(t0), hi = X(t1);
    ["n", "s"].forEach((sd) => {
      const row = rooms.filter((r) => r.side === sd).sort((a, z) => a.t - z.t);
      let end = lo;
      row.forEach((r) => { r.w = SIZE_W[r.size]; r.x = Math.max(X(r.t) - r.w / 2, end + (end === lo ? 0 : gap)); end = r.x + r.w; });
      let start = hi;
      for (let i = row.length - 1; i >= 0; i--) { const r = row[i]; r.x = Math.min(r.x, start - r.w - (start === hi ? 0 : gap)); start = r.x; }
      row.forEach((r) => { r.x = Math.max(lo, r.x); r.t = invX(r.x + r.w / 2); });
    });
    const L = { b, f, W, X, t0, t1, rooms, byCode: Object.fromEntries(rooms.map((r) => [r.code, r])) };
    layoutCache[key] = L;
    return L;
  }
  const clearLayouts = () => Object.keys(layoutCache).forEach((k) => delete layoutCache[k]);

  /* ================= routing graph ================= */
  let G = null;
  function buildGraph() {
    const nodes = {}, adj = {};
    const add = (id, n) => { nodes[id] = n; adj[id] = adj[id] || []; return id; };
    const edge = (a, z, w, kind) => { adj[a].push({ to: z, w, kind }); adj[z].push({ to: a, w, kind }); };
    const at = (b, t, side) => {
      const [p0, p1] = B[b].axis, p = lerp(p0, p1, t);
      if (!side) return p;
      const dx = p1[0] - p0[0], dy = p1[1] - p0[1], L = Math.hypot(dx, dy), k = side === "n" ? 6 : -6;
      return [p[0] + (dy / L) * k, p[1] - (dx / L) * k];
    };
    // outdoor
    Object.entries(NODES).forEach(([id, p]) => add("o:" + id, { p, kind: "road", id }));
    ROADS.forEach((r) => { for (let i = 0; i + 1 < r.length; i++) edge("o:" + r[i], "o:" + r[i + 1], dist(NODES[r[i]], NODES[r[i + 1]]) * M_PER_UNIT, "out"); });
    PLACE_LIST.forEach((pl) => { add("p:" + pl.id, { p: pl.door, kind: "place", place: pl.id }); edge("p:" + pl.id, "o:" + pl.road, dist(pl.door, NODES[pl.road]) * M_PER_UNIT + 4, "out"); });
    // indoor
    Object.keys(B).forEach((b) => {
      const bl = B[b], len = axisLen(b) * M_PER_UNIT;
      bl.floors.forEach((f) => {
        const pts = [];
        layoutFloor(b, f).rooms.forEach((r) => { if (!r.filler && !r.block) pts.push({ id: add("r:" + r.code, { p: at(b, r.t, r.side), pa: at(b, r.t), kind: "room", b, f, t: r.t, code: r.code }), t: r.t }); });
        (bl.stairs || []).forEach((t, i) => { if (inExt(b, f, t)) pts.push({ id: add(`s:${b}:${f}:${i}`, { p: at(b, t), kind: "stairs", b, f, t }), t }); });
        (bl.lifts || []).forEach((t, i) => { if (inExt(b, f, t)) pts.push({ id: add(`l:${b}:${f}:${i}`, { p: at(b, t), kind: "lift", b, f, t }), t }); });
        LINKS.forEach(([b1, f1, t1, b2, f2, t2]) => {
          if (b1 === b && f1 === f) pts.push({ id: add(`k:${b}:${f}:${b2}:${f2}`, { p: at(b, t1), kind: "link", b, f, t: t1, other: b2 }), t: t1 });
          if (b2 === b && f2 === f) pts.push({ id: add(`k:${b}:${f}:${b1}:${f1}`, { p: at(b, t2), kind: "link", b, f, t: t2, other: b1 }), t: t2 });
        });
        DOORS.forEach(([db, df, t, out, road, label], i) => {
          if (db !== b || df !== f) return;
          pts.push({ id: add(`d:${i}`, { p: at(b, t), kind: "door", b, f, t, label }), t });
          add(`do:${i}`, { p: out, kind: "doorOut", b, label });
          edge(`d:${i}`, `do:${i}`, dist(at(b, t), out) * M_PER_UNIT + 3, "door");
          edge(`do:${i}`, "o:" + road, dist(out, NODES[road]) * M_PER_UNIT, "out");
        });
        pts.sort((a, z) => a.t - z.t);
        for (let i = 0; i + 1 < pts.length; i++) edge(pts[i].id, pts[i + 1].id, Math.max(1, (pts[i + 1].t - pts[i].t) * len), "hall");
      });
      // vertical cores
      (bl.stairs || []).forEach((t, i) => {
        const fl = bl.floors.filter((f) => inExt(b, f, t));
        for (let k = 0; k + 1 < fl.length; k++) edge(`s:${b}:${fl[k]}:${i}`, `s:${b}:${fl[k + 1]}:${i}`, STAIRS_M, "stairs");
      });
      (bl.lifts || []).forEach((t, i) => {
        add(`x:${b}:${i}`, { p: at(b, t), kind: "shaft", b });
        bl.floors.filter((f) => inExt(b, f, t)).forEach((f) => edge(`l:${b}:${f}:${i}`, `x:${b}:${i}`, LIFT_M, "lift"));
      });
    });
    LINKS.forEach(([b1, f1, , b2, f2]) => edge(`k:${b1}:${f1}:${b2}:${f2}`, `k:${b2}:${f2}:${b1}:${f1}`, 6, "link"));
    G = { nodes, adj };
  }

  function dijkstra(src, dst, stepFree) {
    const D = { [src]: 0 }, prev = {}, prevE = {}, done = new Set();
    const heap = [[0, src]];
    const push = (x) => { heap.push(x); let i = heap.length - 1; while (i) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
    const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } } return top; };
    while (heap.length) {
      const [d, u] = pop();
      if (done.has(u)) continue;
      done.add(u);
      if (u === dst) break;
      for (const e of G.adj[u] || []) {
        const w = e.kind === "stairs" && stepFree ? e.w * 60 : e.w;
        const nd = d + w;
        if (nd < (D[e.to] ?? Infinity)) { D[e.to] = nd; prev[e.to] = u; prevE[e.to] = e; push([nd, e.to]); }
      }
    }
    if (!(dst in D)) return null;
    const ids = [dst], edges = [];
    for (let u = dst; u !== src; u = prev[u]) { edges.unshift(prevE[u]); ids.unshift(prev[u]); }
    return { ids, edges };
  }

  /* ================= resolving "from" / "to" ================= */
  function resolve(text) {
    const raw = String(text || "").trim();
    if (!raw) return null;
    const alias = Object.keys(ALIASES).find((k) => k.toLowerCase() === raw.toLowerCase());
    const q = alias ? ALIASES[alias] : raw;
    if (q.startsWith("o:")) return G.nodes[q] ? { node: q, label: alias || q } : null;
    const up = q.toUpperCase().replace(/\s+/g, "");
    const pl = PLACE[up] || PLACE[up.replace(/-/g, "")];
    if (pl) return { node: "p:" + pl.id, label: `${pl.id} ${pl.name}`, place: pl.id };
    if (B[up]) { // a whole building → its first door
      const i = DOORS.findIndex((d) => d[0] === up);
      return { node: `d:${i}`, label: bName(up), b: up, f: DOORS[i][1] };
    }
    const r = parseRoom(up);
    if (!r) return null;
    if (r.block) return { node: null, label: r.code, error: `${r.code} is a group of rooms — type one room number.` };
    if (!G.nodes["r:" + r.code]) { st.extraRooms.add(r.code); clearLayouts(); buildGraph(); }
    return { node: "r:" + r.code, label: r.code, room: r.code, b: r.b, f: r.f };
  }

  function computeRoute(fromText, toText) {
    if (!G) buildGraph();
    const a = resolve(fromText), z = resolve(toText);
    if (!a || !a.node) return { error: a && a.error ? a.error : `Don't know “${fromText || "?"}”. Try a room like E7-L21 or E4-224, a building (E8, R6) or “Main gate”.` };
    if (!z || !z.node) return { error: z && z.error ? z.error : `Don't know “${toText || "?"}”. Try a room like E7-L21 or E4-224, a building (E8, R6) or “Main gate”.` };
    if (a.node === z.node) return { error: "Start and destination are the same place." };
    const res = dijkstra(a.node, z.node, st.stepFree);
    if (!res) return { error: "No path found between these two places." };
    return { from: a, to: z, ...res, ...describe(res, a, z) };
  }

  /* ================= turning a path into steps ================= */
  function describe(res, a, z) {
    const N = (id) => G.nodes[id];
    const groups = [];
    res.edges.forEach((e, i) => {
      const u = res.ids[i], v = res.ids[i + 1], nu = N(u), nv = N(v);
      let key, kind = e.kind;
      if (kind === "hall") key = `hall:${nu.b}:${nu.f}`;
      else if (kind === "stairs" || kind === "lift") key = `${kind}:${nu.b}`;
      else if (kind === "out") key = "out";
      else key = kind + ":" + i;
      const g = groups[groups.length - 1];
      if (g && g.key === key) { g.m += e.w; g.to = v; g.ids.push(v); }
      else groups.push({ key, kind, m: e.w, from: u, to: v, ids: [u, v] });
    });
    let walkM = 0, mins = 0, outdoor = 0, stairsUsed = false;
    const steps = [];
    const where = (n) => (n.b ? `${n.b} · ${floorShort(n.b, n.f)}` : "");
    if (a.room) steps.push({ icon: "📍", text: `Start at <b>${esc(a.room)}</b> (${esc(bName(N(a.node).b))}, ${esc(floorLabel(N(a.node).b, N(a.node).f))})`, b: N(a.node).b, f: N(a.node).f });
    else steps.push({ icon: "📍", text: `Start at <b>${esc(a.label)}</b>` });
    groups.forEach((g, gi) => {
      const nf = N(g.from), nt = N(g.to);
      if (g.kind === "hall") {
        walkM += g.m; mins += g.m / WALK;
        const nxt = groups[gi + 1];
        let towards = "";
        if (nt.kind === "stairs") towards = " to the stairs";
        else if (nt.kind === "lift") towards = " to the elevator";
        else if (nt.kind === "link") towards = ` toward ${nt.other}`;
        else if (nt.kind === "door") towards = ` to the ${nt.label}`;
        else if (nt.kind === "room" && !nxt) towards = "";
        steps.push({ icon: "🚶", text: `Walk ${Math.max(5, Math.round(g.m / 5) * 5)} m along the corridor${towards}`, b: nf.b, f: nf.f, chip: where(nf) });
      } else if (g.kind === "stairs") {
        stairsUsed = true;
        const n = Math.abs(fIndex(nt.b, nt.f) - fIndex(nf.b, nf.f));
        mins += n * 0.3;
        steps.push({ icon: "🪜", text: `Take the stairs ${fIndex(nt.b, nt.f) > fIndex(nf.b, nf.f) ? "up" : "down"} to <b>${esc(floorLabel(nt.b, nt.f))}</b>${n > 1 ? ` (${n} floors)` : ""}`, b: nt.b, f: nt.f, chip: where(nt) });
      } else if (g.kind === "lift") {
        mins += 1;
        steps.push({ icon: "🛗", text: `Take the elevator to <b>${esc(floorLabel(nt.b, nt.f))}</b>`, b: nt.b, f: nt.f, chip: where(nt) });
      } else if (g.kind === "link") {
        steps.push({ icon: "➡️", text: `Go through into <b>${esc(bName(nt.b))}</b> (${esc(floorLabel(nt.b, nt.f))})`, b: nt.b, f: nt.f, chip: where(nt) });
      } else if (g.kind === "door") {
        if (nf.kind === "door") steps.push({ icon: "🚪", text: `Leave ${esc(nf.b)} by the ${esc(nf.label)}`, b: nf.b, f: nf.f });
        else steps.push({ icon: "🚪", text: `Enter <b>${esc(bName(nt.b))}</b> by the ${esc(nt.label)}`, b: nt.b, f: nt.f, chip: where(nt) });
      } else if (g.kind === "out") {
        walkM += g.m; outdoor += g.m; mins += g.m / WALK;
        const tail = nt.kind === "doorOut" ? ` to ${esc(nt.b)}` : nt.kind === "place" ? ` to ${esc(bName(nt.place))}` : "";
        steps.push({ icon: "🌳", text: `Walk ${Math.round(g.m / 10) * 10} m outside${tail}` });
      }
    });
    const nz = N(z.node);
    if (z.room) steps.push({ icon: "🏁", text: `Arrive at <b>${esc(z.room)}</b> (${esc(floorLabel(nz.b, nz.f))})`, b: nz.b, f: nz.f, chip: where(nz) });
    else steps.push({ icon: "🏁", text: `Arrive at <b>${esc(z.label)}</b>` });
    return { steps, walkM, mins: Math.max(1, Math.round(mins)), outdoor, stairsUsed };
  }

  /* ================= SVG campus map ================= */
  const LAND = [[62, 118], [200, 96], [330, 62], [470, 20], [600, 6], [700, 18], [760, 120], [880, 250], [1060, 292], [1178, 372], [1182, 600],
    [1112, 740], [1060, 868], [900, 924], [760, 978], [640, 960], [596, 860], [420, 806], [296, 794], [150, 700], [60, 610], [48, 330]];
  const PARK = [[774, 388], [840, 404], [904, 470], [936, 552], [906, 648], [814, 706], [740, 690], [700, 610], [706, 500], [736, 430]];
  const VIEW_BOX = { x: 40, y: 0, w: 1160, h: 990 };

  function buildingSvg(id, shape, cat, floors) {
    const h = 3 + Math.min(10, floors) * 1.25;
    let base = "", top = "", lp;
    if (shape.polys) {
      base = shape.polys.map((p) => `<path class="cmp-b-wall" d="${pathD(p)}"/>`).join("");
      top = shape.polys.map((p) => `<path class="cmp-b-top" d="${pathD(p, -h)}"/>`).join("");
      const big = shape.polys.reduce((m, p) => (p.length && Math.abs(area(p)) > Math.abs(area(m)) ? p : m), shape.polys[0]);
      lp = centroid(big); lp[1] -= h;
    } else if (shape.round) {
      const [x, y, w, hh] = shape.round, r = hh / 2;
      base = `<rect class="cmp-b-wall" x="${x}" y="${y}" width="${w}" height="${hh}" rx="${r}"/>`;
      top = `<rect class="cmp-b-top" x="${x}" y="${y - h}" width="${w}" height="${hh}" rx="${r}"/>`;
      lp = [x + w / 2, y + hh / 2 - h];
    } else if (shape.circle) {
      const [x, y, r] = shape.circle;
      base = `<circle class="cmp-b-wall" cx="${x}" cy="${y}" r="${r}"/>`;
      top = `<circle class="cmp-b-top" cx="${x}" cy="${y - h}" r="${r}"/>`;
      lp = [x, y - h];
    } else if (shape.arc) {
      const [x, y, r] = shape.arc;
      top = `<path class="cmp-b-top" d="M${x - r},${y} A${r},${r} 0 0 1 ${x + r},${y} Z"/><path class="cmp-stage" d="M${x - r * 0.45},${y} A${r * 0.45},${r * 0.45} 0 0 1 ${x + r * 0.45},${y} Z"/>`;
      lp = [x, y - 4];
    }
    return { svg: `<g class="cmp-b cmp-${cat}" data-b="${id}"><title>${esc(bName(id))}</title><path class="cmp-b-shadow" d="${shape.polys ? shape.polys.map((p) => pathD(p.map(([x, y]) => [x + h * 0.6, y + h * 0.35]))).join("") : ""}"/>${base}${top}</g>`, lp };
  }
  function area(p) { let a = 0; for (let i = 0; i < p.length; i++) { const [x1, y1] = p[i], [x2, y2] = p[(i + 1) % p.length]; a += x1 * y2 - x2 * y1; } return a / 2; }

  const labelPts = {};
  function mapSvg() {
    const s = [];
    s.push(`<defs>
      <pattern id="cmHatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(35)"><line x1="0" y1="0" x2="0" y2="6" class="cmp-hatch"/></pattern>
      <radialGradient id="cmGlow"><stop offset="0" stop-color="var(--accent)" stop-opacity=".55"/><stop offset="1" stop-color="var(--accent)" stop-opacity="0"/></radialGradient>
    </defs>`);
    s.push(`<rect class="cmp-sea" x="-2000" y="-2000" width="5000" height="5000"/>`);
    s.push(`<path class="cmp-land" d="${smooth(LAND, true)}"/>`);
    // water + green
    s.push(`<path class="cmp-creek" d="${smooth([[540, 1010], [620, 978], [760, 972], [900, 944], [1060, 906], [1240, 858]], false)}"/>`);
    s.push(`<text class="cmp-water-lbl" x="960" y="940" transform="rotate(-12 960 940)">Hyeonpung creek</text>`);
    s.push(`<path class="cmp-park" d="${smooth(PARK, true)}"/>`);
    s.push(`<path class="cmp-trail" d="${smooth([[748, 450], [800, 520], [790, 600], [850, 660]], false)}"/><path class="cmp-trail" d="${smooth([[880, 470], [830, 540], [880, 610]], false)}"/>`);
    s.push(`<text class="cmp-park-lbl" x="818" y="560">Science &amp; Technology Park</text>`);
    s.push(`<path class="cmp-green" d="M292,170 L362,170 L362,555 L292,555 Z"/>`);
    s.push(`<path class="cmp-stream" d="${smooth([[304, 176], [334, 240], [306, 300], [330, 368], [308, 440], [332, 548]], false)}"/>`);
    s.push(`<ellipse class="cmp-green" cx="336" cy="664" rx="22" ry="30"/>`);
    s.push(`<ellipse class="cmp-pond" cx="612" cy="548" rx="12" ry="20" transform="rotate(-20 612 548)"/><ellipse class="cmp-pond" cx="566" cy="64" rx="17" ry="27"/>`);
    // sports fields
    s.push(`<rect class="cmp-pitch" x="528" y="206" width="44" height="56" rx="3"/><path class="cmp-pitch-line" d="M528,234 H572 M550,206 V262"/><circle class="cmp-pitch-line" cx="550" cy="234" r="7"/>`);
    s.push(`<rect class="cmp-court" x="528" y="266" width="44" height="20" rx="3"/>`);
    s.push(`<g transform="rotate(25 970 818)"><ellipse class="cmp-track" cx="970" cy="818" rx="38" ry="52"/><ellipse class="cmp-pitch" cx="970" cy="818" rx="26" ry="40"/></g>`);
    s.push(`<rect class="cmp-court" x="842" y="836" width="62" height="34" rx="3" transform="rotate(-8 873 853)"/>`);
    s.push(`<rect class="cmp-lot" x="392" y="164" width="32" height="112" rx="4"/><text class="cmp-p" x="408" y="224">P</text>`);
    s.push(`<rect class="cmp-lot" x="402" y="630" width="70" height="40" rx="4"/><text class="cmp-p" x="437" y="656">P</text>`);
    // roads
    const roadD = ROADS.map((r) => "M" + r.map((id) => NODES[id].join(",")).join("L")).join("");
    s.push(`<path class="cmp-road-edge" d="${roadD}"/><path class="cmp-road" d="${roadD}"/><path class="cmp-road-mid" d="${roadD}"/>`);
    s.push(`<circle class="cmp-rb" cx="374" cy="608" r="13"/><circle class="cmp-rb-in" cx="374" cy="608" r="6"/><circle class="cmp-rb" cx="658" cy="610" r="13"/><circle class="cmp-rb-in" cx="658" cy="610" r="6"/>`);
    // footpaths from doors
    const fp = DOORS.map(([, , , out, road]) => `M${out[0]},${out[1]}L${NODES[road][0]},${NODES[road][1]}`).join("") +
      PLACE_LIST.map((p) => `M${p.door[0]},${p.door[1]}L${NODES[p.road][0]},${NODES[p.road][1]}`).join("");
    s.push(`<path class="cmp-foot" d="${fp}"/>`);
    // gates
    [["gate_main", "Main gate"], ["gate_rear", "Rear gate"]].forEach(([id, name]) => {
      const [x, y] = NODES[id];
      s.push(`<g class="cmp-gate" transform="translate(${x},${y})"><g class="cmp-k"><rect x="-34" y="6" width="68" height="20" rx="10"/><text x="0" y="20">${name}</text><circle r="5"/></g></g>`);
    });
    // buildings, drawn north → south so southern ones overlap correctly
    const all = [
      ...Object.entries(B).map(([id, b]) => ({ id, cat: b.cat, shape: b.round ? { round: b.round } : { polys: b.polys }, floors: b.floors.length })),
      ...PLACE_LIST.map((p) => ({ id: p.id, cat: p.cat, shape: p.shape, floors: p.cat === "dorm" ? 6 : p.id === "S1" ? 3 : 1 })),
    ];
    const ymid = (o) => (o.shape.polys ? centroid(o.shape.polys[0])[1] : o.shape.round ? o.shape.round[1] : (o.shape.circle || o.shape.arc)[1]);
    all.sort((a, z) => ymid(a) - ymid(z)).forEach((o) => { const r = buildingSvg(o.id, o.shape, o.cat, o.floors); labelPts[o.id] = r.lp; s.push(r.svg); });
    // dynamic layers
    s.push(`<g id="cmRoomDots"></g><g id="cmRouteLayer"></g>`);
    // labels on top
    const labels = all.map((o) => {
      const [x, y] = labelPts[o.id];
      const big = !!B[o.id];
      const nm = B[o.id] ? B[o.id].name : PLACE[o.id].name;
      const small = o.cat === "dorm" || o.cat === "fac";
      return `<g class="cmp-lbl ${big ? "" : "cmp-lbl-sm"} ${small ? "cmp-lod1" : ""}" data-b="${o.id}" transform="translate(${x.toFixed(1)},${y.toFixed(1)})"><g class="cmp-k">
        <rect x="${-(o.id.length * 4.6 + 7)}" y="-9" width="${o.id.length * 9.2 + 14}" height="18" rx="9"/><text y="4.5">${o.id}</text>
        <text class="cmp-lbl-name ${big ? "cmp-lod1" : "cmp-lod2"}" y="21">${esc(nm)}</text><g class="cmp-busy" hidden><circle cx="${o.id.length * 4.6 + 8}" cy="-9" r="8"/><text x="${o.id.length * 4.6 + 8}" y="-5.5"></text></g></g></g>`;
    }).join("");
    s.push(`<g id="cmLabels">${labels}</g><g id="cmPins"></g>`);
    return s.join("");
  }

  /* ================= building the widget ================= */
  function build() {
    const root = document.createElement("div");
    root.className = "cmp";
    root.innerHTML = `
      <div class="cmp-head">
        <div>
          <h2>Campus map</h2>
          <p class="lead">Click a building to see its floors. Pick two rooms to get walking directions.</p>
        </div>
        <details class="cmp-when" id="cmWhen">
          <summary title="Rooms with a class at this time are highlighted on the map"><span class="cmp-live"></span>Busy rooms <b id="cmWhenLbl" class="num"></b><span class="cmp-caret">▾</span></summary>
          <div class="cmp-when-pop">
            <div class="cmp-days" role="group" aria-label="Day">${DAYS.slice(0, 5).map((d) => `<button type="button" data-day="${d}">${d}</button>`).join("")}</div>
            <div class="cmp-when-row"><input type="range" id="cmTime" min="480" max="1260" step="15" aria-label="Time of day"><b id="cmTimeLbl" class="num"></b><button type="button" class="small-btn" id="cmNow">Now</button></div>
          </div>
        </details>
      </div>
      <div class="cmp-grid">
        <div class="cmp-mapwrap">
          <svg class="cmp-svg" xmlns="${NS}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="DGIST campus map">${mapSvg()}</svg>
          <div class="cmp-ctl">
            <button type="button" data-zoom="in" aria-label="Zoom in">+</button>
            <button type="button" data-zoom="out" aria-label="Zoom out">−</button>
            <button type="button" data-zoom="fit" aria-label="Show whole campus">⤢</button>
          </div>
          <div class="cmp-floors" id="cmFloorPick" hidden></div>
          <div class="cmp-legend">
            <span><i class="cmp-acad"></i>Classes</span><span><i class="cmp-res"></i>Research</span><span><i class="cmp-dorm"></i>Housing</span><span><i class="cmp-busy-i"></i>Busy now</span>
          </div>
        </div>
        <aside class="cmp-side">
          <div class="cmp-tabs" role="tablist">
            <button type="button" role="tab" data-side="route" aria-selected="true">Directions</button>
            <button type="button" role="tab" data-side="myday" aria-selected="false">Between my classes</button>
          </div>
          <div class="cmp-route" data-pane="route">
            <div class="cmp-ft">
              <label>From <input id="cmFrom" list="cmPlaces" placeholder="E7-L21" autocomplete="off" spellcheck="false"></label>
              <button type="button" class="cmp-swap" id="cmSwap" title="Swap" aria-label="Swap from and to">⇅</button>
              <label>To <input id="cmTo" list="cmPlaces" placeholder="E4-224" autocomplete="off" spellcheck="false"></label>
            </div>
            <div class="cmp-route-opts">
              <label class="cmp-check"><input type="checkbox" id="cmStepFree"> ♿ Step-free</label>
              <button type="button" class="btn" id="cmGo">Go</button>
            </div>
            <div id="cmSteps" class="cmp-steps"><p class="small muted">Type two rooms, e.g. <b>E7-L21</b> → <b>E4-224</b>, or click a room on the floor plan.</p></div>
          </div>
          <div class="cmp-myday" id="cmMyDay" data-pane="myday" hidden></div>
        </aside>
      </div>
      <div class="cmp-floorpane">
        <div class="cmp-fp-head">
          <div class="cmp-fp-title"><b id="cmBldName"></b><span id="cmBldSub" class="small muted"></span></div>
          <div class="cmp-fp-tabs" id="cmFpTabs" role="tablist" aria-label="Floors"></div>
        </div>
        <div id="cmRouteFloors" class="cmp-route-floors" hidden></div>
        <div class="cmp-fp-scroll"><svg class="cmp-fp" id="cmFp" xmlns="${NS}"></svg></div>
        <div class="cmp-roominfo" id="cmRoomInfo" hidden></div>
        <p class="small muted cmp-note">E7 floors follow the official Consilience Hall guide; other buildings are schematic. Walking at ${WALK} m/min.</p>
      </div>
      <datalist id="cmPlaces"></datalist>`;
    st.root = root;
    st.svg = root.querySelector(".cmp-svg");
    wireMap();
    wireUi();
    st.built = true;
  }

  /* ================= pan & zoom ================= */
  function setView(v) {
    st.view = v;
    st.svg.setAttribute("viewBox", `${v.x.toFixed(2)} ${v.y.toFixed(2)} ${v.w.toFixed(2)} ${v.h.toFixed(2)}`);
    const z = st.fit ? st.fit.w / v.w : 1;
    st.svg.style.setProperty("--k", (1 / Math.pow(z, 0.82)).toFixed(4));
    st.svg.setAttribute("data-lod", z >= 3.2 ? "2" : z >= 1.7 ? "1" : "0");
  }
  function fitView() {
    const r = st.svg.getBoundingClientRect();
    const a = r.width > 0 ? r.height / r.width : VIEW_BOX.h / VIEW_BOX.w;
    const C = VIEW_BOX;
    let v;
    if (C.h / C.w > a) { const w = C.h / a; v = { x: C.x - (w - C.w) / 2, y: C.y, w, h: C.h }; }
    else { const h = C.w * a; v = { x: C.x, y: C.y - (h - C.h) / 2, w: C.w, h }; }
    st.fit = v;
    return v;
  }
  function clampView(v) {
    const minW = st.fit.w / 12, maxW = st.fit.w * 1.05;
    const w = Math.min(maxW, Math.max(minW, v.w)), h = (w * st.fit.h) / st.fit.w;
    const cx = Math.min(VIEW_BOX.x + VIEW_BOX.w, Math.max(VIEW_BOX.x, v.x + v.w / 2)), cy = Math.min(VIEW_BOX.y + VIEW_BOX.h, Math.max(VIEW_BOX.y, v.y + v.h / 2));
    return { x: cx - w / 2, y: cy - h / 2, w, h };
  }
  let anim = 0;
  function animateTo(target, ms) {
    target = clampView(target);
    const from = { ...st.view }, t0 = performance.now(), id = ++anim;
    const step = (now) => {
      if (id !== anim) return;
      const k = Math.min(1, (now - t0) / (ms || 380)), e = 1 - Math.pow(1 - k, 3);
      setView({ x: from.x + (target.x - from.x) * e, y: from.y + (target.y - from.y) * e, w: from.w + (target.w - from.w) * e, h: from.h + (target.h - from.h) * e });
      if (k < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }
  function zoomAt(px, py, factor, animated) {
    const v = st.view, w = v.w / factor, h = v.h / factor;
    const nv = { x: px - (px - v.x) / factor, y: py - (py - v.y) / factor, w, h };
    if (animated) animateTo(nv, 220); else setView(clampView(nv));
  }
  function toSvg(cx, cy) {
    const m = st.svg.getScreenCTM();
    if (!m) return [0, 0];
    const p = new DOMPoint(cx, cy).matrixTransform(m.inverse());
    return [p.x, p.y];
  }
  function focusBox(x0, y0, x1, y1, maxZoom) { // fit the box, but never zoom in closer than maxZoom
    const pad = 40, w0 = x1 - x0 + pad * 2, h0 = y1 - y0 + pad * 2;
    let w = Math.max(w0, (h0 * st.fit.w) / st.fit.h);
    if (maxZoom) w = Math.max(w, st.fit.w / maxZoom);
    const h = (w * st.fit.h) / st.fit.w;
    animateTo({ x: (x0 + x1) / 2 - w / 2, y: (y0 + y1) / 2 - h / 2, w, h });
  }
  function bldBox(id) {
    const pts = B[id] ? (B[id].round ? [[B[id].round[0], B[id].round[1]], [B[id].round[0] + B[id].round[2], B[id].round[1] + B[id].round[3]]] : B[id].polys.flat()) : PLACE[id].shape.polys ? PLACE[id].shape.polys.flat() : [PLACE[id].door];
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    return [Math.min(...xs), Math.min(...ys) - 14, Math.max(...xs), Math.max(...ys)];
  }

  function wireMap() {
    const svg = st.svg;
    const ptrs = new Map();
    let start = null, moved = false, downTarget = null;
    svg.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 && e.pointerType === "mouse") return;
      svg.setPointerCapture(e.pointerId);
      ptrs.set(e.pointerId, [e.clientX, e.clientY]);
      anim++;
      moved = false; downTarget = e.target;
      start = { view: { ...st.view }, ptrs: new Map(ptrs) };
    });
    svg.addEventListener("pointermove", (e) => {
      if (!ptrs.has(e.pointerId)) return;
      ptrs.set(e.pointerId, [e.clientX, e.clientY]);
      const r = svg.getBoundingClientRect(), s = start.view.w / r.width;
      const ids = [...ptrs.keys()];
      if (ids.length === 1) {
        const [x0, y0] = start.ptrs.get(ids[0]) || [e.clientX, e.clientY];
        const dx = e.clientX - x0, dy = e.clientY - y0;
        if (Math.abs(dx) + Math.abs(dy) > 4) moved = true;
        if (moved) { svg.classList.add("cmp-dragging"); setView(clampView({ ...start.view, x: start.view.x - dx * s, y: start.view.y - dy * s })); }
      } else if (ids.length >= 2 && start.ptrs.size >= 2) {
        moved = true;
        const [a, b] = ids.slice(0, 2), A0 = start.ptrs.get(a), B0 = start.ptrs.get(b), A1 = ptrs.get(a), B1 = ptrs.get(b);
        if (!A0 || !B0) return;
        const d0 = Math.hypot(A0[0] - B0[0], A0[1] - B0[1]), d1 = Math.hypot(A1[0] - B1[0], A1[1] - B1[1]);
        const f = d1 / Math.max(1, d0), w = start.view.w / f, h = start.view.h / f;
        const m0 = [(A0[0] + B0[0]) / 2 - r.left, (A0[1] + B0[1]) / 2 - r.top], m1 = [(A1[0] + B1[0]) / 2 - r.left, (A1[1] + B1[1]) / 2 - r.top];
        const sx = start.view.x + m0[0] * s, sy = start.view.y + m0[1] * s; // point under the fingers at start
        setView(clampView({ x: sx - m1[0] * (w / r.width), y: sy - m1[1] * (w / r.width), w, h }));
      }
    });
    const up = (e) => {
      if (!ptrs.has(e.pointerId)) return;
      ptrs.delete(e.pointerId);
      svg.classList.remove("cmp-dragging");
      if (ptrs.size) { start = { view: { ...st.view }, ptrs: new Map(ptrs) }; return; }
      if (!moved && downTarget && e.type === "pointerup") onMapClick(downTarget, e);
    };
    svg.addEventListener("pointerup", up);
    svg.addEventListener("pointercancel", up);
    svg.addEventListener("wheel", (e) => {
      e.preventDefault();
      anim++;
      const [x, y] = toSvg(e.clientX, e.clientY);
      zoomAt(x, y, Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0016)));
    }, { passive: false });
    svg.addEventListener("dblclick", (e) => { e.preventDefault(); const [x, y] = toSvg(e.clientX, e.clientY); zoomAt(x, y, 2, true); });
    st.root.querySelector(".cmp-ctl").addEventListener("click", (e) => {
      const b = e.target.closest("[data-zoom]");
      if (!b) return;
      const v = st.view, z = b.getAttribute("data-zoom");
      if (z === "fit") animateTo(st.fit);
      else zoomAt(v.x + v.w / 2, v.y + v.h / 2, z === "in" ? 1.6 : 1 / 1.6, true);
    });
    if (window.ResizeObserver) new ResizeObserver(() => {
      if (!st.svg.isConnected) return;
      const old = st.fit, cur = st.view;
      const f = fitView();
      if (!old || !cur) { setView(f); return; }
      const z = old.w / cur.w, cx = cur.x + cur.w / 2, cy = cur.y + cur.h / 2, w = f.w / z, h = f.h / z;
      setView({ x: cx - w / 2, y: cy - h / 2, w, h });
    }).observe(st.svg);
  }
  function onMapClick(target) {
    const dot = target.closest && target.closest("[data-room]");
    if (dot) { selectRoom(dot.getAttribute("data-room")); return; }
    const bt = target.closest && target.closest("[data-b]");
    if (bt) {
      const id = bt.getAttribute("data-b");
      if (B[id]) { setBuilding(id, null, true); return; }
      if (PLACE[id]) { showPlace(id); }
    }
  }

  /* ================= UI wiring ================= */
  function wireUi() {
    const R = st.root, $ = (s) => R.querySelector(s);
    R.querySelector(".cmp-days").addEventListener("click", (e) => {
      const b = e.target.closest("[data-day]"); if (!b) return;
      st.day = b.getAttribute("data-day"); refreshBusy();
    });
    $("#cmTime").addEventListener("input", (e) => { st.min = +e.target.value; refreshBusy(); });
    $("#cmNow").addEventListener("click", () => { setNow(true); refreshBusy(); });
    $("#cmGo").addEventListener("click", () => runRoute());
    const sideTab = (name) => {
      R.querySelectorAll("[data-side]").forEach((b) => b.setAttribute("aria-selected", String(b.getAttribute("data-side") === name)));
      R.querySelectorAll("[data-pane]").forEach((p) => { p.hidden = p.getAttribute("data-pane") !== name; });
    };
    st.sideTab = sideTab;
    R.querySelector(".cmp-tabs").addEventListener("click", (e) => { const b = e.target.closest("[data-side]"); if (b) sideTab(b.getAttribute("data-side")); });
    // route as soon as both rooms are picked (datalist choice or leaving the field), no extra button press needed
    [$("#cmFrom"), $("#cmTo")].forEach((i) => i.addEventListener("change", () => { if ($("#cmFrom").value.trim() && $("#cmTo").value.trim()) runRoute(); }));
    // the "Busy rooms" popover closes when clicking elsewhere
    document.addEventListener("click", (e) => { const w = $("#cmWhen"); if (w && w.open && !w.contains(e.target)) w.open = false; });
    [$("#cmFrom"), $("#cmTo")].forEach((i) => i.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); runRoute(); } }));
    $("#cmSwap").addEventListener("click", () => { const a = $("#cmFrom").value; $("#cmFrom").value = $("#cmTo").value; $("#cmTo").value = a; if (st.route) runRoute(); });
    $("#cmStepFree").checked = st.stepFree;
    $("#cmStepFree").addEventListener("change", (e) => { st.stepFree = e.target.checked; persist(); if (st.route) runRoute(); });
    $("#cmFpTabs").addEventListener("click", (e) => { const b = e.target.closest("[data-floor]"); if (b) setBuilding(st.bld, b.getAttribute("data-floor"), false); });
    $("#cmFloorPick").addEventListener("click", (e) => { const b = e.target.closest("[data-floor]"); if (b) setBuilding(st.bld, b.getAttribute("data-floor"), false); });
    $("#cmFp").addEventListener("click", (e) => { const r = e.target.closest("[data-room]"); if (r) selectRoom(r.getAttribute("data-room"), true); });
    $("#cmRoomInfo").addEventListener("click", (e) => {
      const b = e.target.closest("[data-set]"); if (!b) return;
      const which = b.getAttribute("data-set"), code = b.getAttribute("data-code");
      $(which === "from" ? "#cmFrom" : "#cmTo").value = code;
      st.sideTab && st.sideTab("route");
      const other = $(which === "from" ? "#cmTo" : "#cmFrom").value;
      if (other.trim()) runRoute(); else $(which === "from" ? "#cmTo" : "#cmFrom").focus();
    });
    $("#cmSteps").addEventListener("click", (e) => {
      const c = e.target.closest("[data-chip]"); if (!c) return;
      const [b, f] = c.getAttribute("data-chip").split("|"); setBuilding(b, f, false);
    });
    $("#cmRouteFloors").addEventListener("click", (e) => {
      const c = e.target.closest("[data-chip]"); if (!c) return;
      const [b, f] = c.getAttribute("data-chip").split("|"); setBuilding(b, f, true);
    });
    $("#cmMyDay").addEventListener("click", (e) => {
      const d = e.target.closest("[data-myday]");
      if (d) { st.myDay = d.getAttribute("data-myday"); renderMyDay(); return; }
      const leg = e.target.closest("[data-leg]");
      if (leg) { const [a, z] = leg.getAttribute("data-leg").split("|"); $("#cmFrom").value = a; $("#cmTo").value = z; st.sideTab && st.sideTab("route"); runRoute(); }
    });
  }
  function persist() {
    const R = st.root;
    lsSet({ from: R.querySelector("#cmFrom").value, to: R.querySelector("#cmTo").value, stepFree: st.stepFree, bld: st.bld, floor: st.floor });
  }
  function setNow(force) {
    const now = new Date(), d = now.getDay(), m = now.getHours() * 60 + now.getMinutes();
    if (d >= 1 && d <= 5 && m >= 480 && m <= 1260) { st.day = DAYS[d - 1]; st.min = Math.round(m / 15) * 15; }
    else if (force) { st.day = d >= 1 && d <= 5 && m > 1260 ? DAYS[Math.min(4, d)] : "Mon"; st.min = 630; if (d === 5 && m > 1260) st.day = "Mon"; }
  }

  /* ================= data from the planner ================= */
  function ingest(c, fc) {
    st.ctx = c; st.fc = fc || null; st.term = fc ? fc.term : null;
    const before = st.knownRooms.size;
    (c.data.semesters || []).forEach((s) => (s.rows || []).forEach((r) => (r.slots || []).forEach((sl) => { if (sl.room && parseRoom(sl.room)) st.knownRooms.add(parseRoom(sl.room).code); })));
    st.hours = {}; st.slots = {};
    if (fc) Object.entries(fc.rooms).forEach(([room, list]) => {
      const r = parseRoom(room); if (!r) return;
      st.knownRooms.add(r.code);
      st.slots[r.code] = list;
      st.hours[r.code] = list.reduce((s, x) => s + ((toMin(x.end) || 0) - (toMin(x.start) || 0)) / 60, 0);
    });
    if (!G || st.knownRooms.size !== before) { clearLayouts(); buildGraph(); }
    const dl = st.root.querySelector("#cmPlaces");
    const opts = [...Object.keys(ALIASES).map((k) => `<option value="${esc(k)}"></option>`),
      ...[...st.knownRooms].sort().map((r) => { const x = parseRoom(r) || {}; return `<option value="${esc(r)}">${esc(`${bName(x.b)} · ${floorShort(x.b, x.f)}${x.name ? " · " + x.name : ""}`)}</option>`; }),
      ...Object.values(e7Map).filter((r) => !r.block && !st.knownRooms.has(r.code)).map((r) => `<option value="${esc(r.code)}">${esc(`E7 · ${floorShort("E7", r.f)} · ${r.name}`)}</option>`),
      ...Object.keys(B).map((b) => `<option value="${b}">${esc(B[b].name)}</option>`),
      ...PLACE_LIST.map((p) => `<option value="${p.id}">${esc(p.name)}</option>`)];
    dl.innerHTML = opts.join("");
  }

  /* ================= busy-at ================= */
  function busyNow() {
    const out = {};
    Object.entries(st.slots).forEach(([room, list]) => {
      const hit = list.find((x) => x.day === st.day && toMin(x.start) <= st.min && st.min < toMin(x.end));
      if (hit) out[room] = hit;
    });
    return out;
  }
  function refreshBusy() {
    const R = st.root;
    R.querySelectorAll(".cmp-days [data-day]").forEach((b) => b.setAttribute("aria-pressed", String(b.getAttribute("data-day") === st.day)));
    R.querySelector("#cmTime").value = st.min;
    R.querySelector("#cmTimeLbl").textContent = fmtMin(st.min);
    const wl = R.querySelector("#cmWhenLbl"); if (wl) wl.textContent = `· ${st.day} ${fmtMin(st.min)}`;
    const busy = busyNow(), per = {};
    Object.keys(busy).forEach((r) => { const b = r.split("-")[0]; per[b] = (per[b] || 0) + 1; });
    R.querySelectorAll("#cmLabels .cmp-lbl").forEach((g) => {
      const n = per[g.getAttribute("data-b")] || 0, bz = g.querySelector(".cmp-busy");
      bz.hidden = !n; if (n) bz.querySelector("text").textContent = n;
      g.classList.toggle("cmp-has-busy", n > 0);
    });
    drawRoomDots(); drawFloor(); renderRoomInfo();
  }

  /* ================= building / floor / room selection ================= */
  function bestFloor(b) {
    const h = {};
    Object.entries(st.hours).forEach(([r, v]) => { const x = parseRoom(r); if (x && x.b === b) h[x.f] = (h[x.f] || 0) + v; });
    const best = Object.entries(h).sort((a, z) => z[1] - a[1])[0];
    return best ? best[0] : B[b].floors.includes("1") ? "1" : B[b].floors[0];
  }
  function setBuilding(b, f, zoom) {
    if (!B[b]) return;
    const changed = st.bld !== b;
    st.bld = b; st.floor = f && B[b].floors.includes(f) ? f : changed || !B[b].floors.includes(st.floor) ? bestFloor(b) : st.floor;
    if (changed) st.room = null;
    persist();
    if (zoom) { const [x0, y0, x1, y1] = bldBox(b); focusBox(x0, y0, x1, y1, 3.4); }
    renderBuildingUi(); drawRoomDots(); drawFloor(); renderRoomInfo();
    st.root.querySelectorAll("#cmLabels .cmp-lbl").forEach((g) => g.classList.toggle("cmp-sel", g.getAttribute("data-b") === b));
    st.root.querySelectorAll(".cmp-svg .cmp-b").forEach((g) => g.classList.toggle("cmp-sel", g.getAttribute("data-b") === b));
  }
  function showPlace(id) {
    const R = st.root, p = PLACE[id];
    const [x0, y0, x1, y1] = bldBox(id); focusBox(x0, y0, x1, y1, 3);
    const info = R.querySelector("#cmRoomInfo");
    info.hidden = false;
    info.innerHTML = `<div class="cmp-ri-head"><div><b>${esc(id)}</b> <span class="muted">${esc(p.name)}</span></div>
      <div class="cmp-ri-btns"><button type="button" class="small-btn" data-set="from" data-code="${esc(id)}">Route from here</button><button type="button" class="small-btn" data-set="to" data-code="${esc(id)}">Route to here</button></div></div>`;
  }
  function selectRoom(code, fromPlan) {
    const r = parseRoom(code) || e7Map[code];
    if (!r) return;
    if (st.bld !== r.b || st.floor !== r.f) { st.bld = r.b; st.floor = r.f; renderBuildingUi(); }
    st.room = r.code;
    if (!fromPlan) {
      const n = G && G.nodes["r:" + r.code];
      if (n) { const [x, y] = n.p; focusBox(x - 20, y - 20, x + 20, y + 20, 4.2); }
    }
    drawRoomDots(); drawFloor(); renderRoomInfo();
  }
  function renderBuildingUi() {
    const R = st.root, b = st.bld, bl = B[b];
    R.querySelector("#cmBldName").textContent = `${b} · ${bl.name}`;
    const roomsWithClasses = Object.keys(st.hours).filter((r) => r.startsWith(b + "-")).length;
    R.querySelector("#cmBldSub").textContent = `${bl.floors.length} floor${bl.floors.length === 1 ? "" : "s"}${roomsWithClasses ? ` · ${roomsWithClasses} room${roomsWithClasses === 1 ? "" : "s"} with classes${st.term ? " in " + st.term.label : ""}` : ""}`;
    const hoursOn = (f) => Object.entries(st.hours).reduce((s, [r, h]) => { const x = parseRoom(r); return s + (x && x.b === b && x.f === f ? h : 0); }, 0);
    const tab = (f) => `<button type="button" role="tab" data-floor="${f}" aria-selected="${f === st.floor}" class="${hoursOn(f) ? "has" : ""}">${esc(floorShort(b, f))}</button>`;
    R.querySelector("#cmFpTabs").innerHTML = bl.floors.map(tab).join("");
    const pick = R.querySelector("#cmFloorPick");
    pick.hidden = false;
    pick.innerHTML = `<b>${esc(b)}</b>` + bl.floors.slice().reverse().map(tab).join("");
  }

  /* ================= map overlays ================= */
  function svgEl(tag, attrs, parent) {
    const e = document.createElementNS(NS, tag);
    Object.entries(attrs || {}).forEach(([k, v]) => e.setAttribute(k, v));
    if (parent) parent.appendChild(e);
    return e;
  }
  function drawRoomDots() {
    const g = st.root.querySelector("#cmRoomDots");
    g.innerHTML = "";
    if (!G || !st.bld) return;
    const busy = busyNow();
    const L = layoutFloor(st.bld, st.floor);
    L.rooms.forEach((r) => {
      if (r.filler || r.block) return;
      const n = G.nodes["r:" + r.code]; if (!n) return;
      const [x, y] = n.p, hot = busy[r.code], has = st.hours[r.code];
      const wrap = svgEl("g", { class: `cmp-dot ${hot ? "hot" : ""} ${has ? "has" : ""} ${st.room === r.code ? "sel" : ""}`, "data-room": r.code, transform: `translate(${x.toFixed(1)},${y.toFixed(1)})` }, g);
      const k = svgEl("g", { class: "cmp-k" }, wrap);
      if (hot) svgEl("circle", { r: 9, class: "cmp-dot-glow" }, k);
      svgEl("circle", { r: has ? 3.6 : 2.4 }, k);
      const t = svgEl("text", { x: 5, y: 3, class: "cmp-lod2" }, k);
      t.textContent = r.code.split("-")[1] + (hot ? ` · ${hot.code}` : "");
      svgEl("title", {}, wrap).textContent = `${r.code}${r.name ? " · " + r.name : ""}${hot ? `\nNow: ${hot.code} ${hot.start}–${hot.end}` : ""}`;
    });
  }

  function drawRouteOnMap() {
    const g = st.root.querySelector("#cmRouteLayer"), pins = st.root.querySelector("#cmPins");
    g.innerHTML = ""; pins.innerHTML = "";
    const r = st.route;
    if (!r || r.error) return;
    const N = (id) => G.nodes[id];
    // split into runs: indoor (dotted) vs outdoor (solid)
    let run = [], runIn = null;
    const flush = () => {
      if (run.length > 1) {
        const d = "M" + run.map((p) => p.map((v) => v.toFixed(1)).join(",")).join("L");
        svgEl("path", { d, class: "cmp-rt-case" }, g);
        svgEl("path", { d, class: `cmp-rt ${runIn ? "cmp-rt-in" : ""}` }, g);
      }
    };
    const lastI = r.ids.length - 1;
    r.ids.forEach((id, i) => {
      const n = N(id);
      if (n.kind === "shaft") return;
      const pt = i === 0 || i === lastI ? n.p : n.pa || n.p; // rooms passed on the way sit on the corridor line
      const indoor = !!n.b && n.kind !== "doorOut";
      if (runIn === null) runIn = indoor;
      if (indoor !== runIn) { const last = run[run.length - 1]; flush(); run = last ? [last] : []; runIn = indoor; }
      run.push(pt);
    });
    // one floor-change badge per run of stairs / elevator edges
    r.edges.forEach((e, i) => {
      const vert = (x) => x && (x.kind === "stairs" || x.kind === "lift");
      if (!vert(e) || vert(r.edges[i - 1])) return;
      let j = i; while (vert(r.edges[j + 1])) j++;
      const n = N(r.ids[i]), nx = N(r.ids[j + 1]);
      if (!nx || nx.f === n.f) return;
      const up = fIndex(nx.b, nx.f) > fIndex(n.b, n.f);
      const b = svgEl("g", { class: "cmp-fbadge", transform: `translate(${n.p[0].toFixed(1)},${n.p[1].toFixed(1)})` }, pins);
      const k = svgEl("g", { class: "cmp-k" }, b);
      svgEl("rect", { x: -19, y: -26, width: 38, height: 17, rx: 8.5 }, k);
      svgEl("text", { y: -13.8 }, k).textContent = `${up ? "↑" : "↓"} ${floorShort(nx.b, nx.f)}`;
    });
    flush();
    const pin = (id, cls, txt) => {
      const n = N(id), w = svgEl("g", { class: `cmp-pin ${cls}`, transform: `translate(${n.p[0].toFixed(1)},${n.p[1].toFixed(1)})` }, pins);
      const k = svgEl("g", { class: "cmp-k" }, w);
      svgEl("path", { d: "M0,0 C-3,-6 -10,-10 -10,-17 A10,10 0 1 1 10,-17 C10,-10 3,-6 0,0Z" }, k);
      svgEl("text", { y: -13.5 }, k).textContent = txt;
    };
    pin(r.ids[0], "a", "A"); pin(r.ids[r.ids.length - 1], "b", "B");
  }

  /* ================= floor plan ================= */
  function drawFloor() {
    const R = st.root, svg = R.querySelector("#cmFp");
    if (!st.bld) return;
    const b = st.bld, f = st.floor, L = layoutFloor(b, f), bl = B[b];
    const H = 250, cy0 = 112, cy1 = 140, X = L.X;
    svg.setAttribute("viewBox", `0 0 ${L.W} ${H}`);
    svg.style.minWidth = `${Math.round(Math.max(720, L.W * 0.82))}px`;
    const busy = busyNow();
    const maxH = Math.max(1, ...Object.values(st.hours));
    const s = [];
    const lo = X(L.t0), hi = X(L.t1);
    s.push(`<rect class="fp-shell" x="${lo - 14}" y="14" width="${hi - lo + 28}" height="${H - 28}" rx="14"/>`);
    s.push(`<rect class="fp-hall" x="${lo}" y="${cy0}" width="${hi - lo}" height="${cy1 - cy0}" rx="6"/>`);
    // rooms
    L.rooms.forEach((r) => {
      const y = r.side === "n" ? 24 : cy1 + 4, h = r.side === "n" ? cy0 - 28 : H - 24 - (cy1 + 4);
      const hot = busy[r.code], hrs = st.hours[r.code] || 0;
      const heat = hrs ? 0.18 + 0.62 * Math.min(1, hrs / maxH) : 0;
      const cls = ["fp-room", r.filler ? "filler" : "", r.block ? "block" : "", hrs ? "has" : "", hot ? "hot" : "", st.room === r.code ? "sel" : "",
        st.route && !st.route.error && (st.route.ids[0] === "r:" + r.code || st.route.ids[st.route.ids.length - 1] === "r:" + r.code) ? "end" : ""].join(" ");
      const label = r.filler ? "" : r.code.includes("-") ? r.code.split("-").slice(1).join("-") : "";
      const short = label === "CAF" ? "Cafeteria" : label === "HC" ? "Health" : label;
      s.push(`<g class="${cls}" ${r.filler ? "" : `data-room="${esc(r.code)}"`} style="--heat:${heat.toFixed(2)}">
        <rect x="${r.x.toFixed(1)}" y="${y}" width="${r.w}" height="${h}" rx="7"/>
        ${short ? `<text class="fp-code" x="${(r.x + r.w / 2).toFixed(1)}" y="${y + h / 2 - (r.w >= 60 && (r.name || hot || hrs) ? 6 : -4)}">${esc(short)}</text>` : ""}
        ${!r.filler && r.w >= 60 ? `<text class="fp-sub" x="${(r.x + r.w / 2).toFixed(1)}" y="${y + h / 2 + 12}">${esc(hot ? (r.w >= 105 ? `${hot.code} → ${hot.end}` : hot.code) : hrs ? `${hrs.toFixed(1)} h/wk` : r.name.length * 5.6 > r.w ? "" : r.name)}</text>` : ""}
        ${!r.filler ? `<title>${esc(`${r.code}${r.name ? " · " + r.name : ""}${hrs ? `\n${hrs.toFixed(1)} h of classes a week` : ""}${hot ? `\nNow: ${hot.code} ${hot.title || ""} ${hot.start}–${hot.end}` : ""}`)}</title>` : ""}
      </g>`);
    });
    // corridor furniture: stairs, elevators, passages to other buildings, exits — nudged apart so labels don't overlap
    const midY = (cy0 + cy1) / 2;
    const items = [];
    (bl.stairs || []).forEach((t) => { if (inExt(b, f, t)) items.push({ x: X(t), w: 22, svg: `<g class="fp-core"><rect x="-11" y="-10" width="22" height="20" rx="4"/><path d="M-6,5 h4 v-4 h4 v-4 h4"/><title>Stairs</title></g>` }); });
    (bl.lifts || []).forEach((t) => { if (inExt(b, f, t)) items.push({ x: X(t), w: 22, svg: `<g class="fp-core lift"><rect x="-11" y="-10" width="22" height="20" rx="4"/><path d="M-4,-2 l4,-4 l4,4 M-4,2 l4,4 l4,-4"/><title>Elevator</title></g>` }); });
    LINKS.forEach(([b1, f1, t1, b2, f2, t2]) => {
      let t, o, of;
      if (b1 === b && f1 === f) { t = t1; o = b2; of = f2; } else if (b2 === b && f2 === f) { t = t2; o = b1; of = f1; } else return;
      const label = `${o} ${floorShort(o, of)}`, w = 16 + label.length * 6.6;
      items.push({ x: X(t), w, svg: `<g class="fp-link" data-goto-floor="${o}|${of}"><rect x="${-w / 2}" y="-9" width="${w}" height="18" rx="9"/><text y="4">${esc(label)}</text><title>Passage to ${esc(bName(o))}, ${esc(floorLabel(o, of))}</title></g>` });
    });
    DOORS.forEach(([db, df, t, , , label]) => { if (db === b && df === f) items.push({ x: X(t), w: 46, svg: `<g class="fp-door"><rect x="-23" y="-9" width="46" height="18" rx="9"/><text y="4">EXIT</text><title>${esc(label)}</title></g>` }); });
    items.sort((a, z) => a.x - z.x);
    for (let i = 1; i < items.length; i++) { const p = items[i - 1], q = items[i], min = p.x + p.w / 2 + q.w / 2 + 4; if (q.x < min) q.x = min; }
    for (let i = items.length - 1; i >= 0; i--) { const q = items[i], max = i === items.length - 1 ? hi + 10 - q.w / 2 : items[i + 1].x - items[i + 1].w / 2 - q.w / 2 - 4; if (q.x > max) q.x = max; }
    items.forEach((it) => s.push(`<g transform="translate(${it.x.toFixed(1)},${midY})">${it.svg}</g>`));
    // ends
    const endName = (t) => {
      if (b === "E7") return t <= L.t0 + 0.01 ? "← E1 (south)" : "north →";
      if (b === "E1") return t <= 0.01 ? "← west" : "E7 →";
      if (/^E[2-6]$/.test(b)) return t <= 0.01 ? "← west side" : "E7 spine →";
      return "";
    };
    s.push(`<text class="fp-end" x="${lo - 6}" y="${H - 2}" text-anchor="start">${esc(endName(L.t0))}</text><text class="fp-end" x="${hi + 6}" y="${H - 2}" text-anchor="end">${esc(endName(L.t1))}</text>`);
    // route on this floor
    const r = st.route;
    if (r && !r.error) {
      const runs = []; let cur = null;
      r.ids.forEach((id) => {
        const n = G.nodes[id];
        if (n.b === b && n.f === f && n.t != null) { if (!cur) { cur = []; runs.push(cur); } cur.push(n); } else cur = null;
      });
      const startId = r.ids[0], endId = r.ids[r.ids.length - 1];
      runs.forEach((run) => {
        const pts = [];
        const doorY = (n) => { const rm = L.byCode[n.code]; return rm && rm.side === "s" ? cy1 + 12 : cy0 - 12; };
        run.forEach((n, i) => {
          const x = X(n.t);
          const isEnd = n.kind === "room" && ((i === 0 && "r:" + n.code === startId) || (i === run.length - 1 && "r:" + n.code === endId));
          if (isEnd && i === 0) pts.push([x, doorY(n)], [x, midY]);
          else if (isEnd) pts.push([x, midY], [x, doorY(n)]);
          else pts.push([x, midY]);
        });
        if (pts.length < 2) return;
        const d = "M" + dedupe(pts).map((p) => p.map((v) => v.toFixed(1)).join(",")).join("L");
        s.push(`<path class="fp-rt-case" d="${d}"/><path class="fp-rt" d="${d}"/>`);
        run.forEach((n, i) => {
          if (i === 0 || i === run.length - 1) {
            const x = X(n.t), y = n.kind === "room" && ("r:" + n.code === startId || "r:" + n.code === endId) ? doorY(n) : midY;
            s.push(`<circle class="fp-rt-dot ${"r:" + n.code === startId && i === 0 ? "a" : "r:" + n.code === endId ? "b" : ""}" cx="${x.toFixed(1)}" cy="${y}" r="5.5"/>`);
          }
        });
      });
    }
    svg.innerHTML = s.join("");
    svg.querySelectorAll("[data-goto-floor]").forEach((el) => el.addEventListener("click", () => { const [ob, of] = el.getAttribute("data-goto-floor").split("|"); setBuilding(ob, of, true); }));
    R.querySelectorAll("#cmFpTabs [data-floor], #cmFloorPick [data-floor]").forEach((x) => x.setAttribute("aria-selected", String(x.getAttribute("data-floor") === f)));
    // scroll the selected room / route into view on wide plans
    const wrap = R.querySelector(".cmp-fp-scroll");
    const target = st.room && L.byCode[st.room];
    if (target && wrap.scrollWidth > wrap.clientWidth) wrap.scrollLeft = Math.max(0, (target.x / L.W) * wrap.scrollWidth - wrap.clientWidth / 2);
  }
  const dedupe = (pts) => pts.filter((p, i) => !i || p[0] !== pts[i - 1][0] || p[1] !== pts[i - 1][1]);

  function renderRoomInfo() {
    const R = st.root, box = R.querySelector("#cmRoomInfo");
    const code = st.room;
    if (!code) { box.hidden = true; return; }
    const r = (layoutFloor(st.bld, st.floor).byCode[code]) || parseRoom(code) || {};
    const list = st.slots[code] || [];
    const days = DAYS.filter((d) => list.some((x) => x.day === d));
    const hrs = st.hours[code] || 0;
    box.hidden = false;
    box.innerHTML = `<div class="cmp-ri-head">
        <div><b>${esc(code)}</b> <span class="muted">${esc([r.name, bName(r.b), floorLabel(r.b, r.f)].filter(Boolean).join(" · "))}</span>
        ${hrs ? `<span class="badge">${hrs.toFixed(1)} h/wk${st.term ? " · " + esc(st.term.label) : ""}</span>` : ""}</div>
        ${r.block ? "" : `<div class="cmp-ri-btns"><button type="button" class="small-btn" data-set="from" data-code="${esc(code)}">Route from here</button><button type="button" class="small-btn" data-set="to" data-code="${esc(code)}">Route to here</button></div>`}
      </div>
      ${list.length ? `<div class="cmp-ri-week">${days.map((d) => `<div class="${d === st.day ? "today" : ""}"><b>${d}</b>${list.filter((x) => x.day === d).map((x) =>
        `<span class="${x.status !== "confirmed" ? "dim" : ""} ${x.day === st.day && toMin(x.start) <= st.min && st.min < toMin(x.end) ? "now" : ""}" title="${esc(`${x.code} §${x.sec} ${x.title || ""}\n${x.instructor || ""}\n${x.status} ${Math.round((x.prob || 0) * 100)}%`)}"><strong>${esc(x.code)}</strong> ${esc(x.start)}–${esc(x.end)}</span>`).join("")}</div>`).join("")}</div>`
        : `<p class="small muted">${r.block ? "Offices / club rooms." : "No classes predicted here this term."}</p>`}`;
  }

  /* ================= route UI ================= */
  function runRoute(silentZoom) {
    const R = st.root;
    const from = R.querySelector("#cmFrom").value, to = R.querySelector("#cmTo").value;
    persist();
    if (!from.trim() || !to.trim()) { R.querySelector("#cmSteps").innerHTML = `<p class="small bad">Enter both a start and a destination.</p>`; return; }
    st.route = computeRoute(from, to);
    renderSteps();
    drawRouteOnMap();
    if (!st.route.error) {
      const s0 = st.route.ids.map((id) => G.nodes[id]).find((n) => n.b && n.f);
      if (s0) { st.bld = s0.b; st.floor = s0.f; st.room = st.route.from.room || null; renderBuildingUi(); }
      drawRoomDots(); drawFloor(); renderRoomInfo();
      if (!silentZoom) {
        const xs = st.route.ids.map((id) => G.nodes[id].p[0]), ys = st.route.ids.map((id) => G.nodes[id].p[1]);
        focusBox(Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys), 2.4);
      }
    } else drawFloor();
  }
  function renderSteps() {
    const R = st.root, r = st.route, box = R.querySelector("#cmSteps"), chips = R.querySelector("#cmRouteFloors");
    if (!r) { box.innerHTML = ""; chips.hidden = true; return; }
    if (r.error) { box.innerHTML = `<p class="small bad">${esc(r.error)}</p>`; chips.hidden = true; return; }
    const badges = [r.outdoor < 1 ? `<span class="cmp-tag ok">☂ indoors all the way</span>` : `<span class="cmp-tag">🌳 ${Math.round(r.outdoor / 10) * 10} m outside</span>`,
      st.stepFree ? `<span class="cmp-tag">♿ step-free</span>` : ""].join("");
    box.innerHTML = `<div class="cmp-sum"><b>${r.mins} min</b><span>${Math.round(r.walkM / 10) * 10} m walk</span>${badges}</div>
      <ol class="cmp-steplist">${r.steps.map((s) => `<li><span class="cmp-si">${s.icon}</span><span>${s.text}</span>${s.chip ? `<button type="button" class="cmp-chip" data-chip="${esc(s.b)}|${esc(s.f)}" title="Show this floor">${esc(s.chip)}</button>` : ""}</li>`).join("")}</ol>`;
    // floors the route uses, in order
    const seq = [];
    r.ids.forEach((id) => { const n = G.nodes[id]; if (n.b && n.f) { const k = `${n.b}|${n.f}`; if (seq[seq.length - 1] !== k) seq.push(k); } });
    chips.hidden = seq.length < 1;
    chips.innerHTML = `<span class="small muted">Route floors:</span>` + seq.map((k, i) => { const [b, f] = k.split("|"); return `${i ? `<span class="cmp-arrow">→</span>` : ""}<button type="button" class="cmp-chip" data-chip="${esc(k)}">${esc(b)} · ${esc(floorShort(b, f))}</button>`; }).join("");
  }

  /* ================= my day ================= */
  function planPicks() {
    if (!st.plan) return [];
    let state = {};
    try { state = JSON.parse(localStorage.getItem("dgistPlanner.v1") || "{}") || {}; } catch (e) { /* ignore */ }
    const removed = new Set(state.removed || []), secs = state.sections || {};
    return st.plan.picks.filter((p) => !removed.has(p.code)).map((p) => {
      const all = (p.pred && p.pred.sections) || [];
      const chosen = secs[p.code] != null ? all.find((s) => s.sec === secs[p.code]) : null;
      return { code: p.code, section: chosen || p.section || null };
    }).filter((p) => p.section);
  }
  function renderMyDay() {
    const box = st.root && st.root.querySelector("#cmMyDay");
    if (!box) return;
    const picks = planPicks();
    const byDay = {};
    picks.forEach((p) => p.section.slots.forEach((sl) => { if (sl.room) (byDay[sl.day] = byDay[sl.day] || []).push({ code: p.code, ...sl }); }));
    Object.values(byDay).forEach((l) => l.sort((a, z) => toMin(a.start) - toMin(z.start)));
    const days = DAYS.filter((d) => byDay[d]);
    if (!days.length) {
      box.innerHTML = `<h3>Between my classes</h3><p class="small muted">Pick courses in <a href="#plan" data-goto="plan">Next term plan</a> to see how long the walk between them takes.</p>`;
      return;
    }
    if (!st.myDay || !byDay[st.myDay]) st.myDay = days[0];
    const list = byDay[st.myDay];
    const legs = [];
    for (let i = 0; i + 1 < list.length; i++) {
      const a = list[i], z = list[i + 1];
      const gap = toMin(z.start) - toMin(a.end);
      let mins = null;
      if (a.room !== z.room && G) { const r = computeRouteQuiet(a.room, z.room); mins = r ? r.mins : null; }
      legs.push({ a, z, gap, mins });
    }
    box.innerHTML = `<h3>Between my classes <span>${esc(st.planTerm ? st.planTerm.label : "")} plan</span></h3>
      <div class="cmp-days cmp-days-sm">${days.map((d) => `<button type="button" data-myday="${d}" aria-pressed="${d === st.myDay}">${d}<small>${byDay[d].length}</small></button>`).join("")}</div>
      <ol class="cmp-legs">${list.map((x, i) => {
        const leg = legs[i];
        return `<li class="cmp-class"><span class="num">${esc(x.start)}</span><b>${esc(x.code)}</b><span class="room-tag">${esc(x.room)}</span></li>` + (leg ? (leg.a.room === leg.z.room
          ? `<li class="cmp-leg same"><span>same room · ${fmtGap(leg.gap)} break</span></li>`
          : `<li class="cmp-leg ${leg.mins != null && leg.mins > leg.gap ? "tight" : ""}"><button type="button" data-leg="${esc(leg.a.room)}|${esc(leg.z.room)}">🚶 ${leg.mins != null ? `${leg.mins} min walk` : "route"} · ${fmtGap(leg.gap)} break${leg.mins != null && leg.mins > leg.gap ? " ⚠" : ""} <span>show →</span></button></li>`) : "");
      }).join("")}</ol>`;
  }
  const quietCache = {};
  function computeRouteQuiet(a, z) {
    const k = `${a}|${z}|${st.stepFree}`;
    if (k in quietCache) return quietCache[k];
    const ra = parseRoom(a), rz = parseRoom(z);
    if (!ra || !rz) return (quietCache[k] = null);
    const r = computeRoute(a, z);
    return (quietCache[k] = r.error ? null : r);
  }

  /* ================= public ================= */
  function mount(host, c, fc) {
    if (!host || !c) return;
    if (!st.built) build();
    host.innerHTML = "";
    host.appendChild(st.root);
    ingest(c, fc);
    if (!st.view) {
      const sv = lsGet();
      setNow(true);
      requestAnimationFrame(() => {
        setView(fitView());
        if (sv.from) st.root.querySelector("#cmFrom").value = sv.from;
        if (sv.to) st.root.querySelector("#cmTo").value = sv.to;
        setBuilding(B[sv.bld] ? sv.bld : "E7", sv.floor || null, false);
        refreshBusy();
        renderMyDay();
        if (sv.from && sv.to) runRoute(true);
      });
    } else {
      renderBuildingUi(); refreshBusy(); renderMyDay(); renderRoomInfo();
      if (st.route && !st.route.error) runRoute(true);
    }
  }
  function focusRoom(code) {
    if (!st.built) return;
    const r = parseRoom(code);
    if (!r) return;
    if (!G || !G.nodes["r:" + r.code]) { st.extraRooms.add(r.code); clearLayouts(); buildGraph(); }
    st.root.scrollIntoView({ behavior: "smooth", block: "start" });
    selectRoom(r.code);
  }

  // room tags anywhere in the app (plan table, course popovers, forecast cards) open the map
  document.addEventListener("click", (e) => {
    const t = e.target.closest && e.target.closest("[data-cmp-room], .room-tag");
    if (!t || (st.root && st.root.contains(t) && !t.hasAttribute("data-cmp-room"))) return;
    const code = t.getAttribute("data-cmp-room") || t.textContent.trim();
    if (!parseRoom(code)) return;
    e.preventDefault();
    const S = window.PlannerShared;
    if (S && S.show && document.body.getAttribute("data-tab") !== "rooms") S.show("rooms");
    setTimeout(() => focusRoom(code), 60);
  });

  window.CampusMap = { mount, focusRoom, route: (a, z) => { if (!G) buildGraph(); return computeRoute(a, z); }, parseRoom, _st: st };
})();
