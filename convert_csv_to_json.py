"""
多益單字通 CSV 轉 JSON 拆分腳本

功能：
1. 讀取上層資料夾（或指定路徑）的 toeic_vocab.csv（UTF-8-SIG）。
2. 正規化 day 欄位（例如將 'Day 11' 統一為 'Day11'），保留 CSV 原始順序。
3. 以 `day::word`（英文轉小寫、去前後空白）作為唯一 ID；
   若同一 Day 內出現完全相同單字（例如不同詞性或重複收錄），後續筆數加上 `#2`、`#3` 避免覆蓋。
4. 拆分輸出為 data/day01.json ～ data/dayXX.json 以及總索引 data/index.json。
5. 自動產生黃黑經典配色的 PWA PNG 圖示（icons/icon-192.png、icons/icon-512.png）。
"""

from __future__ import annotations

import argparse
import csv
import json
import re
import struct
import zlib
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path


def normalize_day(raw_day: str) -> tuple[str, str]:
    """
    將 day 欄位正規化為 (顯示名稱, 檔案鍵值)。
    例如 'Day 11' / 'day11' / '31' -> ('Day11', 'day11') / ('Day31', 'day31')。
    """
    cleaned = raw_day.strip()
    match = re.match(r"^(?:day\s*)?0*(\d+)$", cleaned, flags=re.IGNORECASE)
    if match:
        num = int(match.group(1))
        return f"Day{num:02d}", f"day{num:02d}"
    # 其他非 DayXX 格式的安全鍵值
    safe_key = re.sub(r"[^a-z0-9]+", "_", cleaned.lower()).strip("_") or "other"
    return cleaned or "Other", safe_key


def make_png_icon(path: Path, size: int) -> None:
    """
    使用 Python 標準函式庫產生黃黑經典視覺基調的 PWA 圖示 PNG，無需安裝 Pillow。
    圖樣：深黑圓角底色 + 亮黃邊框與幾何 'T'（TOEIC）字樣。
    """
    bg = (17, 18, 20, 255)       # #111214 深黑底
    yellow = (250, 204, 21, 255) # #facc15 經典亮黃
    dark_y = (234, 179, 8, 255)  # #eab308 深黃漸層

    margin = int(size * 0.08)
    border = max(4, int(size * 0.045))
    t_top_y1 = int(size * 0.27)
    t_top_y2 = int(size * 0.40)
    t_top_x1 = int(size * 0.24)
    t_top_x2 = int(size * 0.76)
    t_stem_x1 = int(size * 0.43)
    t_stem_x2 = int(size * 0.57)
    t_stem_y2 = int(size * 0.76)

    rows = []
    for y in range(size):
        row = bytearray([0])  # filter type 0
        for x in range(size):
            in_outer = margin <= x < size - margin and margin <= y < size - margin
            in_inner = (
                margin + border <= x < size - margin - border
                and margin + border <= y < size - margin - border
            )
            in_t_bar = t_top_x1 <= x < t_top_x2 and t_top_y1 <= y < t_top_y2
            in_t_stem = t_stem_x1 <= x < t_stem_x2 and t_top_y1 <= y < t_stem_y2

            if in_t_bar or in_t_stem:
                pixel = yellow if y < size * 0.55 else dark_y
            elif in_outer and not in_inner:
                pixel = yellow
            else:
                pixel = bg
            row.extend(pixel)
        rows.append(bytes(row))

    raw_data = b"".join(rows)

    def chunk(chunk_type: bytes, data: bytes) -> bytes:
        body = chunk_type + data
        crc = zlib.crc32(body) & 0xFFFFFFFF
        return struct.pack(">I", len(data)) + body + struct.pack(">I", crc)

    ihdr = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)
    png_bytes = (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", ihdr)
        + chunk(b"IDAT", zlib.compress(raw_data, level=9))
        + chunk(b"IEND", b"")
    )
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(png_bytes)


