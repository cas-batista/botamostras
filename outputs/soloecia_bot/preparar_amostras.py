from __future__ import annotations

import argparse
import csv
import json
import re
import unicodedata
from collections import defaultdict
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import pandas as pd


HEADER_ALIASES = {
    "TALHAO": "talhao",
    "DDC": "talhao",
    "AREA": "area",
    "ID": "codigo",
    "AM": "codigo",
    "AMOSTRA": "codigo",
    "NOME DA AMOSTRA": "codigo",
    "IDENT": "identificacao",
    "IDENTIFICACAO": "identificacao",
    "PROF": "profundidade",
    "PROFUNDIDADE": "profundidade",
    "MATERIAL": "tipo",
    "TIPO": "tipo",
    "ANALISE": "servico",
    "SERVICO": "servico",
    "CONVENIO": "convenio",
    "CULTURA": "cultura",
}

DIRECT_HEADER_ALIASES = {
    "ATIVO": "ativo",
    "USAR": "ativo",
    "TIPO": "tipo",
    "SERVICO": "servico",
    "CONVENIO": "convenio",
    "NOME DA AMOSTRA": "nome_amostra",
    "NOME AMOSTRA": "nome_amostra",
    "N INICIAL": "numero_inicial",
    "NO INICIAL": "numero_inicial",
    "Nº INICIAL": "numero_inicial",
    "NUMERO INICIAL": "numero_inicial",
    "QTDE": "quantidade",
    "QTD": "quantidade",
    "QUANTIDADE": "quantidade",
    "TALHAO": "talhao",
    "AREA": "area",
    "PROFUNDIDADE": "profundidade",
    "PROFUNDIDADE 1": "profundidade",
    "PROFUNDIDADE 2": "profundidade2",
    "PROFUNDIDADE2": "profundidade2",
    "CULTURA": "cultura",
    "CULTURA A SER IMPLANTADA": "cultura",
    "OBSERVACOES": "observacoes",
    "OBSERVACAO": "observacoes",
}


@dataclass(frozen=True)
class ServiceOption:
    tipo: str
    nome: str
    sigla: str
    categoria: str


def clean(value: Any) -> str:
    if value is None or pd.isna(value):
        return ""
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    return str(value).strip()


def normalize(value: Any) -> str:
    text = clean(value)
    text = unicodedata.normalize("NFKD", text)
    text = "".join(ch for ch in text if not unicodedata.combining(ch))
    text = text.upper()
    text = re.sub(r"[^A-Z0-9]+", " ", text)
    return " ".join(text.split())


def normalize_header(value: Any) -> str:
    return normalize(clean(value).replace("*", "").replace(".", ""))


def find_header(df: pd.DataFrame) -> tuple[int | None, dict[int, str]]:
    for row_index, row in df.iterrows():
        mapping: dict[int, str] = {}
        for col_index, value in enumerate(row.tolist()):
            key = normalize_header(value)
            if key in HEADER_ALIASES:
                mapping[col_index] = HEADER_ALIASES[key]

        known = set(mapping.values())
        has_sample = "codigo" in known or "identificacao" in known
        has_context = bool({"talhao", "profundidade", "tipo", "servico"} & known)
        if has_sample and has_context:
            return int(row_index), mapping

    return None, {}


def find_direct_header(df: pd.DataFrame) -> tuple[int | None, dict[int, str]]:
    for row_index, row in df.iterrows():
        mapping: dict[int, str] = {}
        for col_index, value in enumerate(row.tolist()):
            key = normalize_header(value)
            if key in DIRECT_HEADER_ALIASES:
                mapping[col_index] = DIRECT_HEADER_ALIASES[key]

        known = set(mapping.values())
        required = {"tipo", "servico", "nome_amostra", "numero_inicial", "quantidade"}
        if required <= known:
            return int(row_index), mapping

    return None, {}


