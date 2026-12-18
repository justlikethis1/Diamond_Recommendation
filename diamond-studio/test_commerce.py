import io
import os
import tempfile
import unittest
import uuid
from pathlib import Path
from unittest.mock import patch
import json

from PIL import Image

import app
import commerce
import learner


URL = "http://127.0.0.1:5050"


class CommerceTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.previous = app.app.config["COMMERCE_DB"]
        app.app.config["COMMERCE_DB"] = str(Path(self.directory.name) / "test.sqlite3")
        commerce.initialize(app.app.config["COMMERCE_DB"])
        self.client = app.app.test_client()

    def tearDown(self):
        app.app.config["COMMERCE_DB"] = self.previous
        self.directory.cleanup()

    def post(self, route, payload, client=None):
        return (client or self.client).post("/api/commerce/" + route, json=payload,
                                          base_url=URL, headers={"Origin": URL})

    def state(self, client=None):
        return (client or self.client).get("/api/commerce/state", base_url=URL).json

    def shown(self, client=None, product=None):
        product = product or self.state(client)["products"][0]["id"]
        exposure = uuid.uuid4().hex
        self.assertEqual(self.post("events", {"product_id": product, "exposure_id": exposure,
                                             "type": "shown"}, client).status_code, 200)
        return {"product_id": product, "exposure_id": exposure}

    def test_zero_start_and_missing_consent(self):
        state = self.state()
        self.assertEqual(len(state["products"]), 13)
        self.assertFalse(state["consent"])
        self.assertTrue(all(item["quantity"] == 0 for item in state["products"]))
        result = self.post("reserve", {"product_id": state["products"][0]["id"], "active": True})
        self.assertEqual(result.status_code, 403)
        dashboard = self.client.get("/api/commerce/dashboard", base_url=URL).json
        self.assertTrue(all(item["want_rate"] is None for item in dashboard["products"]))

    def test_fashion_catalogue_uses_hkd_sample_prices_and_includes_bracelets(self):
        products = self.state()["products"]
        self.assertEqual(len(products), 13)
        self.assertTrue(all(200 <= item["price"] <= 400 for item in products))
        self.assertTrue(all(isinstance(item["price"], int) for item in products))
        self.assertEqual([tier["quantity"] for tier in products[0]["tiers"]], [2, 4, 6])
        self.assertEqual([tier["label"] for tier in products[0]["tiers"]], ["Batch validated", "Batch activated", "Full lot cleared"])
        self.assertEqual(product_labels := [tier["label"] for tier in products[0]["tiers"]],
                         ["Batch validated", "Batch activated", "Full lot cleared"])
        self.assertNotIn("discount", " ".join(product_labels).lower())
        self.assertEqual(products[0]["case_size"], 6)
        self.assertEqual({item["category"] for item in products}, {"ring", "necklace", "earrings", "bracelet"})
        self.assertTrue(all(item["image"].startswith("/assets/jewelry/") for item in products))
        self.assertTrue(all((app.ROOT / item["image"].lstrip("/")).exists() for item in products))

    def test_origin_and_invalid_payload_rejected(self):
        response = self.client.post("/api/commerce/consent", json={"accepted": True}, base_url=URL)
        self.assertEqual(response.status_code, 403)
        for payload in ([], {"accepted": "true"}, {}):
            self.assertEqual(self.post("consent", payload).status_code, 400)
        self.assertEqual(self.client.get("/api/commerce/state", base_url="http://example.com").status_code, 403)

    def test_exposure_idempotence_and_interests_require_matching_product(self):
        self.post("consent", {"accepted": True})
        signal = self.shown()
        self.assertEqual(self.post("events", {**signal, "type": "shown"}).status_code, 200)
        self.assertEqual(self.post("events", {**signal, "type": "right"}).status_code, 200)
        self.assertEqual(self.post("events", {**signal, "type": "right"}).status_code, 200)
        self.assertEqual(self.post("events", {**signal, "type": "passed"}).status_code, 409)
        other = self.state()["products"][1]["id"]
        self.assertEqual(self.post("events", {**signal, "product_id": other, "type": "saved"}).status_code, 400)
        self.assertEqual(self.post("events", {**signal, "exposure_id": uuid.uuid4().hex, "type": "saved"}).status_code, 400)
        metrics = self.client.get("/api/commerce/dashboard", base_url=URL).json["products"][0]
        self.assertEqual((metrics["shown"], metrics["right"], metrics["want_rate"]), (1, 1, 1))
        self.assertEqual(self.state()["taste"]["signal_count"], 1)

    def test_repeated_product_signals_count_once_and_latest_decision_wins(self):
        self.post("consent", {"accepted": True})
        first = self.shown()
        self.post("events", {**first, "type": "right"})
        self.post("events", {**first, "type": "saved"})
        original = self.state()["taste"]
        second = self.shown()
        self.post("events", {**second, "type": "right"})
        self.post("events", {**second, "type": "saved"})
        repeated = self.state()["taste"]
        self.assertEqual(repeated["weights"], original["weights"])
        self.assertEqual(repeated["signal_count"], 4)
        third = self.shown()
        self.post("events", {**third, "type": "passed"})
        changed = self.state()["taste"]
        self.assertEqual(changed["weights"]["style:minimal"], 1.25)
        self.assertEqual(changed["signal_count"], 5)

    def test_shared_reservations_unlock_and_cancel_reprice(self):
        second = app.app.test_client()
        self.post("consent", {"accepted": True})
        self.post("consent", {"accepted": True}, second)
        first_signal, second_signal = self.shown(), self.shown(second)
        initial = self.state()["products"][0]
        for client, signal in ((self.client, first_signal), (second, second_signal)):
            self.assertEqual(self.post("reserve", {**signal, "active": True}, client).status_code, 200)
        self.post("reserve", {**first_signal, "active": True})
        product = self.state()["products"][0]
        self.assertEqual(product["quantity"], 2)
        self.assertEqual(product["current_price"], product["tiers"][0]["price"])
        dashboard_item = next(item for item in self.client.get("/api/commerce/dashboard", base_url=URL).json["products"] if item["id"] == product["id"])
        self.assertEqual(dashboard_item["current_price"], product["current_price"])
        self.assertNotEqual(dashboard_item["current_price"], initial["price"])
        self.assertTrue(self.state(second)["products"][0]["reserved"])
        self.post("reserve", {**first_signal, "active": False})
        product = self.state()["products"][0]
        self.assertEqual(product["quantity"], 1)
        self.assertEqual(product["current_price"], initial["price"])
        self.assertFalse(product["reserved"])
        self.assertTrue(self.state(second)["products"][0]["reserved"])

    def test_reservation_requires_exposure_and_boolean(self):
        self.post("consent", {"accepted": True})
        identifier = self.state()["products"][0]["id"]
        self.assertEqual(self.post("reserve", {"product_id": identifier, "active": True}).status_code, 400)
        self.assertEqual(self.post("reserve", {"product_id": identifier, "active": "true"}).status_code, 400)
        self.assertEqual(self.post("reserve", {"product_id": "missing", "active": True}).status_code, 409)

    def test_withdrawal_removes_only_own_signals_and_reservation(self):
        second = app.app.test_client()
        for client in (self.client, second):
            self.post("consent", {"accepted": True}, client)
            signal = self.shown(client)
            self.post("events", {**signal, "type": "right"}, client)
            self.post("reserve", {**signal, "active": True}, client)
        response = self.post("consent", {"accepted": False})
        self.assertEqual(response.json["taste"]["signal_count"], 0)
        self.assertEqual(response.json["products"][0]["quantity"], 1)
        self.assertTrue(self.state(second)["products"][0]["reserved"])
        metrics = self.client.get("/api/commerce/dashboard", base_url=URL).json["products"][0]
        self.assertEqual((metrics["shown"], metrics["right"], metrics["reserved"]), (1, 1, 1))

    def test_dashboard_does_not_expose_identity_or_financial_estimates(self):
        self.post("consent", {"accepted": True})
        signal = self.shown()
        self.post("events", {**signal, "type": "saved"})
        response = self.client.get("/api/commerce/dashboard", base_url=URL)
        self.assertEqual(set(response.json), {"products", "reserved", "overlooked", "min_views"})
        self.assertEqual(set(response.json["products"][0]), {
            "id", "name", "shown", "right", "saved", "reserved", "want_rate",
            "case_size", "threshold_reached", "source", "expected_bestseller",
            "stage", "current_price", "overlooked", "small_sample",
        })
        with commerce.connect(app.app.config["COMMERCE_DB"]) as db:
            identifier = db.execute("SELECT id FROM clients LIMIT 1").fetchone()["id"]
        self.assertNotIn(identifier, response.get_data(as_text=True))

    def test_reset_clears_shared_counts_and_preserves_catalogue(self):
        self.post("consent", {"accepted": True})
        signal = self.shown()
        self.post("reserve", {**signal, "active": True})
        before = self.state()
        self.assertEqual(self.post("reset", {"confirm": False}).status_code, 400)
        reset = self.post("reset", {"confirm": True}).json
        self.assertGreater(reset["revision"], before["revision"])
        self.assertTrue(reset["consent"])
        self.assertEqual(len(reset["products"]), 13)
        self.assertTrue(all(item["quantity"] == 0 for item in reset["products"]))
        self.assertTrue(all(item["shown"] == 0 for item in self.client.get("/api/commerce/dashboard", base_url=URL).json["products"]))

    def ai(self, kind, payload):
        return self.client.post("/api/ai/" + kind, json={**payload, "consent": True},
                                base_url=URL, headers={"Origin": URL})

    def upload(self, name="Test ring", price="450"):
        buffer = io.BytesIO()
        Image.new("RGB", (80, 80), "red").save(buffer, "JPEG")
        buffer.seek(0)
        return self.client.post("/api/supplier/upload", data={
            "image": (buffer, "ring.jpg"), "name": name, "price": price,
        }, base_url=URL, headers={"Origin": URL}, content_type="multipart/form-data")

    @patch("app.vision_tags")
    def test_supplier_upload_adds_a_tagged_product_with_the_same_tiers(self, vision):
        vision.return_value = {"category": "ring", "styles": ["bold"], "metals": ["silver"],
                               "occasions": ["daily"], "scales": ["balanced"],
                               "texture": "geometric", "summary": "A bold ring with a wide band."}
        before = self.state()["revision"]
        with patch.dict("os.environ", {"DEEPSEEK_API_KEY": "test-key"}):
            response = self.upload()
        self.assertEqual(response.status_code, 200)
        identifier = response.json["product"]["id"]
        written = Path(app.ROOT) / "assets" / "jewelry" / f"{identifier}.jpg"
        try:
            state = self.state()
            self.assertEqual(len(state["products"]), 14)
            added = next(item for item in state["products"] if item["id"] == identifier)
            self.assertEqual((added["price"], added["category"], added["styles"]), (450, "ring", ["bold"]))
            self.assertEqual((added["case_size"], [tier["price"] for tier in added["tiers"]]), (6, [360, 292, 225]))
            self.assertEqual([tier["label"] for tier in added["tiers"]],
                             ["Batch validated", "Batch activated", "Full lot cleared"])
            self.assertGreater(state["revision"], before)
            self.assertTrue(written.exists())
        finally:
            if written.exists():
                os.remove(written)

    def test_supplier_upload_needs_name_price_and_key(self):
        self.assertEqual(self.upload(name="").status_code, 400)
        self.assertEqual(self.upload(price="0").status_code, 400)
        with patch.dict("os.environ", {"DEEPSEEK_API_KEY": ""}):
            self.assertEqual(self.upload().status_code, 503)
        self.assertEqual(len(self.state()["products"]), 13)

    @patch("app.deepseek_json")
    def test_stock_ai_is_structured_and_sends_only_sample_images(self, model):
        identifiers = [item["id"] for item in self.state()["products"][:2]]
        model.return_value = {"items": [{"id": identifier, "style": "minimal", "metal": "gold",
                                        "texture": "smooth", "occasion": "daily", "summary": "轻巧可见轮廓"} for identifier in identifiers]}
        with patch.dict("os.environ", {"DEEPSEEK_API_KEY": "test-key"}):
            result = self.ai("stock", {"ids": identifiers})
        self.assertEqual(result.status_code, 200)
        self.assertEqual(set(result.json), {"schema_version", "source", "kind", "analysis"})
        body = json.loads(model.call_args.args[0])
        content = body["messages"][1]["content"]
        self.assertEqual(sum(item["type"] == "image_url" for item in content), 2)
        self.assertNotIn("unit_cost", str(content))
        self.assertNotIn("taste", str(content))
        self.assertEqual(result.json["source"], "model")

    @patch("app.deepseek_json")
    def test_profile_ai_uses_real_signals_without_client_identifier(self, model):
        self.post("consent", {"accepted": True})
        signal = self.shown()
        self.post("events", {**signal, "type": "right"})
        model.return_value = {"title": "轻巧设计偏好", "summary": "依据实际喜欢记录。",
                              "style": "minimal", "evidence": [{"tag": "style:minimal", "reason": "有正向选择权重。"}]}
        with patch.dict("os.environ", {"DEEPSEEK_API_KEY": "test-key"}):
            response = self.ai("profile", {})
        self.assertEqual(response.status_code, 200)
        context = json.loads(json.loads(model.call_args.args[0])["messages"][1]["content"])
        self.assertEqual(set(context), {"taste", "choices"})
        self.assertEqual(context["taste"]["signal_count"], 1)
        self.assertEqual(context["taste"]["weights"]["style:minimal"], 1)
        self.assertEqual(len(context["choices"]), 1)
        self.assertEqual(context["choices"][0]["action"], "right")
        self.assertTrue(context["choices"][0]["design"])

    @patch("app.deepseek_json")
    def test_ai_match_keeps_only_budget_and_type_valid_candidates(self, model):
        self.post("consent", {"accepted": True})
        ids = [item["id"] for item in self.state()["products"][:2]]
        model.return_value = {"matches": [{"id": identifier, "reason": "符合明确匹配条件。"} for identifier in reversed(ids)]}
        payload = {"ids": ids, "answers": {"category": "ring", "maxBudget": 10000, "style": "minimal", "occasion": "daily"}}
        with patch.dict("os.environ", {"DEEPSEEK_API_KEY": "test-key"}):
            response = self.ai("match", payload)
            self.assertEqual(response.status_code, 200)
            self.assertEqual([item["id"] for item in response.json["analysis"]["matches"]], ids)
            payload["answers"]["maxBudget"] = 1
            self.assertEqual(self.ai("match", payload).status_code, 400)
            payload["answers"]["maxBudget"] = 10000
            payload["answers"]["category"] = "earrings"
            self.assertEqual(self.ai("match", payload).status_code, 400)
        model.assert_called_once()

    @patch("app.deepseek_json")
    def test_ai_match_accepts_bracelet_within_usd_budget(self, model):
        self.post("consent", {"accepted": True})
        bracelet = next(item for item in self.state()["products"] if item["category"] == "bracelet")
        model.return_value = {"matches": [{"id": bracelet["id"], "reason": "符合手链类型与预算。"}]}
        payload = {"ids": [bracelet["id"]], "answers": {
            "category": "bracelet", "maxBudget": bracelet["price"], "style": "unknown", "occasion": "unknown"}}
        with patch.dict("os.environ", {"DEEPSEEK_API_KEY": "test-key"}):
            self.assertEqual(self.ai("match", payload).status_code, 200)
            payload["answers"]["maxBudget"] = bracelet["price"] - 1
            self.assertEqual(self.ai("match", payload).status_code, 400)
        model.assert_called_once()

    @patch("app.deepseek_json")
    def test_ai_rejects_unknown_duplicate_and_unrelated_evidence(self, model):
        self.post("consent", {"accepted": True})
        signal = self.shown()
        self.post("events", {**signal, "type": "right"})
        identifier = signal["product_id"]
        invalid_items = [
            {"items": [{"id": "invented", "style": "minimal", "metal": "gold", "texture": "smooth", "occasion": "daily", "summary": "描述"}]},
            {"items": [{"id": identifier, "style": "invalid", "metal": "gold", "texture": "smooth", "occasion": "daily", "summary": "描述"}]},
        ]
        with patch.dict("os.environ", {"DEEPSEEK_API_KEY": "test-key"}):
            for invalid in invalid_items:
                model.return_value = invalid
                self.assertEqual(self.ai("stock", {"ids": [identifier]}).status_code, 502)
            model.return_value = {"title": "摘要", "summary": "摘要", "style": "bold",
                                  "evidence": [{"tag": "invented", "reason": "无依据"}]}
            self.assertEqual(self.ai("profile", {}).status_code, 502)
            model.return_value = {"matches": [{"id": identifier, "reason": "说明"}, {"id": identifier, "reason": "重复"}]}
            self.assertEqual(self.ai("match", {"ids": [identifier, "design-2"], "answers": {
                "category": "ring", "maxBudget": 10000, "style": "unknown", "occasion": "unknown"}}).status_code, 502)

    @patch("app.deepseek_json")
    def test_optional_ai_failure_never_changes_local_catalogue(self, model):
        identifiers = [self.state()["products"][0]["id"]]
        with patch.dict("os.environ", {"DEEPSEEK_API_KEY": ""}):
            result = self.ai("stock", {"ids": identifiers})
            self.assertEqual((result.status_code, result.json["code"]), (503, "NOT_CONFIGURED"))
        model.assert_not_called()
        with patch.dict("os.environ", {"DEEPSEEK_API_KEY": "test-key"}):
            model.side_effect = TimeoutError("test timeout")
            response = self.ai("stock", {"ids": identifiers})
        self.assertEqual((response.status_code, response.json["code"]), (504, "ANALYSIS_TIMEOUT"))
        self.assertEqual(len(self.state()["products"]), 13)
        self.assertTrue(all(item["quantity"] == 0 for item in self.state()["products"]))

    def test_drop_timing_waits_without_data(self):
        drops = self.client.get("/api/commerce/drops", base_url=URL).json
        self.assertEqual(drops["window_hours"], 48)
        self.assertEqual(len(drops["products"]), 13)
        self.assertTrue(all(item["decision"] == "wait" for item in drops["products"]))
        self.assertIn("0 of 8", drops["products"][0]["reason"])

    def test_drop_timing_opens_on_real_pull_and_leaves_the_price_alone(self):
        self.post("consent", {"accepted": True})
        product = self.state()["products"][0]
        for _ in range(8):
            signal = self.shown(product=product["id"])
            self.post("events", {**signal, "type": "right"})
        self.assertEqual(self.post("reserve", {"product_id": product["id"], "active": True,
                                                "exposure_id": signal["exposure_id"]}).status_code, 200)
        before = self.state()["products"][0]["current_price"]
        item = next(entry for entry in self.client.get("/api/commerce/drops", base_url=URL).json["products"]
                    if entry["id"] == product["id"])
        self.assertEqual((item["decision"], item["held"], item["views"]), ("drop", 1, 8))
        self.assertIn("8 likes in 48 hours", item["reason"])
        self.assertIn("50% of the gap", item["reason"])
        self.assertEqual(self.state()["products"][0]["current_price"], before)

    def test_timed_drop_opens_a_real_window_and_closes_it(self):
        self.post("consent", {"accepted": True})
        product = self.state()["products"][0]
        before = product["current_price"]
        response = self.post("drops", {"action": "open", "product_id": product["id"]})
        self.assertEqual(response.status_code, 200)
        item = next(entry for entry in response.json["products"] if entry["id"] == product["id"])
        self.assertEqual((item["window"]["price"], item["window"]["tier_quantity"]), (product["tiers"][0]["price"], 2))
        self.assertTrue(item["window"]["closes_at"].endswith("Z"))
        self.assertTrue(item["window"]["manual"])  # the rule says wait, so a person opened it by hand
        fresh = self.state()["products"][0]
        self.assertEqual(fresh["current_price"], product["tiers"][0]["price"])
        self.assertNotEqual(fresh["current_price"], before)
        self.assertEqual(self.post("drops", {"action": "open", "product_id": product["id"]}).status_code, 409)
        self.assertEqual(self.post("drops", {"action": "close", "product_id": product["id"]}).status_code, 200)
        back = self.state()["products"][0]
        self.assertIsNone(back["drop_window"])
        self.assertEqual(back["current_price"], before)

    def test_timed_drop_ends_on_its_own_deadline(self):
        self.post("consent", {"accepted": True})
        product = self.state()["products"][0]
        before = product["current_price"]
        self.post("drops", {"action": "open", "product_id": product["id"]})
        with commerce.connect(app.app.config["COMMERCE_DB"]) as db:
            db.execute("UPDATE drop_windows SET closes='2020-01-01 00:00:00'")
        fresh = self.state()["products"][0]
        self.assertIsNone(fresh["drop_window"])
        self.assertEqual(fresh["current_price"], before)

    def test_full_case_cannot_open_a_drop(self):
        product = self.state()["products"][0]
        for _ in range(product["case_size"]):
            client = app.app.test_client()
            self.post("consent", {"accepted": True}, client)
            signal = self.shown(client, product["id"])
            self.assertEqual(self.post("reserve", {"product_id": product["id"], "active": True,
                                                     "exposure_id": signal["exposure_id"]}, client).status_code, 200)
        self.assertEqual(self.post("drops", {"action": "open", "product_id": product["id"]}).status_code, 409)

    def test_learner_needs_consent_and_learns_from_real_swipes(self):
        self.assertEqual(self.client.get("/api/learner", base_url=URL).status_code, 403)
        self.post("consent", {"accepted": True})
        self.assertEqual(self.client.get("/api/learner", base_url=URL).json["decisions"], 0)
        for position in range(4):
            signal = self.shown(product=self.state()["products"][position]["id"])
            self.post("events", {**signal, "type": "right"})
        learned = self.client.get("/api/learner", base_url=URL).json
        self.assertEqual((learned["decisions"], learned["graded"]), (4, 2))
        self.assertTrue(0 <= learned["hits"] <= learned["graded"])
        self.assertTrue(learned["last"]["design"])
        self.assertTrue(learned["weights"])

    def test_learner_gives_positive_weight_to_designs_you_like(self):
        first = self.state()["products"][0]
        decisions = [{"design": first["name"], "tags": commerce.tags_of(first), "like": True}] * 6
        result = learner.summarise(decisions)
        self.assertTrue(commerce.tags_of(first))
        self.assertTrue(any(item["value"] > 0 for item in result["weights"]))
        self.assertLessEqual(len(result["weights"]), 5)

    @patch("app.deepseek_json")
    def test_ai_requires_upload_consent_and_profile_signals(self, model):
        response = self.client.post("/api/ai/stock", json={"ids": ["design-1"]}, base_url=URL, headers={"Origin": URL})
        self.assertEqual(response.status_code, 400)
        self.post("consent", {"accepted": True})
        with patch.dict("os.environ", {"DEEPSEEK_API_KEY": "test-key"}):
            self.assertEqual(self.ai("profile", {}).status_code, 422)
        model.assert_not_called()


if __name__ == "__main__":
    unittest.main()
