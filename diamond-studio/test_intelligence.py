import io
import json
import os
import tempfile
import unittest
import uuid
from pathlib import Path
from unittest.mock import patch

from PIL import Image

import app
import commerce
import intelligence


URL = "http://127.0.0.1:5050"
ORIGIN = {"Origin": URL}

RELATION_OK = {
    "relationship": "related", "similarity_score": 0.72,
    "shared_characteristics": ["small scale"], "important_differences": ["hoop vs stud"],
    "explanation": "Both are small delicate earrings with different silhouettes.",
    "confidence": "medium",
}
CLUSTER_OK = {
    "clusters": [{
        "name": "Delicate everyday earrings",
        "characteristics": ["small scale", "minimal", "earring"],
        "product_ids": ["design-6", "design-10", "design-11", "made-up-id"],
        "retailer_count": 999,
        "signal_summary": {"views": 999, "likes": 999, "saves": 999, "reservations": 999, "unmet_requests": 999},
        "evidence": ["Model says four retailers interacted."],
        "confidence": "medium",
        "limitations": ["Short demo window."],
    }]
}
OPPORTUNITY_OK = {
    "opportunities": [
        {"product_id": "design-6", "compatibility": "related", "explanation": "Small minimal earrings fit the cluster.", "confidence": "medium"},
        {"product_id": "design-10", "compatibility": "related", "explanation": "Small delicate daily earrings fit.", "confidence": "high"},
        {"product_id": "design-11", "compatibility": "potential_alternative", "explanation": "Delicate earrings with a drop form.", "confidence": "medium"},
        {"product_id": "not-a-product", "compatibility": "related", "explanation": "Invalid product ID.", "confidence": "low"},
    ]
}
INSIGHT_OK = {
    "headline": "Delicate earrings show recorded demand",
    "insight": "Recorded interest spans three suppliers in the sample.",
    "supporting_evidence": ["LOT-999 has 50 reservations.", "LOT-010 has 2 units reserved."],
    "opportunities": ["Diamond Stud Earrings"],
    "limitations": [],
    "recommended_next_action": "Review the stud earring lot with the supplier team.",
}
INTELLIGENCE_OK = {
    "category": "earrings", "subcategory": "stud earrings",
    "design_style": ["minimal"], "shape": ["round"], "visible_colour": ["silver/white"],
    "material_claim": "unverified", "texture": ["geometric"], "design_scale": "delicate",
    "occasion": ["daily"], "visual_description": "Two small round clear stones in a simple claw stud.",
    "distinctive_features": ["small round stud"], "uncertain_attributes": ["actual metal composition"],
}
TAGS_OK = {"category": "earrings", "styles": ["minimal"], "metals": ["silver"],
           "occasions": ["daily"], "scales": ["delicate"], "texture": "geometric",
           "summary": "Small clear stud earrings."}


def fake_model(payload, _key):
    system = json.loads(payload)["messages"][0]["content"]
    if "Compare two wholesale" in system:
        return RELATION_OK
    if "interpret wholesale demand" in system:
        return CLUSTER_OK
    if "Review the supply products" in system:
        return OPPORTUNITY_OK
    if "Summarise verified market demand" in system:
        return INSIGHT_OK
    if "Tag this product photo" in system or "structured product intelligence" in system:
        return {**TAGS_OK, "intelligence": INTELLIGENCE_OK}
    raise AssertionError("Unexpected prompt: " + system[:80])


class IntelligenceTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.previous = app.app.config["COMMERCE_DB"]
        app.app.config["COMMERCE_DB"] = str(Path(self.directory.name) / "intelligence.sqlite3")
        commerce.initialize(app.app.config["COMMERCE_DB"])
        self.client = app.app.test_client()
        self.written = []

    def tearDown(self):
        app.app.config["COMMERCE_DB"] = self.previous
        for path in self.written:
            if Path(path).exists():
                os.remove(path)
        self.directory.cleanup()

    def post(self, route, payload, client=None):
        return (client or self.client).post("/api/commerce/" + route, json=payload, base_url=URL, headers=ORIGIN)

    def ai(self, route, payload=None, client=None):
        return (client or self.client).post("/api/ai/" + route, json=payload or {}, base_url=URL, headers=ORIGIN)

    def seed(self):
        response = self.post("demo/scenario", {"confirm": True})
        self.assertEqual(response.status_code, 200)
        return response.json

    def upload(self, data_extra=None):
        buffer = io.BytesIO()
        Image.new("RGB", (80, 80), "white").save(buffer, "JPEG")
        buffer.seek(0)
        data = {"image": (buffer, "lot.jpg"), "name": "Clear Stud Demo", "price": "260",
                "supplier_id": "supplier-b", "stock_quantity": "80", "moq": "12",
                "description": "Supplier states silver-colour setting with clear stones."}
        data.update(data_extra or {})
        return self.client.post("/api/supplier/upload", data=data, base_url=URL,
                                headers=ORIGIN, content_type="multipart/form-data")

    def run_pipeline(self):
        self.seed()
        with patch("app.deepseek_json", side_effect=fake_model), patch.dict("os.environ", {"DEEPSEEK_API_KEY": "test-key"}):
            relationships = self.ai("product-relationships", {"limit": 8})
            clusters = self.ai("demand-clusters/analyse")
            opportunities = self.ai("supply-opportunities/analyse")
            insights = self.ai("supplier-insights")
        return relationships, clusters, opportunities, insights

    def test_demo_scenario_creates_three_suppliers_five_retailers_and_requests(self):
        seeded = self.seed()
        self.assertTrue(seeded["seeded"])
        self.assertEqual(seeded["retailers"], 5)
        self.assertEqual(seeded["products"], 13)
        self.assertEqual(seeded["requests"], 1)
        with commerce.connect(app.app.config["COMMERCE_DB"]) as db:
            suppliers = {row["id"] for row in db.execute("SELECT id FROM suppliers")}
            product_suppliers = {row["supplier_id"] for row in db.execute("SELECT supplier_id FROM products")}
            retailers = [row["id"] for row in db.execute("SELECT id FROM clients WHERE id LIKE 'demo-retailer-%' ORDER BY id")]
            requests = db.execute("SELECT COUNT(*) FROM demand_requests").fetchone()[0]
            reserved = db.execute("SELECT product,quantity FROM reservations").fetchall()
        self.assertEqual(suppliers, {"supplier-a", "supplier-b", "supplier-c"})
        self.assertEqual(product_suppliers, suppliers)
        self.assertEqual(len(retailers), 5)
        self.assertEqual(requests, 1)
        self.assertEqual([(row["product"], row["quantity"]) for row in reserved], [("design-10", 2)])
        intelligence_view = self.client.get("/api/commerce/supplier-intelligence", base_url=URL).json
        text = json.dumps(intelligence_view)
        self.assertNotIn("demo-retailer", text)
        for retailer in retailers:
            self.assertNotIn(retailer, text)
        self.assertEqual(intelligence_view["market_overview"]["contributing_retailers"], 5)
        self.assertEqual(intelligence_view["market_overview"]["confirmed_reservations"], 1)
        self.assertEqual(intelligence_view["market_overview"]["reserved_units"], 2)
        self.assertEqual(intelligence_view["market_overview"]["explicit_requests"], 1)

    @patch("app.deepseek_json", side_effect=fake_model)
    def test_upload_extracts_structured_product_intelligence_and_keeps_supplier_fields_separate(self, model):
        with patch.dict("os.environ", {"DEEPSEEK_API_KEY": "test-key"}):
            response = self.upload()
        self.assertEqual(response.status_code, 200)
        body = response.json
        identifier = body["product"]["id"]
        self.written.append(Path(app.ROOT) / "assets" / "jewelry" / f"{identifier}.jpg")
        self.assertEqual(body["product"]["supplier_id"], "supplier-b")
        self.assertEqual(body["product"]["stock_quantity"], 80)
        self.assertEqual(body["intelligence"], INTELLIGENCE_OK)
        state = self.client.get("/api/commerce/state", base_url=URL).json
        added = next(item for item in state["products"] if item["id"] == identifier)
        self.assertEqual(added["case_size"], 12)
        self.assertEqual([tier["quantity"] for tier in added["tiers"]], [4, 8, 12])
        with commerce.connect(app.app.config["COMMERCE_DB"]) as db:
            stored = db.execute("SELECT * FROM product_intelligence WHERE product_id=?", (identifier,)).fetchone()
        self.assertEqual(stored["original_description"], "Supplier states silver-colour setting with clear stones.")
        self.assertEqual(stored["ai_status"], "generated")
        self.assertEqual(json.loads(stored["ai_attributes"]), INTELLIGENCE_OK)
        call = json.loads(model.call_args.args[0])
        self.assertEqual(call["model"], app.AI_MODEL)
        self.assertIn("image_url", json.dumps(call["messages"][1]["content"]))

    def test_product_intelligence_allows_uncertain_attributes_and_rejects_invalid_claims(self):
        parsed = intelligence.validate_product_intelligence(INTELLIGENCE_OK)
        self.assertEqual(parsed["material_claim"], "unverified")
        self.assertEqual(parsed["uncertain_attributes"], ["actual metal composition"])
        for invalid in (
            {**INTELLIGENCE_OK, "material_claim": "verified"},
            {**INTELLIGENCE_OK, "extra": "no"},
            {**INTELLIGENCE_OK, "design_style": []},
        ):
            with self.assertRaises(intelligence.IntelligenceError):
                intelligence.validate_product_intelligence(invalid)

    @patch("app.deepseek_json")
    def test_upload_invalid_model_output_or_provider_failure_never_saves_a_product(self, model):
        model.return_value = {**TAGS_OK, "intelligence": {key: value for key, value in INTELLIGENCE_OK.items() if key != "shape"}}
        with patch.dict("os.environ", {"DEEPSEEK_API_KEY": "test-key"}):
            failed = self.upload()
        self.assertEqual(failed.status_code, 502)
        self.assertEqual(len(self.client.get("/api/commerce/state", base_url=URL).json["products"]), 13)
        model.side_effect = TimeoutError("slow")
        with patch.dict("os.environ", {"DEEPSEEK_API_KEY": "test-key"}):
            timed_out = self.upload()
        self.assertEqual((timed_out.status_code, timed_out.json["code"]), (504, "ANALYSIS_TIMEOUT"))
        with patch.dict("os.environ", {"DEEPSEEK_API_KEY": ""}):
            missing = self.upload()
        self.assertEqual((missing.status_code, missing.json["code"]), (503, "NOT_CONFIGURED"))
        self.assertEqual(len(self.client.get("/api/commerce/state", base_url=URL).json["products"]), 13)

    @patch("app.deepseek_json")
    def test_product_intelligence_endpoint_reads_real_photo_and_validates_output(self, model):
        model.return_value = INTELLIGENCE_OK
        with patch.dict("os.environ", {"DEEPSEEK_API_KEY": "test-key"}):
            response = self.ai("product-intelligence", {"product_id": "design-10"})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json["analysis"], INTELLIGENCE_OK)
        self.assertEqual(response.json["product"]["attribute_source"], "ai")
        body = json.loads(model.call_args.args[0])
        self.assertIn("image_url", json.dumps(body["messages"][1]["content"]))
        with patch.dict("os.environ", {"DEEPSEEK_API_KEY": "test-key"}):
            missing = self.ai("product-intelligence", {"product_id": "missing"})
            model.return_value = {"ok": True}
            invalid = self.ai("product-intelligence", {"product_id": "design-10"})
        self.assertEqual(missing.status_code, 409)
        self.assertEqual(invalid.status_code, 502)

    @patch("app.deepseek_json")
    def test_relationships_cache_invalid_output_and_bad_product_ids(self, model):
        model.return_value = RELATION_OK
        with patch.dict("os.environ", {"DEEPSEEK_API_KEY": "test-key"}):
            first = self.ai("product-relationships", {"product_ids": ["design-6", "design-10"]})
            second = self.ai("product-relationships", {"product_ids": ["design-6", "design-10"]})
            refreshed = self.ai("product-relationships", {"product_ids": ["design-6", "design-10"], "refresh": True})
        self.assertEqual(first.status_code, 200)
        self.assertEqual(first.json["relationships"][0]["relationship"], "related")
        self.assertEqual(second.json["source"], "cache")
        self.assertEqual(refreshed.json["source"], "model")
        self.assertEqual(model.call_count, 2)
        bad_id = self.ai("product-relationships", {"product_ids": ["design-6", "missing"]})
        self.assertIn(bad_id.status_code, (400, 409))
        model.return_value = {**RELATION_OK, "similarity_score": 2}
        with patch.dict("os.environ", {"DEEPSEEK_API_KEY": "test-key"}):
            invalid = self.ai("product-relationships", {"product_ids": ["design-6", "design-10"], "refresh": True})
        self.assertEqual(invalid.status_code, 502)

    @patch("app.deepseek_json")
    def test_incompatible_products_are_not_grouped_as_alternatives(self, model):
        self.seed()
        model.return_value = {**RELATION_OK, "relationship": "incompatible", "similarity_score": 0.25,
                              "explanation": "A statement flower earring is not a small delicate alternative."}
        with patch.dict("os.environ", {"DEEPSEEK_API_KEY": "test-key"}):
            self.ai("product-relationships", {"product_ids": ["design-6", "design-9"]})
            import copy
            grouped = copy.deepcopy(CLUSTER_OK)
            grouped["clusters"][0]["product_ids"] = ["design-6", "design-9", "design-10", "design-11"]
            model.return_value = grouped
            result = self.ai("demand-clusters/analyse", {"refresh": True})
        self.assertEqual(result.status_code, 200)
        cluster = result.json["clusters"][0]
        self.assertNotIn("design-9", cluster["product_ids"])
        self.assertEqual(cluster["product_ids"], ["design-6", "design-10", "design-11"])
        with commerce.connect(app.app.config["COMMERCE_DB"]) as db:
            relation = db.execute("SELECT relationship_type FROM product_relationships WHERE product_a='design-6' AND product_b='design-9'").fetchone()
        self.assertEqual(relation["relationship_type"], "incompatible")

    @patch("app.deepseek_json")
    def test_demand_clusters_use_verified_counts_unique_retailers_and_separate_signals(self, model):
        self.seed()
        model.return_value = CLUSTER_OK
        with patch.dict("os.environ", {"DEEPSEEK_API_KEY": "test-key"}):
            result = self.ai("demand-clusters/analyse")
        self.assertEqual(result.status_code, 200)
        cluster = result.json["clusters"][0]
        self.assertEqual(cluster["product_ids"], ["design-6", "design-10", "design-11"])
        self.assertEqual(cluster["retailer_count"], 4)
        self.assertEqual(cluster["signal_summary"], {
            "views": 4, "likes": 4, "saves": 2, "reservations": 1, "reserved_units": 2, "unmet_requests": 1,
        })
        self.assertNotEqual(cluster["signal_summary"]["views"] + cluster["signal_summary"]["likes"],
                            cluster["signal_summary"]["reserved_units"])
        self.assertEqual(cluster["requests"][0]["id"], 1)
        self.assertNotIn("demo-retailer", json.dumps(result.json))
        # A repeated exposure and a second product interaction by the same retailer do not inflate totals.
        with commerce.connect(app.app.config["COMMERCE_DB"]) as db:
            db.execute("INSERT INTO events(client,product,type,exposure) VALUES (?,?,?,?)",
                       ("demo-retailer-a", "design-10", "shown", uuid.uuid4().hex))
        with patch.dict("os.environ", {"DEEPSEEK_API_KEY": "test-key"}):
            again = self.ai("demand-clusters/analyse", {"refresh": True})
        cluster = again.json["clusters"][0]
        self.assertEqual(cluster["retailer_count"], 4)
        self.assertEqual(cluster["signal_summary"]["views"], 4)
        self.assertEqual(cluster["signal_summary"]["likes"], 4)
        # Unmet requests count only when a request is actually recorded.
        with commerce.connect(app.app.config["COMMERCE_DB"]) as db:
            db.execute("DELETE FROM demand_requests")
        with patch.dict("os.environ", {"DEEPSEEK_API_KEY": "test-key"}):
            no_request = self.ai("demand-clusters/analyse", {"refresh": True})
        self.assertEqual(no_request.json["clusters"][0]["signal_summary"]["unmet_requests"], 0)

    @patch("app.deepseek_json", side_effect=fake_model)
    def test_supply_opportunities_use_backend_moq_stock_and_reservations_and_keep_incompatible_flagged(self, model):
        self.seed()
        with patch.dict("os.environ", {"DEEPSEEK_API_KEY": "test-key"}):
            model.side_effect = lambda payload, key: {
                **OPPORTUNITY_OK,
                "opportunities": [{**item, "compatibility": "incompatible", "explanation": "This drop earring is not a direct substitute."} if item["product_id"] == "design-11" else item for item in OPPORTUNITY_OK["opportunities"]],
            } if "Review the supply products" in json.loads(payload)["messages"][0]["content"] else fake_model(payload, key)
            self.ai("product-relationships", {"limit": 8})
            self.ai("demand-clusters/analyse")
            result = self.ai("supply-opportunities/analyse")
        self.assertEqual(result.status_code, 200)
        by_id = {item["product_id"]: item for item in result.json["opportunities"]}
        self.assertEqual(set(by_id), {"design-6", "design-10", "design-11"})
        self.assertEqual((by_id["design-10"]["available_quantity"], by_id["design-10"]["moq"],
                          by_id["design-10"]["confirmed_quantity"], by_id["design-10"]["remaining_quantity"]),
                         (120, 6, 2, 4))
        self.assertEqual((by_id["design-10"]["opportunity_status"], by_id["design-10"]["recommended"]),
                         ("reservations_started", True))
        self.assertEqual((by_id["design-6"]["confirmed_quantity"], by_id["design-6"]["remaining_quantity"]), (0, 6))
        self.assertEqual((by_id["design-11"]["compatibility"], by_id["design-11"]["opportunity_status"],
                          by_id["design-11"]["recommended"]), ("incompatible", "not_a_substitute", False))

    def test_inventory_availability_caps_reservations(self):
        commerce.add_product(app.app.config["COMMERCE_DB"], {
            "id": "design-stocktest", "category": "earrings", "name": "Low Stock Demo",
            "price": 260, "image": "/assets/jewelry/diamond-studs.webp", "description": "Low stock sample.",
            "styles": ["minimal"], "occasions": ["daily"], "metals": ["silver"],
            "scales": ["delicate"], "texture": "geometric", "stock_quantity": 4,
        }, case_size=6, supplier_id="supplier-a")
        self.post("consent", {"accepted": True})
        exposure = uuid.uuid4().hex
        self.post("events", {"product_id": "design-stocktest", "exposure_id": exposure, "type": "shown"})
        self.assertEqual(self.post("reserve", {"product_id": "design-stocktest", "active": True,
                                                "exposure_id": exposure, "quantity": 5}).status_code, 409)
        self.assertEqual(self.post("reserve", {"product_id": "design-stocktest", "active": True,
                                                "exposure_id": exposure, "quantity": 4}).status_code, 200)
        self.assertEqual(self.post("reserve", {"product_id": "design-stocktest", "active": True,
                                                "exposure_id": exposure, "quantity": 5}).status_code, 409)

    @patch("app.deepseek_json")
    def test_retailer_alternative_approval_is_explicit_and_never_moves_reservations(self, model):
        self.run_pipeline()
        retailer = app.app.test_client()
        self.post("consent", {"accepted": True}, retailer)
        request = self.post("demand-requests", {
            "requested_category": "earrings", "requested_attributes": ["rose gold", "hoop"],
            "target_price": 260, "desired_quantity": 4, "description": "Need delicate rose-gold hoops for my shop.",
        }, retailer)
        self.assertEqual(request.status_code, 200)
        request_id = request.json["request"]["id"]
        before = {item["id"]: item["quantity"] for item in self.client.get("/api/commerce/state", base_url=URL).json["products"]}
        cluster_view = retailer.get("/api/commerce/demand-clusters", base_url=URL).json
        self.assertEqual(len(cluster_view["clusters"]), 1)
        self.assertEqual(len(cluster_view["own_requests"]), 1)
        self.assertIsNone(cluster_view["clusters"][0]["products"][0]["my_approval"])
        approved = self.post("alternatives/approve", {"product_id": "design-11", "decision": "approved", "request_id": request_id}, retailer)
        self.assertEqual(approved.status_code, 200)
        self.assertFalse(approved.json["reservations_changed"])
        approved_product = next(item for item in approved.json["clusters"][0]["products"] if item["id"] == "design-11")
        self.assertEqual(approved_product["my_approval"]["decision"], "approved")
        after = {item["id"]: item["quantity"] for item in self.client.get("/api/commerce/state", base_url=URL).json["products"]}
        self.assertEqual(before, after)
        self.assertEqual(after["design-11"], 0)
        rejected = self.post("alternatives/approve", {"product_id": "design-6", "decision": "rejected", "request_id": request_id}, retailer)
        self.assertEqual(rejected.status_code, 200)
        other = app.app.test_client()
        self.post("consent", {"accepted": True}, other)
        foreign = self.post("alternatives/approve", {"product_id": "design-6", "decision": "approved", "request_id": request_id}, other)
        self.assertEqual(foreign.status_code, 403)
        self.assertEqual(self.post("alternatives/approve", {"product_id": "design-6", "decision": "maybe"}, retailer).status_code, 400)
        opportunities = self.client.get("/api/commerce/supplier-intelligence", base_url=URL).json["opportunities"]
        by_id = {item["product_id"]: item for item in opportunities}
        self.assertEqual(by_id["design-11"]["approved_retailers"], 1)
        self.assertEqual(by_id["design-10"]["confirmed_quantity"], 2)
        cleared = self.post("alternatives/approve", {"product_id": "design-11", "decision": "clear"}, retailer)
        self.assertEqual(cleared.status_code, 200)
        self.assertTrue(cleared.json["cleared"])
        self.assertFalse(cleared.json["reservations_changed"])
        cleared_product = next(item for item in cleared.json["clusters"][0]["products"] if item["id"] == "design-11")
        self.assertIsNone(cleared_product["my_approval"])
        final = {item["id"]: item["quantity"] for item in self.client.get("/api/commerce/state", base_url=URL).json["products"]}
        self.assertEqual(before, final)
        opportunities = self.client.get("/api/commerce/supplier-intelligence", base_url=URL).json["opportunities"]
        self.assertEqual({item["product_id"]: item for item in opportunities}["design-11"]["approved_retailers"], 0)

    @patch("app.deepseek_json")
    def test_supplier_insights_validate_evidence_and_scope_supplier_data(self, model):
        responses = []

        def model_call(payload, key):
            responses.append(payload)
            return fake_model(payload, key)

        model.side_effect = model_call
        self.seed()
        with patch.dict("os.environ", {"DEEPSEEK_API_KEY": "test-key"}):
            self.ai("product-relationships", {"limit": 8})
            self.ai("demand-clusters/analyse")
            self.ai("supply-opportunities/analyse")
            result = self.ai("supplier-insights")
        self.assertEqual(result.status_code, 200)
        insights = result.json["insights"]
        evidence = " ".join(insights["supporting_evidence"])
        self.assertNotIn("LOT-999", evidence)
        self.assertNotIn("50 reservations", evidence)
        self.assertIn("LOT-010", evidence)
        self.assertTrue(insights["limitations"])
        scoped = self.client.get("/api/commerce/supplier-intelligence?supplier_id=supplier-a", base_url=URL).json
        self.assertTrue(scoped["opportunities"])
        self.assertTrue(all(item["supplier_id"] == "supplier-a" for item in scoped["opportunities"]))
        self.assertEqual(scoped["market_overview"]["active_clusters"], 1)
        self.assertTrue(all(item["supplier_id"] == "supplier-a" for item in scoped["supplier_products"]))
        text = json.dumps(scoped)
        self.assertNotIn("demo-retailer", text)
        self.assertEqual(self.client.get("/api/commerce/supplier-intelligence?supplier_id=unknown", base_url=URL).status_code, 400)

    @patch("app.deepseek_json")
    def test_cluster_with_no_recorded_signal_is_dropped(self, model):
        import copy
        self.seed()
        grouped = copy.deepcopy(CLUSTER_OK)
        grouped["clusters"].append({
            "name": "Catalogue only cluster", "characteristics": ["same category"],
            "product_ids": ["design-1", "design-2"], "retailer_count": 0,
            "signal_summary": {"views": 0, "likes": 0, "saves": 0, "reservations": 0, "unmet_requests": 0},
            "evidence": [], "confidence": "low", "limitations": [],
        })
        model.return_value = grouped
        with patch.dict("os.environ", {"DEEPSEEK_API_KEY": "test-key"}):
            result = self.ai("demand-clusters/analyse")
        self.assertEqual(result.status_code, 200)
        names = [cluster["name"] for cluster in result.json["clusters"]]
        self.assertIn("Delicate everyday earrings", names)
        self.assertNotIn("Catalogue only cluster", names)

    @patch("app.deepseek_json")
    def test_cache_and_failure_keep_last_valid_analysis(self, model):
        self.seed()
        self.post("consent", {"accepted": True})
        model.return_value = CLUSTER_OK
        with patch.dict("os.environ", {"DEEPSEEK_API_KEY": "test-key"}):
            first = self.ai("demand-clusters/analyse")
            cached = self.ai("demand-clusters/analyse")
            self.assertEqual((first.json["cached"], cached.json["source"]), (False, "cache"))
            self.assertEqual(model.call_count, 1)
            # A new recorded request changes the underlying evidence and invalidates the cache.
            added = self.post("demand-requests", {"requested_category": "earrings", "requested_attributes": ["hoop"],
                                                  "description": "Another explicit sample request."})
            self.assertEqual(added.status_code, 200)
            changed = self.ai("demand-clusters/analyse")
            self.assertEqual((changed.json["cached"], model.call_count), (False, 2))
            model.return_value = {"clusters": [{"bad": True}]}
            invalid = self.ai("demand-clusters/analyse", {"refresh": True})
            self.assertEqual(invalid.status_code, 502)
            model.side_effect = TimeoutError("slow")
            timed_out = self.ai("demand-clusters/analyse", {"refresh": True})
            self.assertEqual((timed_out.status_code, timed_out.json["code"]), (504, "ANALYSIS_TIMEOUT"))
        stored = self.client.get("/api/commerce/demand-clusters", base_url=URL).json["clusters"]
        self.assertEqual(len(stored), 1)
        self.assertEqual(stored[0]["name"], "Delicate everyday earrings")

    def test_retailer_request_validation_and_consent(self):
        denied = self.post("demand-requests", {"requested_category": "earrings", "description": "Need earrings."})
        self.assertEqual(denied.status_code, 403)
        self.post("consent", {"accepted": True})
        for invalid in (
            {"requested_category": "ring", "description": "x"},
            {"requested_category": "ring", "description": "Valid words here.", "target_price": 0},
            {"requested_category": "spaceship", "description": "Valid words here."},
            {"requested_category": "ring", "description": "Valid words here.", "requested_attributes": ["a"] * 20},
        ):
            self.assertEqual(self.post("demand-requests", invalid).status_code, 400)
        good = self.post("demand-requests", {"requested_category": "ring", "requested_attributes": "rose gold, slim band",
                                             "target_price": 300, "desired_quantity": 3,
                                             "description": "Slim rose-gold band for everyday wear."})
        self.assertEqual(good.status_code, 200)
        self.assertEqual(good.json["request"]["requested_attributes"], ["rose gold", "slim band"])
        self.assertEqual(self.client.get("/api/commerce/demand-requests", base_url=URL).json["requests"][0]["description"],
                         "Slim rose-gold band for everyday wear.")

    def test_opportunity_supplier_response_and_reset_clears_intelligence(self):
        self.run_pipeline()
        opportunities = self.client.get("/api/commerce/supplier-intelligence", base_url=URL).json["opportunities"]
        identifier = opportunities[0]["id"]
        response = self.post("supply-opportunities/respond", {"opportunity_id": identifier, "action": "reviewed"})
        self.assertEqual(response.status_code, 200)
        refreshed = self.client.get("/api/commerce/supplier-intelligence", base_url=URL).json["opportunities"]
        self.assertEqual(next(item for item in refreshed if item["id"] == identifier)["supplier_response"], "reviewed")
        self.assertEqual(self.post("supply-opportunities/respond", {"opportunity_id": 99999, "action": "reviewed"}).status_code, 409)
        self.post("reset", {"confirm": True})
        view = self.client.get("/api/commerce/supplier-intelligence", base_url=URL).json
        self.assertEqual(view["clusters"], [])
        self.assertEqual(view["opportunities"], [])
        self.assertIsNone(view["insights"])
        self.assertEqual(view["market_overview"]["contributing_retailers"], 0)
        self.assertEqual(view["market_overview"]["active_clusters"], 0)


