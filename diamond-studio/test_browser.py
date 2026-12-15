import json
import logging
import re
import tempfile
import threading
import unittest
from pathlib import Path

from playwright.sync_api import expect, sync_playwright
from werkzeug.serving import make_server

import app
import commerce


PHOTO_RESULT = {
    "schema_version": 1, "observations": {"hand": "轮廓可见，受角度影响。", "face": None, "body": None},
    "style": "unknown", "design_scale": "delicate", "ring_shape": "elongated", "suggestion": "可尝试轻巧纵向设计。",
}
TEST_IMAGE = bytes.fromhex(
    "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c489"
    "0000000b49444154789c636000020000050001a5f645400000000049454e44ae426082"
)


class GemdropBrowserTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.directory = tempfile.TemporaryDirectory()
        cls.previous_db = app.app.config["COMMERCE_DB"]
        cls.previous_port = app.app.config["LOCAL_PORT"]
        app.app.config["COMMERCE_DB"] = str(Path(cls.directory.name) / "browser.sqlite3")
        commerce.initialize(app.app.config["COMMERCE_DB"])
        cls.server = make_server("127.0.0.1", 0, app.app, threaded=True)
        app.app.config["LOCAL_PORT"] = cls.server.server_port
        cls.host = f"127.0.0.1:{cls.server.server_port}"
        app.ALLOWED_HOSTS.add(cls.host)
        cls.url = f"http://{cls.host}"
        cls.log_level = logging.getLogger("werkzeug").level
        logging.getLogger("werkzeug").setLevel(logging.ERROR)
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()
        cls.playwright = sync_playwright().start()
        cls.browser = cls.playwright.chromium.launch()

    @classmethod
    def tearDownClass(cls):
        cls.browser.close()
        cls.playwright.stop()
        cls.server.shutdown()
        cls.server.server_close()
        cls.thread.join(timeout=5)
        app.ALLOWED_HOSTS.discard(cls.host)
        app.app.config.update(COMMERCE_DB=cls.previous_db, LOCAL_PORT=cls.previous_port)
        logging.getLogger("werkzeug").setLevel(cls.log_level)
        cls.directory.cleanup()

    def setUp(self):
        self.context = self.browser.new_context(viewport={"width": 1280, "height": 900})
        self.page = self.context.new_page()
        self.errors = []
        self.failed_assets = []
        self.page.on("pageerror", lambda error: self.errors.append(str(error)))
        self.context.route("https://**/*", lambda route: route.abort())
        response = self.context.request.post(self.url + "/api/commerce/reset",
                                            data={"confirm": True}, headers={"Origin": self.url})
        self.assertEqual(response.status, 200)
        self.page.on("response", lambda response: self.failed_assets.append(response.url)
                     if response.status >= 400 and "/api/" not in response.url else None)
        self.page.goto(self.url + "/#home")
        expect(self.page.locator("#start-button")).to_be_enabled()

    def tearDown(self):
        self.context.close()
        self.assertEqual(self.errors, [], "Unexpected JavaScript runtime errors")
        self.assertEqual(self.failed_assets, [], "Missing page assets")

    def visible_page(self, name, page=None):
        page = page or self.page
        expect(page.locator(f'[data-page="{name}"]')).to_be_visible()
        self.assertEqual(page.locator("[data-page]:visible").count(), 1)
        expect(page).to_have_url(re.compile(re.escape(self.url) + r"/(?:\?[^#]*)?#" + name + "$"))

    def enable_reservations(self, context=None):
        context = context or self.context

        def page_with_reservations(route):
            response = route.fetch()
            route.fulfill(response=response, body=response.text().replace(
                'data-reservations="hidden"', 'data-reservations="visible"'))

        context.route(re.compile(re.escape(self.url) + r"/(?:\?.*)?$"), page_with_reservations)
        if context == self.context:
            self.page.reload()
            expect(self.page.locator("#start-button")).to_be_enabled()

    def choose(self, mode, page=None):
        page = page or self.page
        page.locator("#privacy-consent").check()
        page.locator("#start-button").click()
        self.visible_page("choice", page)
        page.locator(f'[data-mode-choice="{mode}"]').click()
        self.visible_page(mode, page)

    def open_drop(self, page=None):
        page = page or self.page
        page.locator('[data-drop="minimal"]').click()
        self.visible_page("recommendations", page)

    def submit_find(self, query="", budget="300", category="unknown"):
        self.page.locator("#find-query").fill(query)
        self.page.locator('#find-form [name="maxBudget"]').fill(budget)
        self.page.locator('#find-form [name="category"]').select_option(category)
        self.page.locator('#find-form button[type="submit"]').click()

    def finish_questionnaire(self):
        self.page.locator("#photos-next").click()
        self.visible_page("preferences")
        for name in ("preferences", "lifestyle"):
            for _ in range(3):
                self.page.locator(f'[data-page="{name}"] [data-deck-action="next"]').click()
            self.page.locator(f'[data-page="{name}"] .deck-finish').click()
        self.visible_page("results")

    def no_overflow(self):
        self.assertTrue(self.page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1"))

    def open_photos(self):
        # The photo step is out of the demo path. Tests reveal the kept section in the DOM.
        self.page.evaluate("""() => {
          document.querySelectorAll('[data-page]').forEach((section) => { section.hidden = section.dataset.page !== 'photos'; });
          currentPage = 'photos';
        }""")
        expect(self.page.locator('[data-page="photos"]')).to_be_visible()
        self.page.wait_for_timeout(150)

    def upload(self):
        self.open_photos()
        self.page.locator('[data-photo="hand"]').set_input_files({
            "name": "test.png", "mimeType": "image/png", "buffer": TEST_IMAGE,
        })

    def test_privacy_check_survives_poll_and_guards_navigation(self):
        self.page.goto(self.url + "/#terminal")
        self.visible_page("home")
        self.page.locator("#privacy-consent").check()
        self.page.wait_for_timeout(3300)
        expect(self.page.locator("#privacy-consent")).to_be_checked()
        self.page.locator("#start-button").click()
        self.visible_page("choice")
        self.page.goto(self.url + "/#does-not-exist")
        self.visible_page("home")

    def test_toggling_privacy_before_submit_does_not_withdraw(self):
        posts = []
        self.page.on("request", lambda request: posts.append(request.post_data_json)
                     if request.method == "POST" and request.url.endswith("/api/commerce/consent") else None)
        self.page.locator("#privacy-consent").check()
        self.page.locator("#privacy-consent").uncheck()
        self.page.wait_for_timeout(400)
        self.assertEqual(posts, [])
        expect(self.page.locator("#privacy-consent")).not_to_be_checked()
        expect(self.page.locator("#system-notice")).to_be_empty()

    def test_toggling_saved_consent_keeps_preferences_and_privacy_notice_is_generic(self):
        self.choose("discover")
        self.open_drop()
        self.page.locator('[data-interest="saved"]').click()
        expect(self.page.locator("#system-notice")).to_contain_text("Saved.")
        self.page.locator('a.brand:visible').first.click()
        self.visible_page("home")
        posts = []
        self.page.on("request", lambda request: posts.append(request.post_data_json)
                     if request.method == "POST" and request.url.endswith("/api/commerce/consent") else None)
        self.page.locator("#privacy-consent").uncheck()
        self.page.locator("#privacy-consent").check()
        self.page.wait_for_timeout(400)
        self.assertEqual(posts, [])
        expect(self.page.locator("#privacy-consent")).to_be_checked()
        self.page.locator("#privacy-info").click()
        expect(self.page.locator("#privacy-notice")).to_contain_text("large language model")
        expect(self.page.locator("#privacy-notice")).to_contain_text("We protect your privacy")
        self.assertNotRegex(self.page.locator("#privacy-notice").inner_text(), r"DeepSeek|OpenAI|DPSK")
        expect(self.page.locator("#privacy-consent")).to_be_checked()
        self.page.goto(self.url + "/#gemid")
        expect(self.page.locator("#gemid-summary")).to_contain_text("1 taste signal")

    def test_leaving_card_while_exposure_pending_does_not_record_interest(self):
        pending = []
        interests = []

        def pause_exposure(route):
            if route.request.post_data_json["type"] == "shown":
                pending.append(route)
            else:
                interests.append(route.request.post_data_json)
                route.continue_()

        self.page.route("**/api/commerce/events", pause_exposure)
        self.choose("discover")
        self.open_drop()
        self.page.locator('[data-interest="right"]').click()
        self.page.locator('a.brand:visible').first.click()
        self.visible_page("home")
        self.assertEqual(len(pending), 1)
        pending[0].fulfill(json={"taste": {"weights": {}, "signal_count": 0}})
        self.page.wait_for_timeout(200)
        self.assertEqual(interests, [])
        expect(self.page.locator("#system-notice")).to_be_empty()

    def test_hidden_reservation_cancels_when_leaving_pending_exposure(self):
        self.enable_reservations()
        pending = []
        reservations = []
        self.page.route("**/api/commerce/events", lambda route: pending.append(route))
        self.page.on("request", lambda request: reservations.append(request.post_data_json)
                     if request.method == "POST" and request.url.endswith("/api/commerce/reserve") else None)
        self.choose("discover")
        self.open_drop()
        self.page.locator("#reserve-product").click()
        self.page.locator('a.brand:visible').first.click()
        self.visible_page("home")
        self.assertEqual(len(pending), 1)
        pending[0].fulfill(json={"taste": {"weights": {}, "signal_count": 0}})
        self.page.wait_for_timeout(200)
        self.assertEqual(reservations, [])
        expect(self.page.locator("#system-notice")).to_be_empty()

    def test_find_rejects_partial_budget_numbers(self):
        self.choose("find")
        for query in ("预算.5美元", "预算1e4", "预算50abc", "USD50abc", "预算-+50美元", "预算5万abc", "预算50,00美元"):
            with self.subTest(query=query):
                self.page.evaluate("location.hash = 'find'")
                self.visible_page("find")
                self.submit_find(query)
                expect(self.page.locator("#find-error")).not_to_be_empty()
                self.visible_page("find")
        for query in ("预算400港元", "预算$400", "budget 400", "USD 400", "USD400", "$400", "400美元", "HK$400", "HKD 400", "港币400"):
            with self.subTest(query=query):
                self.page.evaluate("location.hash = 'find'")
                self.visible_page("find")
                self.submit_find(query, budget="1")
                self.visible_page("terminal")
                expect(self.page.locator("#find-summary")).to_contain_text("HK$400")

    def test_ai_match_discards_result_when_preferences_change(self):
        self.page.clock.install()
        self.page.clock.pause_at(self.page.evaluate("Date.now()"))
        self.page.reload()
        self.choose("find")
        self.submit_find(budget="300", category="earrings")
        pending = []
        self.page.route("**/api/ai/match", lambda route: pending.append(route))
        self.page.locator(".ai-panel:visible summary").click()
        self.page.locator('[data-ai-consent="match"]').check()
        self.page.locator('[data-ai="match"]').click()
        self.page.locator('[data-interest="saved"]').click()
        expect(self.page.locator("#system-notice")).to_contain_text("Saved.")
        self.assertEqual(len(pending), 1)
        pending[0].fulfill(json={
            "schema_version": 1, "source": "model", "kind": "match",
            "analysis": {"matches": [{"id": identifier, "reason": "旧偏好分析"}
                                     for identifier in pending[0].request.post_data_json["ids"]]},
        })
        expect(self.page.locator('[data-ai="match"]')).to_be_enabled()
        expect(self.page.locator("#ai-match-result")).to_be_empty()
        expect(self.page.locator("#ai-match-status")).to_contain_text("Your choice changed")

    def test_ai_match_keeps_completed_interest_when_card_order_is_unchanged(self):
        self.page.clock.install()
        self.page.clock.pause_at(self.page.evaluate("Date.now()"))
        self.page.reload()
        self.choose("find")
        self.submit_find(category="earrings")
        self.page.locator('[data-interest="saved"]').click()
        expect(self.page.locator("#system-notice")).to_contain_text("Saved.")
        calls = []

        def respond(route):
            ids = route.request.post_data_json["ids"]
            calls.append(ids)
            route.fulfill(json={
                "schema_version": 1, "source": "model", "kind": "match",
                "analysis": {"matches": [{"id": identifier, "reason": "日常轻巧搭配"} for identifier in ids]},
            })

        self.page.route("**/api/ai/match", respond)
        self.page.locator(".ai-panel:visible summary").click()
        self.page.locator('[data-ai-consent="match"]').check()
        self.page.locator('[data-ai="match"]').click()
        expect(self.page.locator("#ai-match-result")).to_contain_text("日常轻巧搭配")
        expect(self.page.locator('[data-interest="saved"]')).to_be_disabled()
        self.page.locator('[data-ai="match"]').click()
        expect(self.page.locator('[data-ai="match"]')).to_be_enabled()
        expect(self.page.locator('[data-interest="saved"]')).to_be_disabled()
        self.assertEqual(len(calls), 1)
        metrics = self.context.request.get(self.url + "/api/commerce/dashboard").json()
        self.assertEqual(sum(item["shown"] for item in metrics["products"]), 1)
        self.assertEqual(sum(item["saved"] for item in metrics["products"]), 1)

    def test_changed_preferences_remove_cached_ai_reasons_from_cards(self):
        self.page.clock.install()
        self.page.clock.pause_at(self.page.evaluate("Date.now()"))
        self.page.reload()
        self.choose("find")
        self.submit_find(category="earrings")

        def respond(route):
            route.fulfill(json={
                "schema_version": 1, "source": "model", "kind": "match",
                "analysis": {"matches": [{"id": identifier, "reason": "旧偏好的搭配理由"}
                                         for identifier in route.request.post_data_json["ids"]]},
            })

        self.page.route("**/api/ai/match", respond)
        self.page.locator(".ai-panel:visible summary").click()
        self.page.locator('[data-ai-consent="match"]').check()
        self.page.locator('[data-ai="match"]').click()
        reason = self.page.locator("#products article .product-reason").first
        expect(reason).to_contain_text("旧偏好的搭配理由")
        self.page.locator('[data-interest="saved"]').click()
        expect(self.page.locator("#system-notice")).to_contain_text("Saved.")
        expect(self.page.locator("#ai-match-result")).to_be_empty()
        expect(reason).not_to_contain_text("旧偏好的搭配理由")
        expect(reason).to_contain_text("Sample price fits the budget")
        expect(self.page.locator('[data-interest="saved"]')).to_be_disabled()
        metrics = self.context.request.get(self.url + "/api/commerce/dashboard").json()
        self.assertEqual(sum(item["shown"] for item in metrics["products"]), 1)

    def test_changed_inventory_selection_immediately_hides_old_ai_labels(self):
        self.page.clock.install()
        self.page.clock.pause_at(self.page.evaluate("Date.now()"))
        self.page.reload()
        self.page.goto(self.url + "/#inventory")
        calls = []

        def respond(route):
            ids = route.request.post_data_json["ids"]
            calls.append(ids)
            route.fulfill(json={
                "schema_version": 1, "source": "model", "kind": "stock",
                "analysis": {"items": [{"id": identifier, "style": "minimal", "metal": "gold",
                                        "texture": "smooth", "occasion": "daily", "summary": "所选商品标签"}
                                       for identifier in ids]},
            })

        self.page.route("**/api/ai/stock", respond)
        self.page.locator(".ai-panel:visible summary").click()
        self.page.locator('[data-ai-consent="stock"]').check()
        self.page.locator('[data-ai="stock"]').click()
        expect(self.page.locator("#ai-stock-result")).to_contain_text("所选商品标签")
        self.page.locator("#inventory-products input").first.uncheck()
        expect(self.page.locator("#ai-stock-result")).to_be_empty()
        self.page.locator('[data-ai="stock"]').click()
        expect(self.page.locator("#ai-stock-result")).to_contain_text("所选商品标签")
        self.assertEqual([len(ids) for ids in calls], [9, 8])

    def test_old_poll_response_cannot_erase_saved_preferences(self):
        self.page.clock.install()
        self.page.clock.pause_at(self.page.evaluate("Date.now()"))
        self.page.reload()
        self.choose("discover")
        self.open_drop()
        previous = self.context.request.get(self.url + "/api/commerce/state").json()
        pending = []
        self.page.route("**/api/commerce/state", lambda route: pending.append(route))
        self.page.clock.fast_forward(3001)
        self.page.wait_for_timeout(100)
        self.assertEqual(len(pending), 1)
        self.page.locator('[data-interest="saved"]').click()
        expect(self.page.locator("#system-notice")).to_contain_text("Saved.")
        pending[0].fulfill(json=previous)
        self.page.locator('a[href="#gemid"]:visible').first.click()
        expect(self.page.locator("#gemid-summary")).to_contain_text("1 taste signal")

    def test_last_card_prevents_conflicting_or_repeated_interest(self):
        self.choose("find")
        self.submit_find(budget="300", category="earrings")
        self.visible_page("terminal")
        expect(self.page.locator("#product-status")).to_have_text("1 / 1")
        self.page.locator('[data-interest="right"]').click()
        expect(self.page.locator("#system-notice")).to_contain_text("Liked.")
        expect(self.page.locator('[data-interest="right"]')).to_be_disabled()
        expect(self.page.locator('[data-interest="passed"]')).to_be_disabled()
        self.page.locator('[data-interest="saved"]').click()
        expect(self.page.locator("#system-notice")).to_contain_text("Saved.")
        expect(self.page.locator('[data-interest="saved"]')).to_be_disabled()

    def test_privacy_input_waits_for_initial_state(self):
        pending = []
        previous = self.context.request.get(self.url + "/api/commerce/state").json()
        self.page.route("**/api/commerce/state", lambda route: pending.append(route))
        self.page.reload()
        try:
            expect(self.page.locator("#privacy-consent")).to_be_disabled()
            expect(self.page.locator("#start-button")).to_be_disabled()
        finally:
            self.assertEqual(len(pending), 1)
            pending[0].fulfill(json=previous)
        expect(self.page.locator("#privacy-consent")).to_be_enabled()

    def test_old_dashboard_response_cannot_restore_reset_counts(self):
        self.page.clock.install()
        self.page.clock.pause_at(self.page.evaluate("Date.now()"))
        self.page.reload()
        self.choose("discover")
        self.open_drop()
        self.page.locator('[data-interest="saved"]').click()
        expect(self.page.locator("#system-notice")).to_contain_text("Saved.")
        self.page.locator('a[href="#inventory"]:visible').click()
        expect(self.page.locator("#dashboard-totals")).to_contain_text(re.compile(r"1\s*Views"))
        previous = self.context.request.get(self.url + "/api/commerce/dashboard").json()
        pending = []

        def pause_first_dashboard(route):
            if not pending:
                pending.append(route)
            else:
                route.continue_()

        self.page.route("**/api/commerce/dashboard", pause_first_dashboard)
        self.page.locator("#refresh-dashboard").click()
        self.page.locator("#reset-demo").click()
        expect(self.page.locator("#reset-demo")).to_be_enabled()
        expect(self.page.locator("#dashboard-totals")).to_contain_text(re.compile(r"0\s*Views"))
        self.assertEqual(len(pending), 1)
        pending[0].fulfill(json=previous)
        self.page.wait_for_timeout(200)
        expect(self.page.locator("#dashboard-totals")).to_contain_text(re.compile(r"0\s*Views"))

    def test_withdrawal_from_another_tab_clears_local_photos_and_navigation(self):
        self.page.clock.install()
        self.page.clock.pause_at(self.page.evaluate("Date.now()"))
        self.page.reload()
        self.choose("discover")
        self.upload()
        response = self.context.request.post(self.url + "/api/commerce/consent",
                                            data={"accepted": False}, headers={"Origin": self.url})
        self.assertEqual(response.status, 200)
        self.page.clock.fast_forward(3001)
        self.visible_page("home")
        self.assertEqual(self.page.locator('[data-photo="hand"]').evaluate("input => input.files.length"), 0)
        expect(self.page.locator("#upload-hand")).not_to_have_class(re.compile("has-image"))
        expect(self.page.locator("#privacy-consent")).not_to_be_checked()

    def test_old_ai_result_is_not_restored_after_withdrawal_and_new_consent(self):
        self.choose("discover")
        self.open_drop()
        self.page.locator('[data-interest="saved"]').click()
        expect(self.page.locator("#system-notice")).to_contain_text("Saved.")
        previous = self.context.request.get(self.url + "/api/commerce/state").json()
        pending = []
        self.page.route("**/api/ai/profile", lambda route: pending.append(route))
        self.page.locator('a[href="#gemid"]:visible').first.click()
        self.page.locator('.ai-panel:has([data-ai="profile"]) summary').click()
        self.page.locator('[data-ai-consent="profile"]').check()
        self.page.locator('[data-ai="profile"]').click()
        self.page.locator('a.brand:visible').first.click()
        self.page.locator("#withdraw-consent").click()
        expect(self.page.locator("#system-notice")).to_contain_text("Consent withdrawn")
        self.choose("discover")
        self.open_drop()
        self.page.locator('[data-interest="saved"]').click()
        expect(self.page.locator("#system-notice")).to_contain_text("Saved.")
        self.page.locator('a[href="#gemid"]:visible').first.click()
        self.assertEqual(len(pending), 1)
        pending[0].fulfill(json={
            "schema_version": 1, "source": "model", "kind": "profile",
            "analysis": {"title": "旧画像", "summary": "撤回前的旧分析", "style": "unknown",
                         "evidence": [{"tag": next(iter(previous["taste"]["weights"])), "reason": "旧记录"}]},
        })
        expect(self.page.locator('[data-ai="profile"]')).to_be_enabled()
        expect(self.page.locator("#ai-profile-result")).to_be_empty()

    def test_discover_buttons_and_swipe_update_interest(self):
        self.choose("discover")
        self.assertEqual(self.page.locator("#discover-drops article").count(), 3)
        self.open_drop()
        expect(self.page.locator("#reserve-product")).to_be_visible()
        expect(self.page.locator("#price-tiers span").first).to_be_visible()
        card = self.page.locator('#products article[data-stack-position="0"]')
        box = card.bounding_box()
        assert box is not None
        self.page.mouse.move(box["x"] + box["width"] / 2, box["y"] + 100)
        self.page.mouse.down()
        self.page.mouse.move(box["x"] + box["width"] / 2 + 110, box["y"] + 100, steps=8)
        self.page.mouse.up()
        expect(self.page.locator("#product-status")).to_contain_text("2 /")
        self.page.locator('[data-interest="saved"]').click()
        expect(self.page.locator("#system-notice")).to_contain_text("Saved.")
        self.page.locator('a[href="#gemid"]:visible').first.click()
        self.visible_page("gemid")
        expect(self.page.locator("#gemid-summary")).to_contain_text("2 taste signals")
        self.page.locator("#gemid-back").click()
        self.visible_page("discover")

    def test_skipped_design_is_not_reported_as_missing_preferences(self):
        self.choose("find")
        self.submit_find(category="earrings")
        self.page.locator('[data-interest="passed"]').click()
        expect(self.page.locator("#system-notice")).to_contain_text("Skipped.")
        self.page.locator('a[href="#gemid"]:visible').first.click()
        self.visible_page("gemid")
        state = self.context.request.get(self.url + "/api/commerce/state").json()
        self.assertEqual(state["taste"]["signal_count"], 1)
        self.assertTrue(all(weight < 0 for weight in state["taste"]["weights"].values()))
        expect(self.page.locator("#gemid-summary")).to_contain_text("1 taste signal")
        expect(self.page.locator("#gemid-summary")).not_to_contain_text("No taste signals yet")

    def test_skipped_design_weights_lower_subsequent_find_ranking(self):
        self.choose("discover")
        self.open_drop()
        skipped = self.page.locator('#products article[data-stack-position="0"]').get_attribute("data-product-id")
        self.page.locator('[data-interest="passed"]').click()
        expect(self.page.locator("#system-notice")).to_contain_text("Skipped.")
        self.page.locator('a[href="#find"]:visible').click()
        self.visible_page("find")
        self.submit_find()
        self.visible_page("terminal")
        ranked = self.page.evaluate("rank({...findContext.answers, metal:'unknown', outfit:'unknown'}).map(({id, score}) => ({id, score}))")
        skipped_score = next(item["score"] for item in ranked if item["id"] == skipped)
        self.assertNotEqual(ranked[0]["id"], skipped)
        self.assertGreater(ranked[0]["score"], skipped_score)

    def test_photo_completion_restores_report_link_after_leaving_page(self):
        self.page.clock.install()
        self.page.clock.pause_at(self.page.evaluate("Date.now()"))
        self.page.reload()
        self.choose("discover")
        pending = []
        self.page.route("**/api/analyze-photos", lambda route: pending.append(route))
        self.upload()
        self.finish_questionnaire()
        self.page.locator("#results-next").click()
        expect(self.page.locator("#results-next")).to_have_attribute("aria-disabled", "true")
        self.page.locator('a[href="#gemid"]:visible').first.click()
        self.visible_page("gemid")
        self.assertEqual(len(pending), 1)
        pending[0].fulfill(json=PHOTO_RESULT)
        expect(self.page.locator('[data-page="results"] .photo-analysis-status')).to_have_attribute(
            "data-analysis-state", "ready")
        self.visible_page("gemid")
        self.page.go_back()
        self.visible_page("results")
        expect(self.page.locator("#results-next")).to_have_text("See matched designs →")
        self.assertIsNone(self.page.locator("#results-next").get_attribute("aria-disabled"))
        self.page.locator("#results-next").click()
        self.visible_page("recommendations")

    def test_cross_mode_link_history_and_refresh_are_safe(self):
        self.choose("discover")
        self.open_drop()
        self.page.go_back()
        self.visible_page("discover")
        self.page.go_forward()
        self.visible_page("recommendations")
        self.page.locator('a[href="#find"]:visible').click()
        self.visible_page("find")
        self.submit_find()
        self.visible_page("terminal")
        self.page.reload()
        self.visible_page("choice")
        self.page.goto(self.url + "/#market")
        self.visible_page("choice")

    def test_find_strict_budget_type_and_empty_result(self):
        self.choose("find")
        self.submit_find("送朋友的生日礼物，预算300美元，简约耳饰")
        self.visible_page("terminal")
        products = self.page.locator("#products article")
        self.assertGreater(products.count(), 0)
        for card in products.all():
            self.assertEqual(card.get_attribute("data-category"), "earrings")
            price = card.get_attribute("data-price")
            assert price is not None
            self.assertLessEqual(float(price), 400)
        self.page.locator("#terminal-back").click()
        self.submit_find(budget="1", category="ring")
        self.visible_page("terminal")
        expect(self.page.locator("#product-empty")).to_be_visible()
        expect(self.page.locator("#reserve-product")).to_be_disabled()

    def test_find_bracelet_with_usd_budget_and_stock_photo_disclosure(self):
        self.choose("find")
        self.submit_find("想要日常手链，预算HK$300")
        self.visible_page("terminal")
        expect(self.page.locator("#find-summary")).to_contain_text("Bracelet")
        expect(self.page.locator("#find-summary")).to_contain_text("HK$300")
        cards = self.page.locator("#products article")
        self.assertGreater(cards.count(), 0)
        for card in cards.all():
            self.assertEqual(card.get_attribute("data-category"), "bracelet")
            price = card.get_attribute("data-price")
            assert price is not None
            self.assertLessEqual(float(price), 400)
        expect(self.page.locator("#catalog-source")).to_contain_text("capsule price is a demo sample")
        expect(self.page.locator("#catalog-source")).to_contain_text("not a paid order")

    def test_questionnaire_budget_limits_include_cheaper_items_and_boundaries(self):
        self.choose("find")
        tiers = self.page.evaluate("""() => Object.fromEntries(['low','mid','high'].map(budget => [
          budget, rank({category:'unknown', style:'unknown', occasion:'unknown', metal:'unknown',
                        outfit:'unknown', budget}).map(product => product.price)
        ]))""")
        self.assertTrue(all(price <= 150 for price in tiers["low"]))
        for price in (200, 220, 300):
            self.assertIn(price, tiers["mid"])
        self.assertTrue(all(price <= 300 for price in tiers["mid"]))
        for price in (350, 360, 380, 400):
            self.assertIn(price, tiers["high"])
        self.assertTrue(all(price <= 500 for price in tiers["high"]))

    def test_explicit_preferences_outrank_history_and_photo_with_stable_ties(self):
        self.choose("find")
        result = self.page.evaluate("""() => {
          state.taste.weights = {'style:bold':1000, 'style:minimal':-1000, 'occasion:social':1000,
            'occasion:daily':-1000, 'metal:silver':1000, 'metal:gold':-1000, 'texture:organic':1000};
          const answers = {category:'earrings', maxBudget:400, style:'minimal', occasion:'daily', metal:'unknown'};
          const vision = {style:'bold', design_scale:'statement', ring_shape:'unknown'};
          const ranked = rank(answers, vision);
          const repeat = rank(answers, vision);
          state.taste.weights = {'style:minimal':1000, 'metal:silver':1000, 'texture:smooth':1000,
            'occasion:daily':1000, 'style:bold':-1000, 'metal:gold':-1000, 'texture:organic':-1000};
          const close = rank({category:'ring', maxBudget:400, style:'minimal', occasion:'unknown',
            metal:'gold', outfit:'unknown'}, {style:'minimal', design_scale:'delicate', ring_shape:'unknown'});
          return {ids:ranked.map(p=>p.id), repeat:repeat.map(p=>p.id), prices:ranked.map(p=>p.price),
            close:close.map(p=>p.id)};
        }""")
        self.assertEqual(result["ids"], ["design-6", "design-9"])
        self.assertEqual(result["ids"], result["repeat"])
        self.assertTrue(all(price <= 400 for price in result["prices"]))
        self.assertLess(result["close"].index("design-3"), result["close"].index("design-1"))

    def test_find_rejects_currency_and_conflicting_inputs(self):
        self.choose("find")
        for query in ("预算500元", "CNY 50", "€50", "GBP 50", "预算50美元，预算80美元", "预算五十美元", "戒指和项链"):
            with self.subTest(query=query):
                self.submit_find(query)
                self.visible_page("find")
                expect(self.page.locator("#find-error")).not_to_be_empty()

    def test_two_browsers_share_unlock_cancel_and_dashboard(self):
        self.enable_reservations()
        self.choose("discover")
        self.open_drop()
        self.page.locator("#reserve-product").click()
        expect(self.page.locator("#reserve-product")).to_have_text("Cancel reservation")
        second_context = self.browser.new_context()
        self.enable_reservations(second_context)
        try:
            second = second_context.new_page()
            second.on("pageerror", lambda error: self.errors.append(str(error)))
            second.goto(self.url + "/#home")
            self.choose("discover", second)
            self.open_drop(second)
            expect(second.locator("#reservation-progress")).to_contain_text("1 / 6")
            second.locator("#reserve-product").click()
            expect(second.locator("#reservation-progress")).to_contain_text("2 / 6")
            expect(self.page.locator("#reservation-progress")).to_contain_text("2 / 6", timeout=7000)
            expect(self.page.locator("#products article").first.locator(".product-bottom strong")).to_have_text(
                second.locator("#products article").first.locator(".product-bottom strong").inner_text())
            self.page.locator("#reserve-product").click()
            expect(second.locator("#reservation-progress")).to_contain_text("1 / 6", timeout=7000)
            self.page.locator('a[href="#inventory"]:visible').click()
            self.visible_page("inventory")
            expect(self.page.locator("#dashboard-totals")).to_contain_text(re.compile(r"1\s*Reservations"))
            self.page.locator("#reset-demo").click()
            expect(self.page.locator("#dashboard-totals")).to_contain_text(re.compile(r"0\s*Reservations"))
            # The second page keeps its open card, and the reset count shows there.
            expect(second.locator("#reservation-progress")).to_contain_text("0 / 6", timeout=7000)
        finally:
            second_context.close()

    def test_inventory_grouping_zero_metrics_and_selection_error(self):
        self.page.goto(self.url + "/#inventory")
        self.visible_page("inventory")
        self.page.locator("#generate-drops").click()
        self.assertEqual(self.page.locator("#inventory-drops article").count(), 3)
        content = self.page.locator("#inventory-json").text_content()
        assert content is not None
        output = json.loads(content)
        self.assertEqual(output["inventory_count"], 9)
        self.assertEqual(sum(len(drop["product_ids"]) for drop in output["drops"]), 9)
        self.assertEqual(self.page.locator("#dashboard-rows tr").count(), 9)
        expect(self.page.locator("#dashboard-rows tr").first.locator("td").nth(3)).to_have_text("—")
        self.page.locator("#inventory-select-all").click()
        self.page.locator("#generate-drops").click()
        expect(self.page.locator("#inventory-error")).to_contain_text("Choose at least one design")
        expect(self.page.locator("#inventory-output")).to_be_hidden()

    def test_questionnaire_without_photos_works_in_both_modes(self):
        for mode in ("discover", "find"):
            with self.subTest(mode=mode):
                self.page.goto(self.url + "/#home")
                self.choose(mode)
                self.open_photos()
                self.finish_questionnaire()
                expect(self.page.locator("#profile-description")).to_contain_text("not a claim about your personality")
                self.page.locator("#results-next").click()
                self.visible_page("terminal" if mode == "find" else "recommendations")
                self.assertGreater(self.page.locator("#products article").count(), 0)

    def test_photo_structured_success_is_reused(self):
        calls = []
        self.page.route("**/api/analyze-photos", lambda route: (
            calls.append(route.request.url), route.fulfill(json=PHOTO_RESULT)))
        self.choose("discover")
        self.upload()
        self.finish_questionnaire()
        expect(self.page.locator('[data-page="results"] .photo-analysis-status')).to_have_attribute("data-analysis-state", "ready")
        self.page.locator("#results-next").click()
        self.visible_page("recommendations")
        self.page.locator("#recommendations-back").click()
        self.visible_page("results")
        self.page.locator("#results-next").click()
        self.visible_page("recommendations")
        self.assertEqual(len(calls), 1)

    def test_photo_clues_require_confirmation_and_can_be_removed(self):
        self.page.route("**/api/analyze-photos", lambda route: route.fulfill(json=PHOTO_RESULT))
        self.choose("discover")
        self.upload()
        self.finish_questionnaire()
        expect(self.page.locator("#photo-choice")).to_be_visible()
        expect(self.page.locator("#photo-clues")).to_contain_text("light")
        expect(self.page.locator("#photo-clues")).to_contain_text("long")
        expect(self.page.locator("#photo-confirm")).not_to_be_checked()
        before = self.page.evaluate("selected.map(product => product.id)")
        self.page.locator("#photo-confirm").check()
        confirmed = self.page.evaluate("selected.map(product => product.id)")
        self.assertNotEqual(before, confirmed)
        self.assertTrue(self.page.evaluate("selected.some(product => product.reasons.some(reason => reason.includes('confirmed')))"))
        self.page.locator("#photo-confirm").uncheck()
        self.assertEqual(before, self.page.evaluate("selected.map(product => product.id)"))
        self.page.locator("#photo-confirm").check()
        self.page.locator('a[href="#preferences"]:visible').click()
        self.visible_page("preferences")
        self.page.locator('[data-page="preferences"] .deck-finish').click()
        self.page.locator('[data-page="lifestyle"] .deck-finish').click()
        self.visible_page("results")
        expect(self.page.locator("#photo-confirm")).not_to_be_checked()
        self.assertEqual(before, self.page.evaluate("selected.map(product => product.id)"))

    def test_photo_analysis_uses_saved_authorization_not_unsaved_checkbox(self):
        calls = []
        self.page.route("**/api/analyze-photos", lambda route: (
            calls.append(route.request.url), route.fulfill(json=PHOTO_RESULT)))
        self.choose("discover")
        self.page.locator('a.brand:visible').first.click()
        self.visible_page("home")
        self.page.locator("#privacy-consent").uncheck()
        self.assertTrue(self.context.request.get(self.url + "/api/commerce/state").json()["consent"])
        self.page.evaluate("location.hash = 'discover'")
        self.visible_page("discover")
        self.upload()
        self.finish_questionnaire()
        self.assertEqual(len(calls), 1, "Explicitly continuing with photos must use the saved authorization")
        expect(self.page.locator('[data-page="results"] .photo-analysis-status')).to_have_attribute(
            "data-analysis-state", "ready")
        self.page.locator("#results-next").click()
        self.visible_page("recommendations")

    def test_find_questionnaire_summary_matches_actual_recommendation_conditions(self):
        self.choose("find")
        self.submit_find(category="earrings")
        self.visible_page("terminal")
        expect(self.page.locator("#find-summary")).to_contain_text("Earrings")
        self.page.locator("#terminal-back").click()
        self.visible_page("find")
        self.open_photos()
        self.page.locator("#photos-next").click()
        self.visible_page("preferences")
        self.page.locator('[data-page="preferences"] [name="category"][value="ring"]').check()
        for _ in range(3):
            self.page.locator('[data-page="preferences"] [data-deck-action="next"]').click()
        self.page.locator('[data-page="preferences"] [name="budget"][value="high"]').check()
        self.page.locator('[data-page="preferences"] .deck-finish').click()
        for _ in range(3):
            self.page.locator('[data-page="lifestyle"] [data-deck-action="next"]').click()
        self.page.locator('[data-page="lifestyle"] .deck-finish').click()
        self.visible_page("results")
        self.page.locator("#results-next").click()
        self.visible_page("terminal")
        cards = self.page.locator("#products article")
        self.assertGreater(cards.count(), 0)
        for card in cards.all():
            self.assertEqual(card.get_attribute("data-category"), "ring")
            price = card.get_attribute("data-price")
            assert price is not None
            self.assertLessEqual(float(price), 500)
        expect(self.page.locator("#find-summary")).to_contain_text("Ring")
        expect(self.page.locator("#find-summary")).to_contain_text("HK$500")
        expect(self.page.locator("#find-summary")).not_to_contain_text("Earrings")

    def test_invalid_photo_result_then_retry(self):
        calls = []

        def respond(route):
            calls.append(route.request.url)
            route.fulfill(json={} if len(calls) == 1 else PHOTO_RESULT)

        self.page.route("**/api/analyze-photos", respond)
        self.choose("discover")
        self.upload()
        self.finish_questionnaire()
        expect(self.page.locator('[data-page="results"] .photo-analysis-status')).to_have_attribute("data-analysis-state", "error")
        self.page.locator('[data-page="results"] .retry-photo-analysis').click()
        expect(self.page.locator('[data-page="results"] .photo-analysis-status')).to_have_attribute("data-analysis-state", "ready")
        self.page.locator("#results-next").click()
        self.visible_page("recommendations")
        self.assertEqual(len(calls), 2)

    def test_failed_photo_analysis_can_continue_without_external_service(self):
        self.page.route("**/api/analyze-photos", lambda route: route.fulfill(status=503, json={
            "error": "尚未配置服务", "code": "NOT_CONFIGURED"}))
        self.choose("find")
        self.upload()
        self.finish_questionnaire()
        expect(self.page.locator('[data-page="results"] .photo-analysis-status')).to_have_attribute("data-analysis-state", "error")
        self.page.locator("#questionnaire-only").click()
        self.page.locator("#results-next").click()
        self.visible_page("terminal")
        self.assertGreater(self.page.locator("#products article").count(), 0)

    def test_photo_timeout_at_45_seconds_and_questionnaire_exit(self):
        self.page.clock.install()
        pending = []
        self.page.route("**/api/analyze-photos", lambda route: pending.append(route))
        self.choose("discover")
        self.upload()
        self.finish_questionnaire()
        self.page.clock.fast_forward(45001)
        pending[0].abort()
        expect(self.page.locator('[data-page="results"] .photo-analysis-status')).to_have_attribute("data-analysis-state", "error")
        expect(self.page.locator('[data-page="results"] .photo-analysis-status')).to_contain_text("45 seconds")
        self.page.locator("#questionnaire-only").click()
        self.page.locator("#results-next").click()
        self.visible_page("recommendations")
        self.assertEqual(len(pending), 1)

    def test_withdraw_consent_clears_own_reservation(self):
        self.enable_reservations()
        self.choose("discover")
        self.open_drop()
        self.page.locator("#reserve-product").click()
        expect(self.page.locator("#reserve-product")).to_have_text("Cancel reservation")
        self.page.locator('a.brand:visible').first.click()
        self.visible_page("home")
        self.page.locator("#withdraw-consent").click()
        expect(self.page.locator("#system-notice")).to_contain_text("Consent withdrawn")
        self.assertNotIn("已提交的照片", self.page.locator("#system-notice").inner_text())
        self.page.goto(self.url + "/#discover")
        self.visible_page("home")
        self.choose("discover")
        self.open_drop()
        expect(self.page.locator("#reservation-progress")).to_contain_text("0 / 6")

    def test_mobile_routes_images_and_overflow(self):
        for width in (320, 390, 768):
            with self.subTest(width=width):
                self.page.set_viewport_size({"width": width, "height": 844})
                self.page.goto(self.url + "/#home")
                self.no_overflow()
                self.choose("discover")
                self.no_overflow()
                self.open_drop()
                self.no_overflow()
                self.page.locator('a[href="#inventory"]:visible').click()
                self.visible_page("inventory")
                self.no_overflow()
                self.assertTrue(self.page.locator("#inventory-products img").evaluate_all(
                    "images => images.every(image => image.complete && image.naturalWidth > 0)"))
                self.page.goto(self.url + "/#choice")
                self.page.locator('[data-mode-choice="find"]').click()
                self.visible_page("find")
                self.no_overflow()
                self.submit_find()
                self.visible_page("terminal")
                self.no_overflow()

    def test_three_optional_ai_buttons_cache_and_match_without_new_candidates(self):
        calls = []

        def respond(route):
            kind = route.request.url.rsplit("/", 1)[1]
            payload = route.request.post_data_json
            calls.append(kind)
            if kind == "stock":
                analysis = {"items": [{"id": identifier, "style": "minimal", "metal": "gold",
                                      "texture": "smooth", "occasion": "daily", "summary": "可见轻巧线条"} for identifier in payload["ids"]]}
            elif kind == "profile":
                analysis = {"title": "轻巧偏好", "summary": "从实际选择归纳。", "style": "minimal",
                            "evidence": [{"tag": "style:minimal", "reason": "有喜欢记录。"}]}
            else:
                analysis = {"matches": [{"id": identifier, "reason": f"{identifier} 的搭配理由"} for identifier in reversed(payload["ids"])]}
            route.fulfill(json={"schema_version": 1, "source": "model", "kind": kind, "analysis": analysis})

        self.page.route("**/api/ai/*", respond)
        self.page.goto(self.url + "/#inventory")
        self.page.locator(".ai-panel:visible summary").click()
        self.page.locator('[data-ai-consent="stock"]').check()
        self.page.locator('[data-ai="stock"]').click()
        expect(self.page.locator("#ai-stock-result")).to_contain_text("Model visual tags")
        self.page.locator('[data-ai="stock"]').click()
        self.assertEqual(calls, ["stock"])
        self.page.goto(self.url + "/#home")
        self.choose("discover")
        self.open_drop()
        self.page.locator('[data-interest="right"]').click()
        expect(self.page.locator("#system-notice")).to_contain_text("Liked.")
        self.page.locator('a[href="#gemid"]:visible').first.click()
        self.page.locator('.ai-panel:has([data-ai="profile"]) summary').click()
        self.page.locator('[data-ai-consent="profile"]').check()
        self.page.locator('[data-ai="profile"]').click()
        expect(self.page.locator("#ai-profile-result")).to_contain_text("从实际选择归纳")
        self.page.goto(self.url + "/#find")
        self.submit_find()
        self.visible_page("terminal")
        before = self.page.locator("#products article").evaluate_all("cards=>cards.map(card=>card.dataset.productId)")
        self.page.locator(".ai-panel:visible summary").click()
        self.page.locator('[data-ai-consent="match"]').check()
        self.page.locator('[data-ai="match"]').click()
        expect(self.page.locator("#ai-match-result")).to_contain_text("Model match note")
        after = self.page.locator("#products article").evaluate_all("cards=>cards.map(card=>card.dataset.productId)")
        self.assertEqual(after, before)
        for card in self.page.locator("#products article").all():
            identifier = card.get_attribute("data-product-id")
            expect(card.locator(".product-reason")).to_contain_text(f"{identifier} 的搭配理由")
        self.assertEqual(calls, ["stock", "profile", "match"])

    def test_optional_ai_error_preserves_local_demo(self):
        self.page.route("**/api/ai/*", lambda route: route.fulfill(status=503, json={
            "error": "未配置大模型", "code": "NOT_CONFIGURED"}))
        self.page.goto(self.url + "/#inventory")
        self.page.locator(".ai-panel:visible summary").click()
        self.page.locator('[data-ai-consent="stock"]').check()
        self.page.locator('[data-ai="stock"]').click()
        expect(self.page.locator("#ai-stock-status")).to_contain_text("Analysis not finished")
        self.page.locator("#generate-drops").click()
        self.assertEqual(self.page.locator("#inventory-drops article").count(), 3)
        self.page.goto(self.url + "/#home")
        self.choose("find")
        self.submit_find()
        self.visible_page("terminal")
        self.page.locator(".ai-panel:visible summary").click()
        self.page.locator('[data-ai-consent="match"]').check()
        self.page.locator('[data-ai="match"]').click()
        expect(self.page.locator("#ai-match-status")).to_contain_text("keep browsing")
        self.page.locator('[data-interest="saved"]').click()
        expect(self.page.locator("#system-notice")).to_contain_text("Saved.")
        expect(self.page.locator("#reserve-product")).to_be_visible()

    def test_invitation_opens_same_item_for_another_browser_and_client_dashboard(self):
        self.enable_reservations()
        self.page.evaluate("""() => {
          Object.defineProperty(navigator, 'share', {value: undefined, configurable:true});
          Object.defineProperty(navigator, 'clipboard', {value: {writeText: () => Promise.reject(new Error('manual copy test'))}, configurable:true});
        }""")
        self.assertEqual(self.page.locator(".home-bottom").count(), 0)
        self.choose("discover")
        self.open_drop()
        self.page.locator("#reserve-product").click()
        expect(self.page.locator("#reserve-product")).to_have_text("Cancel reservation")
        identifier = self.page.locator('#products article[data-stack-position="0"]').get_attribute("data-product-id")
        assert identifier is not None
        self.page.locator("#invite-friends").click()
        expect(self.page.locator("#invite-text")).to_be_visible()
        text = self.page.locator("#invite-text").input_value()
        self.assertIn("No payment, no shipping", text)
        url = text.splitlines()[-1]
        self.assertIn("?item=" + identifier, url)
        context = self.browser.new_context()
        self.enable_reservations(context)
        try:
            second = context.new_page()
            second.on("pageerror", lambda error: self.errors.append(str(error)))
            second.goto(url)
            expect(second.locator("#invite-notice")).to_contain_text("A friend invited you")
            second.locator("#privacy-consent").check()
            second.locator("#start-button").click()
            expect(second.locator('[data-page="recommendations"]')).to_be_visible()
            self.assertEqual(second.locator('#products article[data-stack-position="0"]').get_attribute("data-product-id"), identifier)
            second.locator("#reserve-product").click()
            expect(second.locator("#reservation-progress")).to_contain_text("2 / 6")
            expect(self.page.locator("#reservation-progress")).to_contain_text("2 / 6", timeout=7000)
            self.page.locator('a[href="#gemid"]:visible').first.click()
            self.visible_page("gemid")
            self.assertEqual(self.page.locator("#my-reservations .reservation-tile").count(), 1)
        finally:
            context.close()

    def test_reservations_across_pages_and_tiered_price(self):
        requests = []
        self.page.on("request", lambda request: requests.append(request.url))

        def discounted_state(route):
            response = route.fetch()
            result = response.json()
            result["products"][0].update(quantity=4, current_price=1, reserved=True)
            route.fulfill(json=result)

        self.page.route("**/api/commerce/state", discounted_state)
        self.page.reload()
        label = self.page.locator(".start-consent").inner_text()
        self.assertIn("personalised recommendations", label)
        self.assertNotRegex(label, r"(?i)demo|reserv|case size|payment|shipping")
        self.choose("discover")
        self.open_drop()
        expect(self.page.locator("#reservation-progress")).to_contain_text("4 / 6", timeout=7000)
        for selector in ("#reserve-product", "#invite-friends", "#price-tiers", "#capsule-rule"):
            expect(self.page.locator(selector)).to_be_visible()
        expect(self.page.locator("#supplier-deadline")).to_be_hidden()
        expect(self.page.locator("#drop-window")).to_be_hidden()
        expect(self.page.locator("#reserve-product")).to_have_text("Cancel reservation")
        expect(self.page.locator("#products article").first.locator(".product-bottom strong")).to_have_text("HK$200")
        expect(self.page.locator('[data-page="recommendations"]')).to_contain_text("reserve")
        self.page.locator('a[href="#gemid"]:visible').first.click()
        expect(self.page.locator(".client-reservations")).to_be_visible()
        self.page.goto(self.url + "/#find")
        self.submit_find()
        self.visible_page("terminal")
        expect(self.page.locator("#reserve-product")).to_be_visible()
        self.page.locator('a[href="#inventory"]:visible').first.click()
        self.visible_page("inventory")
        self.assertEqual(self.page.locator(".supplier-dashboard .dashboard-scroll").first.locator("th:visible").count(), 8)
        self.assertEqual(self.page.locator("#dashboard-rows tr").first.locator("td").count(), 8)
        self.assertFalse(any("/api/commerce/reserve" in url for url in requests))

    def test_home_is_the_editorial_landing_and_supplier_studio_stays_clean(self):
        self.page.goto(self.url)
        self.visible_page("home")
        expect(self.page.locator("#start-button")).to_be_visible()
        expect(self.page.locator(".nav-primary")).to_be_visible()
        self.assertEqual(self.page.locator('a[href="#photos"]').count(), 0)
        expect(self.page.locator(".drop-timing")).to_be_hidden()
        expect(self.page.locator("#drop-timing-rows")).to_be_hidden()
        self.page.goto(self.url + "/supplier")
        expect(self.page.locator('[data-page="inventory"]')).to_be_visible()
        expect(self.page).to_have_url(self.url + "/supplier#inventory")
        expect(self.page.locator("#dashboard-totals")).to_be_visible()
        self.page.goto(self.url + "/#photos")
        expect(self.page.locator('[data-page="photos"]')).to_be_hidden()
        self.assertEqual(self.page.locator(".dashboard-scroll:visible").count(), 1)

    def test_invitation_link_activates_reservation_flow(self):
        self.page.goto(self.url + "/?item=design-1#home")
        expect(self.page.locator("#invite-notice")).to_contain_text("A friend invited you")
        expect(self.page.locator("#start-button")).to_contain_text("See the invite")
        self.page.locator("#privacy-consent").check()
        self.page.locator("#start-button").click()
        self.visible_page("recommendations")
        self.assertEqual(self.page.locator('#products article[data-stack-position="0"]').get_attribute("data-product-id"), "design-1")


if __name__ == "__main__":
    unittest.main()
