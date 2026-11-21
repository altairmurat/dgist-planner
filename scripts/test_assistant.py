"""Offline tests for the AI assistant backend (bus #161): Gemini model fall-through on 429, error logging,
robust parsing (no 500s) and the 5-minute answer cache. httpx is stubbed; no key and no network needed.

Run: uv run --with 'httpx[http2]' --with brotli --with cryptography python3 -m unittest scripts/test_assistant.py
"""
import io, json, os, sys, unittest
from contextlib import redirect_stderr
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import portal_server as ps  # noqa: E402
import httpx  # noqa: E402

KEY = "test-key-do-not-log"
SECRET_Q = "my-private-question-42"


class Resp:
    def __init__(self, status, payload=None, text=None):
        self.status_code = status
        self._payload, self._text = payload, text

    def json(self):
        if self._text is not None:
            return json.loads(self._text)
        return self._payload


def ok(answer):
    """A Gemini 200 whose model text is `answer` (dict -> JSON, str -> as is)."""
    text = answer if isinstance(answer, str) else json.dumps(answer)
    return Resp(200, {"candidates": [{"content": {"parts": [{"text": text}]}, "finishReason": "STOP"}]})


class FakeHttpx:
    """Replaces httpx.post: answers per model from a script; records the models asked."""
    def __init__(self, script):
        self.script, self.calls = script, []

    def __call__(self, url, headers=None, json=None, timeout=None):
        model = url.split("/models/")[1].split(":")[0]
        self.calls.append(model)
        r = self.script(model, len(self.calls))
        if isinstance(r, Exception):
            raise r
        return r


def body(q="Which AI courses next term?", **ctx):
    return {"messages": [{"role": "user", "content": q}], "context": ctx or {"profile": {"track": "Computer Science and Engineering"}}}


class AssistantBase(unittest.TestCase):
    def setUp(self):
        ps._assist_cache.clear()
        ps.assist_hits.clear()
        ps._assist.update(system="CATALOG", codes={"CSE201", "CSE204"}, tracks={"Electronics Engineering"}, equiv={"BE201": {"CSE204"}, "CSE204": {"BE201"}})
        ps._assist.pop("last_good_model", None)
        os.environ.pop("GEMINI_MODEL", None)
        self.patches = [mock.patch.object(ps, "_env_key", lambda name, f: KEY if name == "GEMINI_API_KEY" else "")]
        for p in self.patches:
            p.start()
        self.err = io.StringIO()

    def tearDown(self):
        for p in self.patches:
            p.stop()

    def ask(self, script, b=None, ip="1.2.3.4"):
        fake = FakeHttpx(script)
        with mock.patch.object(httpx, "post", fake), redirect_stderr(self.err):
            try:
                return ps.api_assistant(b if b is not None else body(), ip), fake
            except ps.ApiError as e:
                return e, fake

    def log(self):
        return self.err.getvalue()


class FallThrough(AssistantBase):
    def test_429_on_first_two_models_then_third_answers(self):
        good = {"reply": "Take CSE204", "actions": [{"type": "add", "code": "CSE204", "field": "none", "value": ""}]}
        out, fake = self.ask(lambda m, n: Resp(429) if n <= 2 else ok(good))
        self.assertEqual(out, {"reply": "Take CSE204", "actions": [{"type": "add", "code": "CSE204"}]})
        self.assertEqual(fake.calls, ps.GEMINI_MODELS[:3])
        self.assertIn(f"model={ps.GEMINI_MODELS[0]} status=429", self.log())

    def test_all_models_429_returns_429(self):
        out, fake = self.ask(lambda m, n: Resp(429))
        self.assertIsInstance(out, ps.ApiError)
        self.assertEqual(out.status, 429)
        self.assertEqual(fake.calls, ps.GEMINI_MODELS)  # every model was tried, not just the first

    def test_quota_mixed_with_retired_models_is_still_429(self):
        out, _ = self.ask(lambda m, n: Resp(404) if n % 2 else Resp(429))
        self.assertEqual(out.status, 429)

    def test_all_overloaded_or_unreachable_is_503(self):
        out, fake = self.ask(lambda m, n: httpx.ConnectError("down") if n % 2 else Resp(503))
        self.assertEqual(out.status, 503)
        self.assertEqual(len(fake.calls), len(ps.GEMINI_MODELS))
        self.assertIn("error=ConnectError", self.log())

    def test_bad_key_stops_the_chain(self):
        out, fake = self.ask(lambda m, n: Resp(403))
        self.assertEqual(out.status, 503)
        self.assertEqual(len(fake.calls), 1)

    def test_model_that_answered_goes_first_next_time(self):
        good = {"reply": "ok", "actions": []}
        self.ask(lambda m, n: Resp(429) if n <= 2 else ok(good))
        _, fake = self.ask(lambda m, n: ok(good), b=body("another question"))
        self.assertEqual(fake.calls, [ps.GEMINI_MODELS[2]], "sticky model skips the exhausted ones")

    def test_completed_equivalents_are_sent(self):
        b = body("what next?", done=["BE201"], profile={"cohort": 2025})
        captured = {}
        def script(m, n):
            return ok({"reply": "ok", "actions": []})
        fake = FakeHttpx(script)
        orig = fake.__call__
        def spy(url, **kw):
            captured["body"] = kw.get("json")
            return orig(url, **kw)
        with mock.patch.object(httpx, "post", spy), redirect_stderr(self.err):
            ps.api_assistant(b, "1.2.3.9")
        text = captured["body"]["contents"][-1]["parts"][0]["text"]
        self.assertIn('"completed_equivalents": ["CSE204"]', text)

    def test_fast_lite_models_lead_the_chain(self):
        # measured: lite models answer in 2-3 s and are rarely overloaded; big flash models are fallbacks
        self.assertEqual(ps.GEMINI_MODELS[:2], ["gemini-3.1-flash-lite", "gemini-flash-lite-latest"])
        self.assertLessEqual(ps.GEMINI_TIMEOUT * 3, ps.GEMINI_DEADLINE)