def is_active(value: str) -> bool:
    normalized = normalize(value)
    return normalized not in {"NAO", "N", "NO", "0", "FALSE", "FALSO", "IGNORAR"}


def parse_direct_workbook(
    entrada: Path,
    abas: set[str] | None,
    tipo_padrao: str,
    servico_padrao: str,
    convenio_padrao: str,
    type_lookup: dict[str, str],
    services_by_type: dict[str, list[ServiceOption]],
) -> tuple[list[dict[str, Any]], list[str], set[str]]:
    warnings: list[str] = []
    operations: list[dict[str, Any]] = []
    direct_sheets: set[str] = set()
    xls = pd.ExcelFile(entrada)

    for sheet_name in xls.sheet_names:
        if abas and sheet_name not in abas:
            continue

        df = pd.read_excel(entrada, sheet_name=sheet_name, header=None)
        if df.empty:
            continue

        header_index, mapping = find_direct_header(df)
        if header_index is None:
            continue

        direct_sheets.add(sheet_name)
        for excel_row, row in df.iloc[header_index + 1 :].iterrows():
            item = {name: clean(row.iloc[col]) for col, name in mapping.items()}
            if not any(clean(value) for value in item.values()):
                continue
            if item.get("ativo") and not is_active(item["ativo"]):
                continue

            tipo = map_type(item.get("tipo", ""), tipo_padrao, type_lookup)
            servico = map_service(item.get("servico", ""), tipo, servico_padrao, services_by_type)
            quantidade_text = clean(item.get("quantidade")) or "1"
            try:
                quantidade = max(1, int(float(quantidade_text.replace(",", "."))))
            except ValueError:
                quantidade = 1
                warnings.append(f"{sheet_name} linha {excel_row + 1}: quantidade invalida, usando 1")

            operation = {
                "aba": sheet_name,
                "tipo": tipo,
                "servico": servico,
                "convenio": clean(item.get("convenio")) or clean(convenio_padrao),
                "nome_amostra": clean(item.get("nome_amostra")),
                "numero_inicial": clean(item.get("numero_inicial")) or "1",
                "quantidade": quantidade,
                "talhao": clean(item.get("talhao")),
                "area": clean(item.get("area")),
                "profundidade": clean(item.get("profundidade")),
                "profundidade2": clean(item.get("profundidade2")),
                "cultura": clean(item.get("cultura")),
                "codigos": [],
            }

            if not operation["tipo"]:
                warnings.append(f"{sheet_name} linha {excel_row + 1}: tipo vazio")
            if not operation["servico"]:
                warnings.append(f"{sheet_name} linha {excel_row + 1}: servico vazio")
            if not operation["nome_amostra"]:
                warnings.append(f"{sheet_name} linha {excel_row + 1}: nome da amostra vazio")

            operations.append(operation)

    return operations, warnings, direct_sheets


def split_sample_code(raw_code: str, nome_padrao: str) -> tuple[str, str, int | None]:
    code = clean(raw_code)
    if not code:
        return nome_padrao, "1", 1

    match = re.match(r"^(.*?)(\d+)\s*$", code)
    if not match:
        return code, "1", None

    prefix = match.group(1).strip()
    number_text = match.group(2)
    number = int(number_text)

    if not prefix:
        prefix = nome_padrao

    return prefix, number_text, number


def load_services(path: Path | None) -> tuple[dict[str, str], dict[str, list[ServiceOption]]]:
    if not path:
        return {}, {}

    xls = pd.ExcelFile(path)
    type_lookup: dict[str, str] = {}
    services_by_type: dict[str, list[ServiceOption]] = {}

    for sheet_name in xls.sheet_names:
        type_lookup[normalize(sheet_name)] = sheet_name
        df = pd.read_excel(path, sheet_name=sheet_name)
        options: list[ServiceOption] = []
        for _, row in df.iterrows():
            nome = clean(row.get("Nome", ""))
            sigla = clean(row.get("Sigla", ""))
            categoria = clean(row.get("Categoria", ""))
            if not nome and not sigla:
                continue
            if categoria:
                type_lookup.setdefault(normalize(categoria), sheet_name)
            options.append(ServiceOption(sheet_name, nome, sigla, categoria))
        services_by_type[sheet_name] = options

    return type_lookup, services_by_type