def convert_csv(csv_path: Path, out_dir: Path, merge_index: bool = False) -> None:
    """讀取 CSV 並拆分輸出為 data/dayXX.json 與 data/index.json。"""
    if not csv_path.exists():
        raise FileNotFoundError(f"找不到 CSV 檔案：{csv_path}")

    data_dir = out_dir / "data"
    data_dir.mkdir(parents=True, exist_ok=True)

    grouped: dict[str, list[dict[str, object]]] = defaultdict(list)
    day_labels: dict[str, str] = {}
    id_counter: dict[str, int] = defaultdict(int)

    total_count = 0
    with csv_path.open("r", encoding="utf-8-sig", newline="") as f:
        reader = csv.DictReader(f)
        for row_idx, row in enumerate(reader, start=1):
            word = (row.get("word") or "").strip()
            if not word:
                continue

            day_label, day_key = normalize_day(row.get("day") or "")
            day_labels[day_key] = day_label

            # 規格：以 UnitXX::word（英文轉小寫、去前後空白）為唯一 ID
            unit_prefix = re.sub(r"^Day", "Unit", day_label, flags=re.IGNORECASE)
            base_id = f"{unit_prefix}::{word.lower()}"
            id_counter[base_id] += 1
            card_id = base_id if id_counter[base_id] == 1 else f"{base_id}#{id_counter[base_id]}"

            entry = {
                "id": card_id,
                "day": day_label,
                "dayKey": day_key,
                "word": word,
                "pos": (row.get("pos") or "").strip(),
                "meaning_zh": (row.get("meaning_zh") or "").strip(),
                "example_en": (row.get("example_en") or "").strip(),
                "example_zh": (row.get("example_zh") or "").strip(),
                "order": len(grouped[day_key]),
                "csvRow": row_idx,
            }
            grouped[day_key].append(entry)
            total_count += 1

    # 依 Day 編號排序輸出
    sorted_keys = sorted(grouped.keys())
    index_days = []
    for day_key in sorted_keys:
        items = grouped[day_key]
        file_rel = f"data/{day_key}.json"
        out_file = out_dir / file_rel
        out_file.write_text(
            json.dumps(items, ensure_ascii=False, separators=(",", ":")),
            encoding="utf-8",
        )
        index_days.append(
            {
                "key": day_key,
                "day": day_labels[day_key],
                "file": file_rel,
                "count": len(items),
            }
        )

    # 若指定 merge_index，保留原有 index.json 內未在本次 CSV 出現的 Day（不動到既有檔案）
    index_path = data_dir / "index.json"
    merged_days: dict[str, dict[str, object]] = {}
    if merge_index and index_path.exists():
        existing_index = json.loads(index_path.read_text(encoding="utf-8"))
        for d in existing_index.get("days", []):
            merged_days[d["key"]] = d

    for d in index_days:
        merged_days[d["key"]] = d

    final_days = [merged_days[k] for k in sorted(merged_days.keys())]
    final_total = sum(int(d["count"]) for d in final_days)

    index_payload = {
        "app": "多益單字通",
        "version": 1,
        "totalWords": final_total,
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "days": final_days,
    }
    index_path.write_text(
        json.dumps(index_payload, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )

    # 若圖示尚未存在才建立（避免重複改寫）
    if not (out_dir / "icons" / "icon-192.png").exists():
        make_png_icon(out_dir / "icons" / "icon-192.png", 192)
    if not (out_dir / "icons" / "icon-512.png").exists():
        make_png_icon(out_dir / "icons" / "icon-512.png", 512)

    print(
        f"轉換完成！本次處理 {total_count} 筆單字（{len(sorted_keys)} 個 Day），"
        f"索引合計 {final_total} 筆（{len(final_days)} 個 Day）。"
    )
    print(f"輸出目錄：{data_dir}")


def main() -> int:
    parser = argparse.ArgumentParser(description="將 toeic_vocab.csv 拆分為多益單字通所需的分天 JSON")
    script_dir = Path(__file__).resolve().parent
    default_csv = script_dir.parent / "toeic_vocab.csv"
    if not default_csv.exists():
        default_csv = script_dir / "toeic_vocab.csv"

    parser.add_argument("--csv", type=Path, default=default_csv, help="來源 CSV 路徑")
    parser.add_argument("--out", type=Path, default=script_dir, help="PWA 專案輸出根目錄")
    parser.add_argument(
        "--merge",
        action="store_true",
        help="合併至既有 data/index.json（不動到未出現在本次 CSV 的既有 day*.json）",
    )
    args = parser.parse_args()

    convert_csv(args.csv, args.out, merge_index=args.merge)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
