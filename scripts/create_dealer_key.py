"""Run from the repository root: python -m scripts.create_dealer_key DEALER_CODE."""

import argparse
import hashlib
import re
import secrets
import sys

from backend.dealer_api import DEALER_CODE


def generate(code: str) -> tuple[str, str]:
    if not re.fullmatch(DEALER_CODE, code):
        raise ValueError("Use 1–32 uppercase letters, digits or underscores, starting with a letter.")
    token = f"pdw_{code}.{secrets.token_urlsafe(32)}"
    return token, hashlib.sha256(token.encode("ascii")).hexdigest()


def main():
    parser = argparse.ArgumentParser(description="產生一把經銷商金鑰，不會自動開通。")
    parser.add_argument("code", help="經銷商代號，例如 DEALER01")
    args = parser.parse_args()
    if not sys.stdout.isatty():
        parser.error("請在私人終端機執行，避免金鑰寫入檔案或自動化紀錄。")
    try:
        token, digest = generate(args.code)
    except ValueError as exc:
        parser.error(str(exc))

    print(f"Render 環境變數名稱：PDW_DEALER_{args.code}_SHA256")
    print(f"Render 環境變數值：{digest}")
    print("以下金鑰只顯示這一次，請透過安全管道交給該經銷商，勿截圖或提交到 Git。")
    print(token)


if __name__ == "__main__":
    main()