@unittest.skipUnless(os.environ.get("GEMDROP_REAL_AI") == "1" and os.environ.get("DEEPSEEK_API_KEY"),
                     "Set GEMDROP_REAL_AI=1 with DEEPSEEK_API_KEY to run the real model test")
class RealDeepSeekIntegrationTests(unittest.TestCase):
    """One real DeepSeek V4 Flash call path through the configured provider."""

    def test_real_product_intelligence_and_relationship(self):
        directory = tempfile.TemporaryDirectory()
        previous = app.app.config["COMMERCE_DB"]
        app.app.config["COMMERCE_DB"] = str(Path(directory.name) / "real.sqlite3")
        try:
            commerce.initialize(app.app.config["COMMERCE_DB"])
            key = os.environ["DEEPSEEK_API_KEY"].strip()
            image_path = Path(app.ROOT) / "assets" / "jewelry" / "diamond-studs.webp"
            with image_path.open("rb") as stream:
                encoded = app.prepare_image(stream)
            analysis = intelligence.analyse_product(app.deepseek_json, key, app.AI_MODEL, encoded,
                                                    "Two small round clear stones in a simple claw stud setting.")
            self.assertEqual(analysis["category"], "earrings")
            self.assertEqual(analysis["material_claim"], "unverified")
            self.assertTrue(analysis["visual_description"])
            with commerce.connect(app.app.config["COMMERCE_DB"]) as db:
                records = {record["id"]: record for record in commerce.product_records(db)}
            compared = intelligence.compare_products(app.deepseek_json, key, app.AI_MODEL,
                                                      records["design-6"], records["design-10"])
            self.assertIn(compared["relationship"], commerce.RELATIONSHIP_TYPES)
            self.assertTrue(0 <= compared["similarity_score"] <= 1)
            self.assertTrue(compared["explanation"])
        finally:
            app.app.config["COMMERCE_DB"] = previous
            directory.cleanup()


if __name__ == "__main__":
    unittest.main()