def map_type(raw: str, default: str, type_lookup: dict[str, str]) -> str:
    value = clean(raw) or clean(default)
    if not value:
        return ""

    normalized = normalize(value)
    if normalized in type_lookup:
        return type_lookup[normalized]

    for key, tipo in type_lookup.items():
        if normalized and (normalized in key or key in normalized):
            return tipo

    return value


def map_service(raw: str, tipo: str, default: str, services_by_type: dict[str, list[ServiceOption]]) -> str:
    value = clean(raw) or clean(default)
    if not value:
        return ""

    options = services_by_type.get(tipo, [])
    normalized = normalize(value)

    exact_matches = []
    for option in options:
        for candidate in (option.nome, option.sigla):
            if normalized == normalize(candidate):
                exact_matches.append(option)
    if exact_matches:
        return exact_matches[0].nome or exact_matches[0].sigla

    partial_matches = []
    for option in options:
        candidate_norms = [normalize(option.nome), normalize(option.sigla)]
        if any(normalized in candidate or candidate in normalized for candidate in candidate_norms if candidate):
            partial_matches.append(option)
    if partial_matches:
        return partial_matches[0].nome or partial_matches[0].sigla

    return value


def parse_workbook(
    entrada: Path,
    abas: set[str] | None,
    tipo_padrao: str,
    servico_padrao: str,
    convenio_padrao: str,
    nome_padrao: str,
    type_lookup: dict[str, str],
    services_by_type: dict[str, list[ServiceOption]],
) -> tuple[list[dict[str, Any]], list[str]]:
    warnings: list[str] = []
    records: list[dict[str, Any]] = []
    xls = pd.ExcelFile(entrada)

    for sheet_name in xls.sheet_names:
        if abas and sheet_name not in abas:
            continue

        df = pd.read_excel(entrada, sheet_name=sheet_name, header=None)
        if df.empty:
            continue

        header_index, mapping = find_header(df)
        if header_index is None:
            warnings.append(f"Aba ignorada sem cabecalho reconhecido: {sheet_name}")
            continue

        current = {
            "talhao": "",
            "area": "",
            "tipo": "",
            "servico": "",
            "convenio": clean(convenio_padrao),
            "cultura": "",
        }

        for excel_row, row in df.iloc[header_index + 1 :].iterrows():
            item = {name: clean(row.iloc[col]) for col, name in mapping.items()}

            for key in ("talhao", "area", "tipo", "servico", "convenio", "cultura"):
                if item.get(key):
                    current[key] = item[key]
                elif current.get(key):
                    item[key] = current[key]

            raw_code = item.get("codigo") or item.get("identificacao") or ""
            if not clean(raw_code):
                continue

            tipo = map_type(item.get("tipo", ""), tipo_padrao, type_lookup)
            servico = map_service(item.get("servico", ""), tipo, servico_padrao, services_by_type)
            convenio = clean(item.get("convenio")) or clean(convenio_padrao)
            nome_amostra, numero_inicial_texto, numero_inicial = split_sample_code(raw_code, nome_padrao)

            record = {
                "aba": sheet_name,
                "linha_excel": int(excel_row + 1),
                "codigo_original": clean(raw_code),
                "nome_amostra": nome_amostra,
                "numero_inicial_texto": numero_inicial_texto,
                "numero_inicial": numero_inicial,
                "tipo": tipo,
                "servico": servico,
                "convenio": convenio,
                "talhao": clean(item.get("talhao")),
                "area": clean(item.get("area")),
                "profundidade": clean(item.get("profundidade")),
                "cultura": clean(item.get("cultura")),
            }

            if not record["tipo"]:
                warnings.append(f"{sheet_name} linha {excel_row + 1}: tipo vazio")
            if not record["servico"]:
                warnings.append(f"{sheet_name} linha {excel_row + 1}: servico vazio")

            records.append(record)

    return records, warnings


