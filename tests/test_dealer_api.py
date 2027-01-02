from __future__ import annotations

import json
import os
import tempfile
import unittest
from dataclasses import replace
from pathlib import Path
from unittest.mock import patch

from backend.config import Settings
from backend.dealer_api import REQUESTS_PER_MINUTE
from backend.dealer_catalog import IMAGE_ORIGIN
from backend.excel_service import ExcelStockService
from scripts.create_dealer_key import generate
from server import create_app


URL = "/api/v1/products"


class DealerAPITests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        self.path = root / "products.json"
        settings = replace(
            Settings.local(), project_root=root, product_data_path=self.path,
            wheel_images_root=root / "public/images/wheels", inventory_dir=root / "inventory",
        )
        photos = settings.wheel_images_root / "19"
        photos.mkdir(parents=True)
        (photos / "294黑車面.jpg").write_bytes(b"test")
        product = {
            "id": 4, "model": "294", "look": "黑車面", "category": "鑄造",
            "spec": {"吋": "19", "孔徑": "5/112", "J值": "8.5", "ET值": "0", "中心孔": "66.6",
                     "倉": "internal"},
            "inventory": {"quantity": 12}, "cost": 123, "internal_note": "private",
        }
        self.products = [
            product, dict(product, spec=dict(product["spec"], 吋="20")),
            dict(product, look="銀色", spec=dict(product["spec"], 吋="20")),
        ]
        self.save(self.products)
        self.settings = settings
        self.client = create_app(settings).test_client()
        token, digest = generate("TEST01")
        self.headers = {"Authorization": "Bearer " + token}
        env = patch.dict(os.environ, {"PDW_DEALER_TEST01_SHA256": digest})
        env.start()
        self.addCleanup(env.stop)

    def save(self, products):
        self.path.write_text(json.dumps(products), encoding="utf-8")

    def test_authentication_rotation_and_revocation_even_on_cache_hit(self):
        response = self.client.get(URL, headers=self.headers)
        conditional = {**self.headers, "If-None-Match": response.headers["ETag"]}
        for headers in ({}, {"Authorization": "Bearer invalid"}, {"Authorization": "Basic abc"}):
            denied = self.client.get(URL, headers=headers)
            self.assertEqual(denied.status_code, 401)
            self.assertEqual(denied.headers["Cache-Control"], "no-store")
        self.assertEqual(self.client.get(URL + "?key=ignored").status_code, 401)
        self.assertEqual(self.client.get(URL + "?refresh=1", headers=self.headers).status_code, 400)
        self.assertEqual(self.client.post(URL, headers=self.headers).status_code, 405)

        token, digest = generate("TEST01")
        os.environ["PDW_DEALER_TEST01_SHA256"] = digest
        self.assertEqual(self.client.get(URL, headers=conditional).status_code, 401)
        other = {"Authorization": "Bearer " + token}
        self.assertEqual(self.client.get(URL, headers=other).status_code, 200)
        del os.environ["PDW_DEALER_TEST01_SHA256"]
        self.assertEqual(self.client.get(URL, headers=other).status_code, 401)
        os.environ["PDW_DEALER_TEST01_SHA256"] = "misconfigured"
        self.assertEqual(self.client.get(URL, headers=other).status_code, 401)
        self.assertEqual(self.client.get("/api/catalog").status_code, 200)

    def test_fields_photos_and_no_stock_access(self):
        with patch.object(ExcelStockService, "get_snapshot", side_effect=AssertionError):
            response = self.client.get(URL, headers=self.headers, base_url="https://wrong.example")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json["count"], 3)
        items = response.json["products"]
        self.assertEqual(len({item["sku"] for item in items}), 3)
        for item in items:
            self.assertEqual(set(item), {
                "sku", "brand", "model", "color", "category", "size", "pcd", "width", "et",
                "center_bore", "image_url", "image_fallback", "image_updated_at",
            })
            self.assertEqual(item["et"], 0)
            if item["color"] == "銀色":
                self.assertIsNone(item["image_url"])
            else:
                self.assertTrue(item["image_url"].startswith(IMAGE_ORIGIN + "/public/images/"))
                self.assertEqual(item["image_fallback"], item["size"] == 20)
        self.assertNotIn("internal", response.get_data(as_text=True))

    def test_conditional_sync_and_stable_sku(self):
        with patch("backend.dealer_catalog.CatalogService.load_base_products",
                   return_value=self.products) as load:
            first = self.client.get(URL, headers=self.headers)
            headers = {**self.headers, "If-None-Match": first.headers["ETag"]}
            cached = self.client.get(URL, headers=headers)
            self.assertEqual(cached.status_code, 304)
            self.assertEqual(cached.data, b"")
            self.assertEqual(cached.headers["ETag"], first.headers["ETag"])
            self.assertIn("Authorization", first.headers["Vary"])
            load.assert_called_once()
        self.products[0]["spec"]["J值"] = "8.50"
        self.products[0]["id"] = 100
        self.save(self.products[::-1])
        restarted = create_app(self.settings).test_client()
        self.assertEqual(restarted.get(URL, headers=headers).status_code, 304)
        self.products[0]["spec"]["ET值"] = "20"
        self.save(self.products)
        changed = create_app(self.settings).test_client().get(URL, headers=headers)
        self.assertEqual(changed.status_code, 200)
        self.assertNotEqual(changed.headers["ETag"], first.headers["ETag"])

    def test_limits_per_dealer_and_window_expiry(self):
        token, digest = generate("TEST02")
        os.environ["PDW_DEALER_TEST02_SHA256"] = digest
        with patch("backend.dealer_api.time") as clock:
            clock.monotonic.return_value = 100
            for _ in range(REQUESTS_PER_MINUTE):
                self.assertEqual(self.client.get(URL, headers=self.headers).status_code, 200)
            denied = self.client.get(URL, headers=self.headers)
            self.assertEqual(denied.status_code, 429)
            self.assertEqual(denied.headers["Retry-After"], "60")
            other = {"Authorization": "Bearer " + token}
            self.assertEqual(self.client.get(URL, headers=other).status_code, 200)
            clock.monotonic.return_value = 160
            self.assertEqual(self.client.get(URL, headers=self.headers).status_code, 200)

    def test_invalid_catalog_does_not_publish_partial_data(self):
        self.save(self.products + [self.products[0]])
        with self.assertLogs("server", level="ERROR"):
            failed = self.client.get(URL, headers=self.headers)
        self.assertEqual(failed.status_code, 503)
        self.assertEqual(failed.json, {"error": "catalog_unavailable"})
        self.save(self.products)
        self.assertEqual(self.client.get(URL, headers=self.headers).status_code, 200)
