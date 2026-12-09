import json
import logging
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
        cls.url = f"http://127.0.0.1:{cls.server.server_port}"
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
        self.page.goto(self.url)
        expect(self.page.locator("#start-button")).to_be_enabled()

    def tearDown(self):
        self.context.close()
        self.assertEqual(self.errors, [], "Unexpected JavaScript runtime errors")
        self.assertEqual(self.failed_assets, [], "Missing page assets")

    def visible_page(self, name, page=None):
        page = page or self.page
        expect(page.locator(f'[data-page="{name}"]')).to_be_visible()
        self.assertEqual(page.locator("[data-page]:visible").count(), 1)
        expect(page).to_have_url(self.url + "/#" + name)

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

    def submit_find(self, query="", budget="5000", category="unknown"):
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

    def upload(self):
        self.page.locator('a[href="#photos"]:visible').first.click()
        self.visible_page("photos")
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

    def test_discover_buttons_and_swipe_update_interest(self):
        self.choose("discover")
        self.assertEqual(self.page.locator("#discover-drops article").count(), 3)
        self.open_drop()
        expect(self.page.locator("#reservation-progress")).to_contain_text("0 / 2")
        card = self.page.locator('#products article[data-stack-position="0"]')
        box = card.bounding_box()
        self.page.mouse.move(box["x"] + box["width"] / 2, box["y"] + 100)
        self.page.mouse.down()
        self.page.mouse.move(box["x"] + box["width"] / 2 + 110, box["y"] + 100, steps=8)
        self.page.mouse.up()
        expect(self.page.locator("#product-status")).to_contain_text("2 /")
        self.page.locator('[data-interest="saved"]').click()
        expect(self.page.locator("#system-notice")).to_contain_text("收藏已记录")
        self.page.locator('a[href="#gemid"]:visible').first.click()
        self.visible_page("gemid")
        expect(self.page.locator("#gemid-summary")).to_contain_text("2 次偏好信号")
        self.page.locator("#gemid-back").click()
        self.visible_page("discover")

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
        self.submit_find("送姐姐的生日礼物，预算5000元，简约耳饰")
        self.visible_page("terminal")
        products = self.page.locator("#products article")
        self.assertGreater(products.count(), 0)
        for card in products.all():
            self.assertEqual(card.get_attribute("data-category"), "earrings")
            self.assertLessEqual(float(card.get_attribute("data-price")), 5000)
        self.page.locator("#terminal-back").click()
        self.submit_find(budget="1", category="ring")
        self.visible_page("terminal")
        expect(self.page.locator("#product-empty")).to_be_visible()
        expect(self.page.locator("#reserve-product")).to_be_disabled()

    def test_find_rejects_currency_and_conflicting_inputs(self):
        self.choose("find")
        for query in ("Gift for my sister, $50", "预算5000元，预算8000元", "预算五千元", "戒指和项链"):
            with self.subTest(query=query):
                self.submit_find(query)
                self.visible_page("find")
                expect(self.page.locator("#find-error")).not_to_be_empty()

    def test_two_browsers_share_unlock_cancel_and_dashboard(self):
        self.choose("discover")
        self.open_drop()
        self.page.locator("#reserve-product").click()
        expect(self.page.locator("#reserve-product")).to_have_text("取消预订")
        second_context = self.browser.new_context()
        try:
            second = second_context.new_page()
            second.on("pageerror", lambda error: self.errors.append(str(error)))
            second.goto(self.url)
            self.choose("discover", second)
            self.open_drop(second)
            expect(second.locator("#reservation-progress")).to_contain_text("1 / 2")
            second.locator("#reserve-product").click()
            expect(second.locator("#reservation-progress")).to_contain_text("2 / 2")
            expect(self.page.locator("#reservation-progress")).to_contain_text("2 / 2", timeout=7000)
            expect(self.page.locator("#products article").first.locator(".product-bottom strong")).to_have_text(
                second.locator("#products article").first.locator(".product-bottom strong").inner_text())
            self.page.locator("#reserve-product").click()
            expect(second.locator("#reservation-progress")).to_contain_text("1 / 2", timeout=7000)
            self.page.locator('a[href="#inventory"]:visible').click()
            self.visible_page("inventory")
            expect(self.page.locator("#dashboard-totals")).to_contain_text("1 份")
            self.page.locator("#reset-demo").click()
            expect(self.page.locator("#dashboard-totals")).to_contain_text("0 份")
            expect(second.locator('[data-page="discover"]')).to_be_visible(timeout=7000)
            self.open_drop(second)
            expect(second.locator("#reservation-progress")).to_contain_text("0 / 2")
        finally:
            second_context.close()

    def test_inventory_grouping_zero_metrics_and_selection_error(self):
        self.page.goto(self.url + "/#inventory")
        self.visible_page("inventory")
        self.page.locator("#generate-drops").click()
        self.assertEqual(self.page.locator("#inventory-drops article").count(), 3)
        output = json.loads(self.page.locator("#inventory-json").text_content())
        self.assertEqual(output["inventory_count"], 9)
        self.assertEqual(sum(len(drop["product_ids"]) for drop in output["drops"]), 9)
        self.assertEqual(self.page.locator("#dashboard-rows tr").count(), 9)
        expect(self.page.locator("#dashboard-rows tr").first.locator("td").nth(3)).to_have_text("—")
        self.page.locator("#inventory-select-all").click()
        self.page.locator("#generate-drops").click()
        expect(self.page.locator("#inventory-error")).to_contain_text("至少选择一款")
        expect(self.page.locator("#inventory-output")).to_be_hidden()

    def test_questionnaire_without_photos_works_in_both_modes(self):
        for mode in ("discover", "find"):
            with self.subTest(mode=mode):
                self.page.goto(self.url)
                self.choose(mode)
                self.page.locator('a[href="#photos"]:visible').click()
                self.finish_questionnaire()
                expect(self.page.locator("#profile-description")).to_contain_text("不是对性格的推断")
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
        expect(self.page.locator('[data-page="results"] .photo-analysis-status')).to_contain_text("45秒")
        self.page.locator("#questionnaire-only").click()
        self.page.locator("#results-next").click()
        self.visible_page("recommendations")
        self.assertEqual(len(pending), 1)

    def test_withdraw_consent_clears_own_reservation(self):
        self.choose("discover")
        self.open_drop()
        self.page.locator("#reserve-product").click()
        expect(self.page.locator("#reserve-product")).to_have_text("取消预订")
        self.page.locator('a.brand:visible').first.click()
        self.visible_page("home")
        self.page.locator("#privacy-consent").uncheck()
        expect(self.page.locator("#system-notice")).to_contain_text("已撤回同意")
        self.page.goto(self.url + "/#discover")
        self.visible_page("home")
        self.choose("discover")
        self.open_drop()
        expect(self.page.locator("#reservation-progress")).to_contain_text("0 / 2")

    def test_mobile_routes_images_and_overflow(self):
        for width in (320, 390, 768):
            with self.subTest(width=width):
                self.page.set_viewport_size({"width": width, "height": 844})
                self.page.goto(self.url)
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
                analysis = {"matches": [{"id": identifier, "reason": "符合已筛选的类型与预算。"} for identifier in reversed(payload["ids"])]}
            route.fulfill(json={"schema_version": 1, "source": "model", "kind": kind, "analysis": analysis})

        self.page.route("**/api/ai/*", respond)
        self.page.goto(self.url + "/#inventory")
        self.page.locator(".ai-panel:visible summary").click()
        self.page.locator('[data-ai-consent="stock"]').check()
        self.page.locator('[data-ai="stock"]').click()
        expect(self.page.locator("#ai-stock-result")).to_contain_text("大模型视觉标签")
        self.page.locator('[data-ai="stock"]').click()
        self.assertEqual(calls, ["stock"])
        self.page.goto(self.url)
        self.choose("discover")
        self.open_drop()
        self.page.locator('[data-interest="right"]').click()
        expect(self.page.locator("#system-notice")).to_contain_text("喜欢已记录")
        self.page.locator('a[href="#gemid"]:visible').first.click()
        self.page.locator(".ai-panel:visible summary").click()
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
        expect(self.page.locator("#ai-match-result")).to_contain_text("大模型匹配参考")
        after = self.page.locator("#products article").evaluate_all("cards=>cards.map(card=>card.dataset.productId)")
        self.assertEqual(after, before[::-1])
        self.assertEqual(calls, ["stock", "profile", "match"])

    def test_optional_ai_error_preserves_local_demo(self):
        self.page.route("**/api/ai/*", lambda route: route.fulfill(status=503, json={
            "error": "未配置大模型", "code": "NOT_CONFIGURED"}))
        self.page.goto(self.url + "/#inventory")
        self.page.locator(".ai-panel:visible summary").click()
        self.page.locator('[data-ai-consent="stock"]').check()
        self.page.locator('[data-ai="stock"]').click()
        expect(self.page.locator("#ai-stock-status")).to_contain_text("分析未完成")
        self.page.locator("#generate-drops").click()
        self.assertEqual(self.page.locator("#inventory-drops article").count(), 3)
        self.page.goto(self.url)
        self.choose("find")
        self.submit_find()
        self.visible_page("terminal")
        self.page.locator(".ai-panel:visible summary").click()
        self.page.locator('[data-ai-consent="match"]').check()
        self.page.locator('[data-ai="match"]').click()
        expect(self.page.locator("#ai-match-status")).to_contain_text("本地规则演示仍可继续")
        self.page.locator("#reserve-product").click()
        expect(self.page.locator("#reserve-product")).to_have_text("取消预订")

    def test_invitation_opens_same_item_for_another_browser_and_client_dashboard(self):
        self.page.evaluate("""() => {
          Object.defineProperty(navigator, 'share', {value: undefined, configurable:true});
          Object.defineProperty(navigator, 'clipboard', {value: {writeText: () => Promise.reject(new Error('manual copy test'))}, configurable:true});
        }""")
        self.assertEqual(self.page.locator(".home-bottom").count(), 0)
        self.choose("discover")
        self.open_drop()
        self.page.locator("#reserve-product").click()
        expect(self.page.locator("#reserve-product")).to_have_text("取消预订")
        identifier = self.page.locator('#products article[data-stack-position="0"]').get_attribute("data-product-id")
        self.page.locator("#invite-friends").click()
        expect(self.page.locator("#invite-text")).to_be_visible()
        text = self.page.locator("#invite-text").input_value()
        self.assertIn("不付款、不发货", text)
        url = text.splitlines()[-1]
        self.assertIn("?item=" + identifier, url)
        context = self.browser.new_context()
        try:
            second = context.new_page()
            second.on("pageerror", lambda error: self.errors.append(str(error)))
            second.goto(url)
            expect(second.locator("#invite-notice")).to_contain_text("朋友邀请你")
            second.locator("#privacy-consent").check()
            second.locator("#start-button").click()
            expect(second.locator('[data-page="recommendations"]')).to_be_visible()
            self.assertEqual(second.locator('#products article[data-stack-position="0"]').get_attribute("data-product-id"), identifier)
            second.locator("#reserve-product").click()
            expect(second.locator("#reservation-progress")).to_contain_text("2 / 2")
            expect(self.page.locator("#reservation-progress")).to_contain_text("2 / 2", timeout=7000)
            self.page.locator('a[href="#gemid"]:visible').first.click()
            self.visible_page("gemid")
            self.assertEqual(self.page.locator("#my-reservations .reservation-tile").count(), 1)
        finally:
            context.close()


if __name__ == "__main__":
    unittest.main()
