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

    def consent_to_browse(self):
        self.page.locator("#privacy-consent").check()
        self.page.locator("#start-button").click()
        self.visible_page("discover")
        expect(self.page.locator("#browse-wall .lot-wall-card").first).to_be_visible()

    def open_first_lot(self):
        self.page.locator("#browse-wall .lot-open").first.click()
        self.visible_page("recommendations")
        expect(self.page.locator('#products article[data-stack-position="0"]')).to_be_visible()

    def test_default_landing_is_supplier_dashboard_and_main_nav(self):
        self.page.goto(self.url)
        self.visible_page("inventory")
        expect(self.page.locator("#studio-overview")).to_be_visible()
        expect(self.page.locator("#stock-kpis")).to_be_visible()
        expect(self.page.locator("#stock-kpis")).to_contain_text("Active lots")
        expect(self.page.locator("#stock-kpis")).to_contain_text("Lots receiving buyer interest")
        expect(self.page.locator("#stock-kpis")).to_contain_text("Lots near minimum order")
        self.assertEqual(self.page.locator("[data-studio-nav]").count(), 4)
        self.assertEqual([text.replace("\n", " ").lower() for text in self.page.locator("[data-studio-nav]").all_inner_texts()], ["01 overview", "02 inventory lots", "03 demand intelligence", "04 reservations"])
        self.page.locator('[data-studio-nav="inventory"]').click()
        expect(self.page.locator("#inventory-products .inventory-item").first).to_be_visible()
        expect(self.page.locator("#upload-form")).to_be_visible()
        self.page.locator('[data-studio-nav="intelligence"]').click()
        expect(self.page.locator("#demand-detected")).to_be_visible()
        expect(self.page.locator("#dashboard-totals")).to_be_visible()
        expect(self.page.locator("#demand-signals")).to_be_visible()
        self.page.locator('[data-studio-nav="reservations"]').click()
        expect(self.page.locator("#supplier-reservations")).to_be_visible()
        self.page.locator("#studio-reservations details summary").click()
        expect(self.page.locator("#reservation-activity")).to_be_visible()
        expect(self.page.locator('[data-studio-section="settings"]')).to_have_count(0)
        self.assertEqual(self.page.locator('a[href="#find"]').count(), 0)
        self.assertEqual(self.page.locator('a[href="#choice"]').count(), 0)
        expect(self.page.locator('[data-page="find"]')).to_have_count(0)
        expect(self.page.locator('[data-page="choice"]')).to_have_count(0)
        expect(self.page.locator('[data-page="photos"]')).to_have_count(0)
        self.page.goto(self.url + "/#find")
        self.visible_page("home")
        expect(self.page.locator("#start-button")).to_be_visible()
        self.page.goto(self.url + "/supplier")
        expect(self.page.locator('[data-page="inventory"]')).to_be_visible()
        expect(self.page).to_have_url(self.url + "/supplier#inventory")

    def test_browse_filters_open_lot_and_gemid_builds(self):
        self.consent_to_browse()
        expect(self.page.locator("#browse-count")).to_have_text("13 of 13 lots")
        expect(self.page.locator("#browse-summary")).to_contain_text("Available lots")
        expect(self.page.locator("#browse-summary")).to_contain_text("Lots near minimum order")
        expect(self.page.locator("#browse-summary")).to_contain_text("Newly listed lots")
        expect(self.page.locator("#browse-wall").first).to_contain_text("Wholesale per unit")
        self.page.locator("#filter-category").select_option("ring")
        expect(self.page.locator("#browse-count")).to_contain_text("of 13 lots")
        self.page.locator("#filter-reset").click()
        expect(self.page.locator("#browse-count")).to_have_text("13 of 13 lots")
        self.open_first_lot()
        expect(self.page.locator("#products article").first.locator(".product-bottom strong")).to_have_text("HK$200")
        expect(self.page.locator("#price-tiers")).to_be_visible()
        self.page.locator('[data-interest="right"]').click()
        expect(self.page.locator("#system-notice")).to_contain_text("Liked")
        self.page.goto(self.url + "/#gemid")
        self.visible_page("gemid")
        expect(self.page.locator("#gemid-summary")).to_contain_text("taste signal")
        expect(self.page.locator("#gemid-tags span").first).to_be_visible()
        expect(self.page.locator("#gemid-code")).to_contain_text("GD-")
        self.page.locator("details.ai-panel summary").first.click()
        self.page.locator("#learner-run").click()
        expect(self.page.locator("#learner-status")).not_to_be_empty(timeout=10000)

    def test_kickstarter_reservation_activates_and_shows_in_moodboard(self):
        self.consent_to_browse()
        self.open_first_lot()
        self.page.locator("#reserve-quantity").fill("2")
        self.page.locator("#reserve-product").click()
        expect(self.page.locator("#case-meter-value")).to_contain_text("2 of 6 units reserved")
        expect(self.page.locator("#case-status-chip")).to_contain_text("Early interest")
        expect(self.page.locator("#reserve-product")).to_have_text("Cancel reservation")
        self.page.locator("#reserve-product").click()
        expect(self.page.locator("#case-meter-value")).to_contain_text("0 of 6 units reserved")
        expect(self.page.locator("#reserve-product")).to_have_text("Reserve units")
        self.page.locator("#reserve-quantity").fill("6")
        self.page.locator("#reserve-product").click()
        expect(self.page.locator("#activation-banner")).to_be_visible()
        expect(self.page.locator("#activation-banner")).to_contain_text("MINIMUM ORDER REACHED")
        expect(self.page.locator("#case-status-chip")).to_contain_text("Minimum reached")
        self.page.goto(self.url + "/#moodboard")
        self.visible_page("moodboard")
        expect(self.page.locator("#moodboard-grid .moodboard-tile")).to_have_count(1)
        self.page.locator("#moodboard-grid .text-button").click()
        expect(self.page.locator("#moodboard-empty")).to_be_visible()

    def test_supplier_statistics_reflect_buyer_activity(self):
        self.consent_to_browse()
        self.open_first_lot()
        self.page.locator('[data-interest="right"]').click()
        expect(self.page.locator("#system-notice")).to_contain_text("Liked")
        self.page.locator("#reserve-quantity").fill("3")
        self.page.locator("#reserve-product").click()
        expect(self.page.locator("#case-meter-value")).to_contain_text("3 of 6 units reserved")
        self.page.goto(self.url + "/#inventory")
        self.visible_page("inventory")
        expect(self.page.locator("#stock-kpis")).to_contain_text("Lots receiving buyer interest")
        self.page.locator('[data-studio-nav="inventory"]').click()
        self.page.locator("#inventory-products .inventory-item").first.click()
        expect(self.page.locator("#studio-intelligence")).to_be_visible()
        expect(self.page.locator("#dashboard-totals")).to_contain_text("Views")
        expect(self.page.locator("#dashboard-totals")).to_contain_text("Likes")
        expect(self.page.locator("#product-insight")).to_contain_text("Views / likes / saves")
        expect(self.page.locator("#product-insight")).to_contain_text("Wholesale / unit (sample)")
        self.page.locator('[data-studio-nav="reservations"]').click()
        expect(self.page.locator("#supplier-reservations")).to_contain_text("3 of 6 units")
        self.page.locator("#studio-reservations details summary").click()
        expect(self.page.locator("#reservation-activity")).to_contain_text("Units reserved")

    def test_supplier_grouping_and_upload_form(self):
        self.page.goto(self.url + "/#inventory")
        self.visible_page("inventory")
        self.page.locator('[data-studio-nav="inventory"]').click()
        expect(self.page.locator("#upload-form")).to_be_visible()
        expect(self.page.locator("#upload-form input[name='image']")).to_be_visible()
        expect(self.page.locator("#upload-form input[name='name']")).to_be_visible()
        self.page.locator("#collection-name").fill("Night edit")
        self.page.locator("#generate-drops").click()
        expect(self.page.locator("#inventory-output")).to_be_visible()
        expect(self.page.locator("#inventory-drops .drop-card").first).to_be_visible()
        expect(self.page.locator("#inventory-json")).to_contain_text("Night edit")
        self.page.locator("#inventory-select-all").click()
        self.assertEqual(self.page.locator("#inventory-products input[type='checkbox']:checked").count(), 0)
        expect(self.page.locator("#inventory-output")).to_be_hidden()
        self.page.locator("#generate-drops").click()
        expect(self.page.locator("#inventory-error")).to_contain_text("Choose at least one design")
        self.page.locator("#inventory-select-all").click()
        self.assertEqual(self.page.locator("#inventory-products input[type='checkbox']:checked").count(), 9)

    def test_withdraw_consent_returns_home_and_clears_reservation(self):
        self.consent_to_browse()
        self.open_first_lot()
        self.page.locator("#reserve-product").click()
        expect(self.page.locator("#case-meter-value")).to_contain_text("1 of 6 units reserved")
        self.page.goto(self.url + "/#home")
        self.visible_page("home")
        self.page.locator("#withdraw-consent").click()
        expect(self.page.locator("#system-notice")).to_contain_text("Consent withdrawn")
        self.page.goto(self.url + "/#discover")
        self.visible_page("home")
        self.page.locator("#privacy-consent").check()
        self.page.locator("#start-button").click()
        self.visible_page("discover")
        self.open_first_lot()
        expect(self.page.locator("#case-meter-value")).to_contain_text("0 of 6 units reserved")

    def test_retailer_request_alternative_approval_and_demo_scenario_ui(self):
        self.consent_to_browse()
        self.page.locator(".retailer-request details summary").click()
        self.page.locator("#request-form select[name='requested_category']").select_option("ring")
        self.page.locator("#request-form input[name='requested_attributes']").fill("rose gold, slim band")
        self.page.locator("#request-form textarea[name='description']").fill("Need a slim rose-gold band for everyday wear.")
        self.page.locator("#request-form button[type='submit']").click()
        expect(self.page.locator("#request-status")).to_contain_text("Request recorded")
        expect(self.page.locator("#my-requests")).to_contain_text("slim rose-gold band")
        self.page.goto(self.url + "/#inventory")
        self.visible_page("inventory")
        self.page.locator('[data-studio-nav="intelligence"]').click()
        self.page.locator("#load-demo-scenario").click()
        expect(self.page.locator("#intel-status")).to_contain_text("Demo scenario loaded")
        expect(self.page.locator("#market-overview")).to_contain_text("Retailers contributing signals")
        expect(self.page.locator("#market-overview")).to_contain_text("Explicit product requests")
        expect(self.page.locator("#demand-clusters-empty")).to_be_visible()
        with commerce.connect(app.app.config["COMMERCE_DB"]) as db:
            before = {row["product"]: row["quantity"] for row in db.execute("SELECT product,quantity FROM reservations")}
            commerce.verify_clusters(db, [{
                "name": "Delicate everyday earrings", "characteristics": ["delicate", "earring"],
                "product_ids": ["design-6", "design-10", "design-11"], "confidence": "medium",
                "evidence": [], "model_evidence": [], "limitations": [],
                "signal_summary": {"views": 4, "likes": 4, "saves": 2, "reservations": 1, "reserved_units": 2, "unmet_requests": 1},
                "matched_requests": [],
            }])
        self.page.goto(self.url + "/#discover")
        self.visible_page("discover")
        expect(self.page.locator("#retailer-clusters .cluster-card")).to_be_visible()
        expect(self.page.locator("#retailer-clusters")).to_contain_text("Delicate everyday earrings")
        self.page.locator("#retailer-clusters .cluster-approval button", has_text="Approve alternative").first.click()
        expect(self.page.locator("#system-notice")).to_contain_text("Alternative approved")
        with commerce.connect(app.app.config["COMMERCE_DB"]) as db:
            after = {row["product"]: row["quantity"] for row in db.execute("SELECT product,quantity FROM reservations")}
            approval = db.execute("SELECT COUNT(*) FROM alternative_approvals WHERE decision='approved'").fetchone()[0]
        self.assertEqual(before, after)
        self.assertEqual(approval, 1)
        expect(self.page.locator("#retailer-clusters")).to_contain_text("You approved this alternative")
        self.page.locator("#retailer-clusters .cluster-approval button", has_text="Remove my choice").first.click()
        expect(self.page.locator("#system-notice")).to_contain_text("Alternative choice removed")
        expect(self.page.locator("#retailer-clusters")).not_to_contain_text("You approved this alternative")
        with commerce.connect(app.app.config["COMMERCE_DB"]) as db:
            cleared_approval = db.execute("SELECT COUNT(*) FROM alternative_approvals").fetchone()[0]
            final = {row["product"]: row["quantity"] for row in db.execute("SELECT product,quantity FROM reservations")}
        self.assertEqual(cleared_approval, 0)
        self.assertEqual(before, final)
        self.page.goto(self.url + "/#inventory")
        self.visible_page("inventory")
        self.page.locator('[data-studio-nav="intelligence"]').click()
        expect(self.page.locator("#demand-clusters")).to_contain_text("Delicate everyday earrings")
        expect(self.page.locator("#demand-clusters")).to_contain_text("Backend-verified")

    def test_inventory_checkbox_stays_unchecked_after_live_refresh(self):
        self.page.goto(self.url + "/#inventory")
        self.visible_page("inventory")
        self.page.locator('[data-studio-nav="inventory"]').click()
        boxes = self.page.locator("#inventory-products input[type='checkbox']")
        expect(boxes.first).to_be_checked()
        self.assertEqual(boxes.count(), 13)
        self.assertEqual(self.page.locator("#inventory-products input[type='checkbox']:checked").count(), 9)
        expect(boxes.last).not_to_be_checked()
        first = boxes.first
        first.uncheck()
        expect(first).not_to_be_checked()
        self.page.wait_for_timeout(2200)
        expect(self.page.locator("#inventory-products input[type='checkbox']").first).not_to_be_checked()
        self.page.locator("#inventory-select-all").click()
        expect(self.page.locator("#inventory-products input[type='checkbox']").first).not_to_be_checked()
        self.page.wait_for_timeout(1800)
        expect(self.page.locator("#inventory-products input[type='checkbox']").first).not_to_be_checked()
        self.page.locator("#inventory-select-all").click()
        expect(self.page.locator("#inventory-products input[type='checkbox']").first).to_be_checked()
        self.assertEqual(self.page.locator("#inventory-products input[type='checkbox']:checked").count(), 9)
        self.page.wait_for_timeout(1800)
        expect(self.page.locator("#inventory-products input[type='checkbox']").first).to_be_checked()

    def test_mobile_navigation_and_overflow(self):
        self.page.set_viewport_size({"width": 390, "height": 844})
        self.page.goto(self.url + "/#home")
        self.visible_page("home")
        self.assertTrue(self.page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1"))
        self.page.locator('.main-nav a[href="#inventory"]').click()
        self.visible_page("inventory")
        expect(self.page.locator("#studio-overview")).to_be_visible()
        expect(self.page.locator("#stock-kpis")).to_be_visible()
        self.assertTrue(self.page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1"))
        self.page.locator('[data-studio-nav="inventory"]').click()
        expect(self.page.locator("#inventory-products")).to_be_visible()
        self.assertTrue(self.page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1"))
        self.page.goto(self.url + "/#home")
        self.visible_page("home")
        self.consent_to_browse()
        self.assertTrue(self.page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1"))


if __name__ == "__main__":
    unittest.main()
