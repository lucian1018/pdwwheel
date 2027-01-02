# 北德文鋁圈型錄

網站使用專案內的本機圖片與 Excel，資料更新不依賴任何外部檔案服務。

## 快速啟動

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
python server.py
```

預設網址：`http://127.0.0.1:8000`

> 請使用 `python server.py`；本機圖片 mapping 與 Excel 解析需要後端 API。

## 圖片目錄

商品圖片放在：

```text
public/images/wheels/15/
public/images/wheels/16/
public/images/wheels/17/
public/images/wheels/18/
public/images/wheels/19/
public/images/wheels/20/
public/images/wheels/21/
public/images/wheels/22/
```

系統也會掃描現有型錄使用的 `13/`、`14/`，並允許在尺寸下建立 PCD 子資料夾。

## 圖片 mapping

1. 先限定商品尺寸資料夾。
2. 若圖片放在 `4x100`、`5x112` 等 PCD 子資料夾，會優先比對相同 PCD。
3. 圖片檔名與商品 `name` 或 `model` 正規化比對：
   - 不區分大小寫。
   - 忽略空格、`-`、`_`、括號與副檔名。
   - `BBS RI-A` 可對應 `BBS-RI-A.jpg`。
   - 圖片檔名可在型號後加表面處理，例如 `1663 古銅.jpg`。
4. 表面處理相同時優先。
5. 若舊商品資料已有 `image` 檔名，會作為兼容 fallback。
6. 同分時使用本機修改時間較新的圖片。

新增圖片後無需修改 JavaScript 或 HTML。圖片索引快取為 30 秒；也可請求 `/api/catalog?refresh=1` 立即重建。

## 庫存 Excel

請放在：

```text
data/inventory/
```

- 預設挑選檔名以「台北庫存」開頭且本機修改時間最新的 `.xlsx`。
- Excel 只讀入記憶體，並以 openpyxl `read_only=True` 解析。
- 自動辨識型號／品名、吋數／尺寸、庫存／數量欄位。
- 庫存以「商品型號＋尺寸」合併到型錄商品。
- 沒有 Excel 時 `/api/stock/latest` 回傳 404，但商品型錄仍會正常顯示。

## API

- `GET /api/v1/products`：[經銷商商品同步文件](docs/dealer-api-v1.md)，需個別金鑰，不讀取庫存。
- `GET /api/health`：本機圖片與庫存目錄狀態。
- `GET /api/catalog`：商品、本機圖片 mapping 與庫存合併結果。
- `GET /api/stock/latest`：最新本機庫存 Excel 解析結果。

`data/inventory/`、後端原始碼與專案內其他非公開檔案都不會透過靜態路由提供下載。

## 經銷商開通與撤銷（管理者）

新 API 預設沒有任何有效金鑰。它只保護新版同步介面，不會限制現有公開型錄或圖片。舊的 `/api/catalog` 和 `/api/stock/latest` 仍維持原本行為：上傳內部庫存 Excel 前須另外處理權限，避免公開工作表或庫存量。

1. 在已安裝依賴的私人終端機，從專案根目錄執行 `python -m scripts.create_dealer_key DEALER01`。每家使用不同代號（大寫英文字母開頭，其後可用大寫字母、數字、底線，共 1–32 字元）。不要錄影、截圖或把輸出貼到聊天室。
2. 到 Render → pdwwheel → Environment，新增 `PDW_DEALER_DEALER01_SHA256`，值只填工具輸出的 64 字元摘要。選 Save and deploy，等待所有舊執行個體替換完成。不需更改 render.yaml 或提交 Git。程式讀取系統環境變數，不會自動載入 .env。
3. 將工具顯示一次的原始金鑰透過安全管道交給對方後端管理者，另附經銷商文件與約定的圖片使用範圍。不要把原始金鑰放到 Render 或前端。用工具產生金鑰不等於開通。
4. 輪替時用相同代號重新產生，替換摘要後重新部署；停用時移除該環境變數後重新部署。用舊金鑰驗證應回 401。金鑰若遺失不能從摘要還原。

SKU 依型號、表面處理、製程與五項規格決定，與舊 id、排序、圖片及庫存無關。重複 SKU 或資料格式錯誤時不發出不完整快照。每家請求限制和快取保存在各伺服器程序記憶體內，重啟會重置；多 worker／多實例部署前應改為共用限流儲存。此限制不涵蓋原有公開圖片和官網 API。

測試：`python -m unittest discover -s tests -v`。測試使用暫時金鑰及資料，不會開通經銷商。