def depth_signature(records: list[dict[str, Any]]) -> tuple[str, ...]:
    values = []
    for record in records:
        depth = clean(record.get("profundidade"))
        if depth and depth not in values:
            values.append(depth)
    return tuple(values)


def flush_sequence(sequence: list[tuple[int, str, list[dict[str, Any]]]], grouped: list[dict[str, Any]]) -> None:
    if not sequence:
        return

    first_number, first_text, first_records = sequence[0]
    exemplar = first_records[0]
    depths = list(depth_signature(first_records))

    grouped.append(
        {
            "aba": exemplar["aba"],
            "tipo": exemplar["tipo"],
            "servico": exemplar["servico"],
            "convenio": exemplar["convenio"],
            "nome_amostra": exemplar["nome_amostra"],
            "numero_inicial": first_text,
            "quantidade": len(sequence),
            "talhao": exemplar["talhao"],
            "area": exemplar["area"],
            "profundidade": depths[0] if len(depths) >= 1 else "",
            "profundidade2": depths[1] if len(depths) >= 2 else "",
            "cultura": exemplar["cultura"],
            "codigos": [rec["codigo_original"] for _, _, records in sequence for rec in records],
        }
    )


def group_records(records: list[dict[str, Any]]) -> list[dict[str, Any]]:
    buckets: dict[tuple[Any, ...], dict[int | None, list[dict[str, Any]]]] = defaultdict(lambda: defaultdict(list))

    for record in records:
        key = (
            record["aba"],
            record["tipo"],
            record["servico"],
            record["convenio"],
            record["nome_amostra"],
            record["talhao"],
            record["area"],
            record["cultura"],
        )
        buckets[key][record["numero_inicial"]].append(record)

    grouped: list[dict[str, Any]] = []

    for key, by_number in buckets.items():
        non_numeric = by_number.pop(None, [])
        for record in non_numeric:
            grouped.append(
                {
                    "aba": record["aba"],
                    "tipo": record["tipo"],
                    "servico": record["servico"],
                    "convenio": record["convenio"],
                    "nome_amostra": record["nome_amostra"],
                    "numero_inicial": record["numero_inicial_texto"],
                    "quantidade": 1,
                    "talhao": record["talhao"],
                    "area": record["area"],
                    "profundidade": record["profundidade"],
                    "profundidade2": "",
                    "cultura": record["cultura"],
                    "codigos": [record["codigo_original"]],
                }
            )

        sorted_numbers = sorted(number for number in by_number if number is not None)
        sequence: list[tuple[int, str, list[dict[str, Any]]]] = []
        previous_number: int | None = None
        previous_depths: tuple[str, ...] | None = None

        for number in sorted_numbers:
            number_records = by_number[number]
            number_records.sort(key=lambda item: item["linha_excel"])
            current_depths = depth_signature(number_records)
            number_text = number_records[0]["numero_inicial_texto"]

            breaks_sequence = (
                previous_number is not None
                and (number != previous_number + 1 or current_depths != previous_depths)
            )
            if breaks_sequence:
                flush_sequence(sequence, grouped)
                sequence = []

            sequence.append((number, number_text, number_records))
            previous_number = number
            previous_depths = current_depths

        flush_sequence(sequence, grouped)

    return grouped


def write_csv(path: Path, operations: list[dict[str, Any]]) -> None:
    columns = [
        "aba",
        "tipo",
        "servico",
        "convenio",
        "nome_amostra",
        "numero_inicial",
        "quantidade",
        "talhao",
        "area",
        "profundidade",
        "profundidade2",
        "cultura",
        "codigos",
    ]
    with path.open("w", newline="", encoding="utf-8-sig") as handle:
        writer = csv.DictWriter(handle, fieldnames=columns, extrasaction="ignore")
        writer.writeheader()
        for operation in operations:
            row = dict(operation)
            row["codigos"] = ", ".join(operation.get("codigos", []))
            writer.writerow(row)


