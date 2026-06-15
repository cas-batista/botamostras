from __future__ import annotations

import argparse
import json
from pathlib import Path

import pandas as pd


def main() -> None:
    parser = argparse.ArgumentParser(description="Lista as abas de uma planilha Excel.")
    parser.add_argument("--entrada", required=True, type=Path)
    args = parser.parse_args()

    if not args.entrada.exists():
        raise FileNotFoundError(f"Planilha nao encontrada: {args.entrada}")

    xls = pd.ExcelFile(args.entrada)
    print(json.dumps({"sheets": xls.sheet_names}, ensure_ascii=False))


if __name__ == "__main__":
    main()
