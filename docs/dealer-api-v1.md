# 北德文鋁圈｜經銷商商品 API v1

供經授權的經銷商後端定期同步商品展示資料。僅供讀取，不提供庫存、價格或下單功能；商品出現在型錄中不代表有現貨。

## 串接方式

請求：`GET https://www.pdwwheel.com/api/v1/products`，不加查詢參數。請使用 HTTPS，由伺服器端傳送：

```http
Authorization: Bearer <專屬金鑰>
Accept: application/json
```

金鑰由北德文另行提供，請存放於後端的祕密管理服務或環境變數。不可放進網址、網頁程式、瀏覽器、Git 或日誌。請勿將 Authorization 標頭傳給圖片伺服器。

首次測試（Python 3，事先在後端設定環境變數 `PDW_API_KEY`）：

```python
import json
import os
from urllib.request import Request, urlopen

request = Request(
    "https://www.pdwwheel.com/api/v1/products",
    headers={"Authorization": "Bearer " + os.environ["PDW_API_KEY"]},
)
with urlopen(request, timeout=30) as response:
    catalog = json.load(response)
    print(catalog["count"], response.headers["ETag"])
```

## 回傳內容

200 回傳完整 JSON 快照，以下只示範一筆：

```json
{
  "version": 1,
  "count": 1,
  "products": [
    {
      "sku": "PDW-82F974221F01A3CF35EB688F",
      "brand": "PDW",
      "model": "294",
      "color": "黑車面",
      "category": "鑄造",
      "size": 19,
      "pcd": "5/120",
      "width": 8.5,
      "et": 35,
      "center_bore": 72.6,
      "image_url": "https://www.pdwwheel.com/public/images/wheels/19/294%E4%BA%AE%E9%BB%91%E8%BB%8A%E9%82%8A.PNG",
      "image_updated_at": "2027-01-02T07:23:16Z",
      "image_fallback": false
    }
  ]
}
```

- 一筆代表一組規格；以 `sku` 為唯一識別，不可只用型號。型號是字串，需保留前導零與特殊字元。
- `color` 是顏色／表面處理；`category` 是製程，空字串代表未提供。
- `size` 是吋數、`width` 是 J 值（吋）、`pcd` 是孔數／節圓直徑（mm）、`et` 是偏距（mm，0 有效）、`center_bore` 是中心孔（mm）。
- `image_url` 是圖片完整網址；`image_updated_at` 是圖片檔修改時間（UTC），無圖時兩者為 null。沿用同型號、同顏色、同製程其他規格的照片時，`image_fallback` 為 true。
- 使用圖片前請先取得北德文授權。建議授權後將圖片存於經銷商自己的主機，同一網址只抓一次；網址或修改時間改變再更新。

## 同步及例外處理

建議每 6 小時由後端同步一次，不要讓每位訪客開頁時即時查詢。首次 200 時檢查 version、count、SKU 唯一性及資料完整性，成功後才一併保存快照及 ETag。下次在請求標頭 `If-None-Match` 原樣帶回 ETag（含雙引號），仍須帶金鑰。產品資料快取最多 60 秒。

用 SKU 新增／更新，勿依賴陣列位置。型號、顏色、製程或五項規格變更時 SKU 可能改變；若舊 SKU 消失，先標記待確認，勿因錯誤或空回應直接清空既有商品。

| HTTP | 處理方式 |
| --- | --- |
| 200 | 完整快照 |
| 304 | 快照未變，沒有回應本文，沿用本地資料 |
| 400 | 移除查詢參數 |
| 401 | 金鑰未開通、失效或格式有誤；停止重試並聯繫北德文 |
| 429 | 每家每 60 秒最多 30 次，含 304；依 Retry-After 秒數等待 |
| 503 | 暫無法提供快照，保留上次資料並依 Retry-After 重試 |
