"""Version 1 dealer export. Only explicitly listed public fields cross this boundary."""

from __future__ import annotations

import hashlib
import json
from math import isfinite
from threading import Lock

from cachetools import TTLCache

from .catalog_service import CatalogService
from .config import Settings


IMAGE_ORIGIN = "https://www.pdwwheel.com"


def style(product):
    return product["model"].strip(), product.get("look", "").strip(), product.get("category", "").strip()


def export_products(products):
    # Match the site's fallback only within the same model, finish and process.
    photos = {}
    for product in products:
        if product["imageUrl"]:
            photos.setdefault(style(product), product)

    by_sku = {}
    for product in products:
        model, color, category = style(product)
        spec = product["spec"]
        size = int(spec["吋"])
        pcd = spec["孔徑"].strip()
        width, et, bore = (float(spec[field]) for field in ("J值", "ET值", "中心孔"))
        if not model or not pcd or not all(map(isfinite, (width, et, bore))):
            raise ValueError("Invalid catalog specification")

        # Never depend on legacy IDs, file order, photo names or inventory.
        identity = [model, color, category, size, pcd, width, et, bore]
        encoded = json.dumps(identity, ensure_ascii=False, separators=(",", ":")).encode()
        sku = "PDW-" + hashlib.sha256(encoded).hexdigest()[:24].upper()
        if sku in by_sku:
            raise ValueError("Duplicate dealer SKU")

        photo = product if product["imageUrl"] else photos.get(style(product))
        by_sku[sku] = {
            "sku": sku,
            "brand": "PDW",
            "model": model,
            "color": color,
            "category": category,
            "size": size,
            "pcd": pcd,
            "width": width,
            "et": et,
            "center_bore": bore,
            "image_url": IMAGE_ORIGIN + photo["imageUrl"] if photo else None,
            "image_updated_at": photo["localImage"]["modifiedTime"] if photo else None,
            "image_fallback": photo is not None and photo is not product,
        }

    return [by_sku[key] for key in sorted(by_sku)]


class DealerCatalog:
    def __init__(self, settings: Settings):
        self.catalog = CatalogService(settings)
        self.cache = TTLCache(maxsize=1, ttl=60)
        self.lock = Lock()

    def snapshot(self) -> tuple[bytes, str]:
        with self.lock:
            cached = self.cache.get("products")
            if cached is not None:
                return cached

            products = self.catalog.load_base_products()
            mapped, _ = self.catalog.map_products(products, force_refresh=True)
            items = export_products(mapped)
            payload = {"version": 1, "count": len(items), "products": items}
            body = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode()
            result = body, hashlib.sha256(body).hexdigest()
            self.cache["products"] = result
            return result