def main() -> None:
    parser = argparse.ArgumentParser(description="Prepara amostras de uma planilha para o bot do Solo & Cia.")
    parser.add_argument("--entrada", required=True, type=Path)
    parser.add_argument("--servicos", type=Path)
    parser.add_argument("--saida-json", required=True, type=Path)
    parser.add_argument("--saida-csv", required=True, type=Path)
    parser.add_argument("--abas", help="Lista separada por virgula. Se vazio, le todas as abas reconhecidas.")
    parser.add_argument("--tipo-padrao", default="")
    parser.add_argument("--servico-padrao", default="")
    parser.add_argument("--convenio-padrao", default="Nenhum")
    parser.add_argument("--nome-padrao", default="Amostra")
    parser.add_argument("--modo", choices=["agrupar", "individual"], default="agrupar")
    parser.add_argument("--limite", type=int, default=0, help="Limita a quantidade de operacoes para teste.")
    args = parser.parse_args()

    selected_sheets = {sheet.strip() for sheet in args.abas.split(",") if sheet.strip()} if args.abas else None
    type_lookup, services_by_type = load_services(args.servicos)
    direct_operations, direct_warnings, direct_sheets = parse_direct_workbook(
        args.entrada,
        selected_sheets,
        args.tipo_padrao,
        args.servico_padrao,
        args.convenio_padrao,
        type_lookup,
        services_by_type,
    )
    legacy_sheet_filter = None
    if selected_sheets is not None:
        legacy_sheet_filter = selected_sheets - direct_sheets

    if selected_sheets is not None and not legacy_sheet_filter:
        records, warnings = [], []
    else:
        records, warnings = parse_workbook(
            args.entrada,
            legacy_sheet_filter,
            args.tipo_padrao,
            args.servico_padrao,
            args.convenio_padrao,
            args.nome_padrao,
            type_lookup,
            services_by_type,
        )
    if direct_sheets:
        records = [record for record in records if record["aba"] not in direct_sheets]
    warnings = direct_warnings + warnings

    legacy_operations = group_records(records) if args.modo == "agrupar" else [
        {
            "aba": record["aba"],
            "tipo": record["tipo"],
            "servico": record["servico"],
            "convenio": record["convenio"],
            "nome_amostra": record["nome_amostra"],
            "numero_inicial": record["numero_inicial_texto"],
            "quantidade": 1,
            "talhao": record["talhao"],
            "area": record["area"],
            "profundidade": record["profundidade"],
            "profundidade2": "",
            "cultura": record["cultura"],
            "codigos": [record["codigo_original"]],
        }
        for record in records
    ]
    operations = direct_operations + legacy_operations

    if args.limite > 0:
        operations = operations[: args.limite]

    payload = {
        "entrada": str(args.entrada),
        "servicos": str(args.servicos) if args.servicos else "",
        "modo": args.modo,
        "total_linhas_lidas": len(records),
        "total_operacoes_diretas": len(direct_operations),
        "total_operacoes": len(operations),
        "warnings": warnings[:200],
        "operations": operations,
    }

    args.saida_json.parent.mkdir(parents=True, exist_ok=True)
    args.saida_json.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    write_csv(args.saida_csv, operations)

    print(f"Linhas lidas: {len(records)}")
    print(f"Operacoes geradas: {len(operations)}")
    print(f"Previa CSV: {args.saida_csv}")
    print(f"Dados JSON: {args.saida_json}")
    if warnings:
        print("Avisos principais:")
        for warning in warnings[:10]:
            print(f"- {warning}")


if __name__ == "__main__":
    main()
