const test = require("node:test");
const assert = require("node:assert/strict");
const P = require("../engine.js");
const data = require("../../data/data.json");

const cat = P.buildCatalog(data, data.semesters);
const CSE = "Computer Science and Engineering";
const profile = (o) => ({ cohort: 2025, semestersDone: 2, track: CSE, track2: "", track2Mode: "none", maxCredits: 18, ...o });
const noExtra = { ugrp: 0, urp: 0, thesis: 0, intern: 0, startup: 0, basicOther: 0, advOther: 0 };
const FIRST_YEAR = ["BS102a", "BS101", "BS103a", "BS104a", "BS118", "BS113", "BS116", "BS115", "BE101a",
  "HSS109a", "HSS118", "HSS119", "HSS120", "GC101", "GC102", "BS105a", "BS106a"];
const term = (year, season) => ({ year, season, id: P.semId(year, season), key: P.semKey(year, season), label: P.semLabel(year, season) });
const S2027 = term(2027, "spring");

test("prereq parsing: MECH312 is AND of OR-groups", () => {
  assert.deepEqual(cat.courses.MECH312.prereq, [["BE205", "BE206", "MECH313"], ["MECH309"]]);
});

test("prereq parsing: PHY304 is a single OR group", () => {
  const p = cat.courses.PHY304.prereq;
  assert.equal(p.length, 1);
  assert.ok(p[0].length >= 2, JSON.stringify(p));
});

test("parseSheetRows matches build_data for prereqs", () => {
  const rows = [["x"], ["Course Number", "Prerequisite Course", "Credit"],
    ["MECH312", "(BE205) a 또는 (BE206) b 또는 (MECH313) c, (MECH309) d", "3"]];
  assert.deepEqual(P.parseSheetRows(rows)[0].prereq, [["BE205", "BE206", "MECH313"], ["MECH309"]]);
});

test("equivalence: LS305 satisfies BR201, BS203 satisfies BS203a", () => {
  assert.ok(P.makeHas(cat, new Set(["LS305"]))("BR201"));
  assert.ok(P.makeHas(cat, new Set(["BS203"]))("BS203a"));
  assert.ok(!P.makeHas(cat, new Set(["BS203"]))("BS201b"));
});

test("evaluate: fresh CSE student has 0 credits and nothing met", () => {
  const ev = P.evaluate(data, cat, profile({ semestersDone: 0 }), new Set(), noExtra);
  assert.equal(ev.totals.total, 0);
  assert.ok(ev.needs.length > 0);
  assert.ok(ev.needs.every((n) => !n.met));
  assert.equal(ev.graduated, false);
});

test("evaluate: 7 CSE major courses meet the CSE major needs", () => {
  const major = data.tracks[CSE].major.all;
  assert.equal(major.length, 7);
  const ev = P.evaluate(data, cat, profile(), new Set(major), noExtra);
  const core = ev.needs.filter((n) => n.track === CSE && n.core);
  assert.equal(core.length, 7);
  assert.ok(core.every((n) => n.met));
  assert.equal(ev.totals.t1, 21);
});

test("planTerm: CSE 2025, after 1st year, 2027 Spring", () => {
  const done = new Set(FIRST_YEAR);
  const has = P.makeHas(cat, done);
  const r = P.planTerm(data, cat, profile(), done, noExtra, S2027, {});
  const codes = r.picks.map((p) => p.code);
  assert.ok(r.picks.length > 0);
  assert.ok(r.credits <= 18, `credits ${r.credits}`);
  assert.equal(r.credits, r.picks.reduce((s, p) => s + p.c.credits, 0));
  for (let i = 0; i < r.picks.length; i++)
    for (let j = i + 1; j < r.picks.length; j++) {
      const a = r.picks[i].section, b = r.picks[j].section;
      if (a && b) assert.ok(!P.slotsConflict(a.slots, b.slots), `${r.picks[i].code} vs ${r.picks[j].code}`);
    }
  for (const p of r.picks) assert.ok((p.c.prereq || []).every((g) => g.some(has)), `${p.code} prereqs`);
  assert.ok(codes.includes("CSE203"), `CSE203 not in ${codes}`);
  // known bugs
  assert.ok(!codes.includes("BS114"), "Intro Bio must not be recommended after Gen Bio I");
  for (const p of r.picks) assert.notEqual(p.pred.status, "unlikely", `${p.code} is unlikely`);
  assert.ok(codes.includes("BS203a") || cat.courses.BS203a.offerings["2026-spring"] === undefined, "Linear Algebra");
});

test("predictOffering: CSE202 only in Fall table -> unlikely in 2027 Spring", () => {
  const p = P.predictOffering(cat, "CSE202", S2027);
  assert.equal(p.status, "unlikely");
  assert.equal(P.predictOffering(cat, "CSE202", term(2027, "fall")).status, "likely");
  assert.equal(P.predictOffering(cat, "CSE202", term(2026, "fall")).status, "confirmed");
});

test("planTerm: unlikely courses go to unlikely[], opts.force puts them back", () => {
  const done = new Set(FIRST_YEAR);
  const r = P.planTerm(data, cat, profile(), done, noExtra, S2027, {});
  assert.ok(!r.picks.some((p) => p.code === "CSE201"));
  assert.ok(r.unlikely.some((u) => u.code === "CSE201"));
  const f = P.planTerm(data, cat, profile(), done, noExtra, S2027, { force: ["CSE201"] });
  assert.ok(f.picks.some((p) => p.code === "CSE201"));
});