class NoServerErrors(AssistantBase):
    """Inputs and model outputs that used to raise inside api_assistant (-> HTTP 500)."""
    def test_model_returns_a_json_list(self):
        out, _ = self.ask(lambda m, n: ok('["CSE201", "CSE204"]'))
        self.assertEqual(out["actions"], [])
        self.assertIn("CSE204", out["reply"])

    def test_model_returns_a_json_string(self):
        out, _ = self.ask(lambda m, n: ok('"just text"'))
        self.assertEqual(out, {"reply": "just text", "actions": []})

    def test_actions_with_plain_strings_are_dropped(self):
        out, _ = self.ask(lambda m, n: ok({"reply": "ok", "actions": ["CSE201", {"type": "add", "code": "CSE201"}, 7]}))
        self.assertEqual(out["actions"], [{"type": "add", "code": "CSE201"}])

    def test_200_with_non_json_body(self):
        out, _ = self.ask(lambda m, n: Resp(200, text="<html>oops</html>"))
        self.assertEqual(out.status, 503)
        self.assertIn("bad-response", self.log())

    def test_candidates_not_a_list_of_objects(self):
        out, _ = self.ask(lambda m, n: Resp(200, {"candidates": ["x"]}))
        self.assertEqual(out["reply"][:5], "Sorry")

    def test_safety_block(self):
        out, _ = self.ask(lambda m, n: Resp(200, {"candidates": [{"finishReason": "SAFETY"}]}))
        self.assertEqual(out["actions"], [])

    def test_body_and_context_of_the_wrong_type(self):
        out, _ = self.ask(lambda m, n: ok({"reply": "x", "actions": []}), b=["not", "an", "object"])
        self.assertEqual(out.status, 400)
        weird = {"messages": "nope", "context": []}
        out, _ = self.ask(lambda m, n: ok({"reply": "x", "actions": []}), b=weird)
        self.assertEqual(out.status, 400)
        weird = {"messages": [{"role": "user", "content": "hi"}], "context": {"profile": ["a"], "done": 5, "plan": "CSE201"}}
        out, _ = self.ask(lambda m, n: ok({"reply": "fine", "actions": []}), b=weird)
        self.assertEqual(out["reply"], "fine")

    def test_unexpected_exception_becomes_logged_503(self):
        with mock.patch.object(ps, "_parse_answer", side_effect=KeyError("boom")):
            out, _ = self.ask(lambda m, n: ok({"reply": "x", "actions": []}))
        self.assertEqual(out.status, 503)
        self.assertIn(f"assistant crash error=KeyError model={ps.GEMINI_MODELS[0]}", self.log())


class Cache(AssistantBase):
    def test_identical_question_is_answered_from_cache(self):
        script = lambda m, n: ok({"reply": f"answer {n}", "actions": []})
        a, f1 = self.ask(script)
        b, f2 = self.ask(script)
        self.assertEqual(a, b)
        self.assertEqual(len(f2.calls), 0)

    def test_different_question_or_context_is_not_cached(self):
        script = lambda m, n: ok({"reply": "x", "actions": []})
        self.ask(script)
        _, f = self.ask(script, b=body("Something else"))
        self.assertEqual(len(f.calls), 1)
        _, f = self.ask(script, b=body(profile={"track": "Physics"}))
        self.assertEqual(len(f.calls), 1)

    def test_entries_expire_after_five_minutes(self):
        script = lambda m, n: ok({"reply": "x", "actions": []})
        t0 = 1_000_000.0
        with mock.patch.object(ps.time, "time", return_value=t0):
            self.ask(script)
        with mock.patch.object(ps.time, "time", return_value=t0 + ps.ASSIST_CACHE_TTL + 1):
            _, f = self.ask(script)
        self.assertEqual(len(f.calls), 1)

    def test_errors_are_not_cached(self):
        self.ask(lambda m, n: Resp(429))
        _, f = self.ask(lambda m, n: ok({"reply": "x", "actions": []}))
        self.assertEqual(len(f.calls), 1)


class Privacy(AssistantBase):
    def test_log_has_no_key_and_no_message_text(self):
        self.ask(lambda m, n: Resp(429), b=body(SECRET_Q))
        self.ask(lambda m, n: Resp(200, text="not json"), b=body(SECRET_Q + "b"))
        log = self.log()
        self.assertTrue(log)
        self.assertNotIn(KEY, log)
        self.assertNotIn(SECRET_Q, log)


if __name__ == "__main__":
    unittest.main()