test("planTerm: UGRP not suggested once 6 cr are entered manually", () => {
  const r = P.planTerm(data, cat, profile({ semestersDone: 4 }), new Set(FIRST_YEAR), { ...noExtra, ugrp: 6 }, S2027, { grade: 3 });
  assert.ok(!r.picks.some((p) => p.bucket === "ugrp"));
  assert.ok(!r.eligible.some((p) => p.bucket === "ugrp"));
});

test("predictOffering: curriculum-only EE302 follows the curriculum guide, never SM sections", () => {
  const p = P.predictOffering(cat, "EE302", S2027);
  assert.equal(p.status, "possible");
  assert.deepEqual(p.sections, []);
  assert.ok(!cat.courses.SM303 && !cat.courses.SM203a, "Semiconductor-dept codes are not in the catalog");
  assert.equal(P.predictOffering(cat, "EE302", term(2027, "fall")).status, "unlikely");
});

for (const track of Object.keys(data.tracks)) {
  test(`roadmap: ${track} graduates within 8 terms from scratch`, () => {
    const r = P.roadmap(data, cat, profile({ semestersDone: 0, track }), new Set(), noExtra, term(2026, "spring"), 8);
    const miss = r.final.credits.filter((c) => !c.met).map((c) => `${c.id} ${c.have}/${c.need}`)
      .concat(r.final.needs.filter((n) => !n.met).map((n) => n.label));
    assert.ok(r.final.graduated, miss.join("; "));
    assert.ok(r.terms.length <= 8);
    const seen = new Set();
    for (const t of r.terms) {
      assert.ok(t.credits <= 18);
      for (const p of t.picks) { assert.ok(!seen.has(p.code), `${p.code} twice`); seen.add(p.code); }
    }
  });
}

test("AI Basics: CSE204 counts as basic engineering for 2024, track for 2025", () => {
  const e24 = P.evaluate(data, cat, profile({ cohort: 2024 }), new Set(["CSE204"]), noExtra);
  assert.equal(e24.totals.beng, 3); assert.equal(e24.totals.t1, 0);
  const e25 = P.evaluate(data, cat, profile(), new Set(["CSE204"]), noExtra);
  assert.equal(e25.totals.beng, 0); assert.equal(e25.totals.t1, 3);
});

test("roadmap: 2024 cohort CSE graduates within 8 terms", () => {
  const r = P.roadmap(data, cat, profile({ cohort: 2024, semestersDone: 0 }), new Set(), noExtra, term(2026, "spring"), 8);
  assert.ok(r.final.graduated, r.final.credits.filter((c) => !c.met).map((c) => `${c.id} ${c.have}/${c.need}`).join("; "));
});

test("roomForecast: 2027 Spring rooms from predicted sections", () => {
  const f = P.roomForecast(cat, S2027);
  const all = Object.values(f.rooms).flat();
  assert.ok(all.length > 50);
  const ds = (f.rooms["E7-242"] || []).filter((e) => e.code === "CSE203");
  assert.ok(ds.length >= 1, "CSE203 in E7-242");
  assert.ok(all.every((e) => e.status === "likely" || e.status === "possible"));
  assert.ok(!all.some((e) => e.code === "CSE202"), "fall-only course not in spring forecast");
  assert.ok(f.unplaced.some((u) => u.code === "EE302"));
  for (const l of Object.values(f.rooms))
    for (let i = 1; i < l.length; i++) assert.ok(P.DAYS.indexOf(l[i - 1].day) <= P.DAYS.indexOf(l[i].day));
});

test("regularity: CSE203 room/time", () => {
  const r = P.regularity(cat, "CSE203");
  assert.equal(r.terms, 1);
  assert.equal(r.room, "E7-242");
});

test("intake: spring (Korean) vs fall (international) semester -> term mapping", () => {
  const kr = profile({ cohort: 2025, intake: "spring", semestersDone: 2 });
  const intl = profile({ cohort: 2025, intake: "fall", semestersDone: 2 });
  assert.equal(P.semesterTerm(kr, 1).id, "2025-spring");
  assert.equal(P.semesterTerm(kr, 2).id, "2025-fall");
  assert.equal(P.nextTermFor(kr).id, "2026-spring");
  assert.equal(P.semesterTerm(intl, 1).id, "2025-fall");
  assert.equal(P.semesterTerm(intl, 2).id, "2026-spring");
  assert.equal(P.nextTermFor(intl).id, "2026-fall");
  assert.equal(P.nextTermFor(profile({ semestersDone: 2 })).id, "2026-spring", "default intake = spring");
  assert.deepEqual(P.semesterIndexOf(intl, term(2026, "spring")), { index: 2, grade: 1, half: 2, guide: "1-2" });
  assert.equal(P.semesterIndexOf(kr, term(2026, "spring")).guide, "2-1");
  assert.equal(P.semesterIndexOf(intl, term(2027, "spring")).guide, "2-2");
  assert.equal(P.semesterIndexOf(intl, term(2025, "spring")).guide, null);
  assert.equal(P.guideIndex("2-1"), 3);
});

test("intake: fall-intake roadmap from scratch still graduates", () => {
  const p = profile({ cohort: 2025, intake: "fall", semestersDone: 0 });
  const start = P.nextTermFor(p);
  assert.equal(start.id, "2025-fall");
  const r = P.roadmap(data, cat, p, new Set(), noExtra, start, 8);
  assert.equal(r.terms[0].term.id, "2025-fall");
  assert.ok(r.final.graduated, r.final.credits.filter((c) => !c.met).map((c) => `${c.id} ${c.have}/${c.need}`).join("; "));
});
