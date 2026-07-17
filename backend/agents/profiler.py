import duckdb
import pandas as pd
from typing import Dict, Any


def profile_data(db_path: str) -> Dict[str, Any]:
    """Full profile of a DuckDB dataset."""
    con = duckdb.connect(db_path)
    row_count = con.execute("SELECT COUNT(*) FROM data").fetchone()[0]
    schema = con.execute("DESCRIBE data").fetchall()

    col_profiles = {}
    for col_info in schema:
        col = col_info[0]
        dtype = col_info[1]
        null_count = con.execute(f'SELECT COUNT(*) FROM data WHERE "{col}" IS NULL').fetchone()[0]
        unique_count = con.execute(f'SELECT COUNT(DISTINCT "{col}") FROM data').fetchone()[0]
        is_numeric = any(t in dtype.upper() for t in ['INT', 'FLOAT', 'DOUBLE', 'DECIMAL', 'BIGINT'])
        is_categorical = unique_count < min(50, row_count * 0.1 + 1)

        stats = {}
        if is_numeric and row_count > 0:
            try:
                row = con.execute(
                    f'SELECT MIN("{col}"), MAX("{col}"), AVG("{col}") FROM data'
                ).fetchone()
                stats = {"min": row[0], "max": row[1], "avg": round(row[2], 2) if row[2] else None}
            except Exception:
                pass

        col_profiles[col] = {
            "type": dtype,
            "null_count": null_count,
            "null_pct": round(null_count / row_count * 100, 1) if row_count > 0 else 0,
            "unique_count": unique_count,
            "is_numeric": is_numeric,
            "is_categorical": is_categorical,
            **stats,
        }

    con.close()
    return {"row_count": row_count, "columns": col_profiles}


def clean_data(db_path: str) -> Dict[str, Any]:
    """Cleans data_clean table: dedup, trim strings, normalize nulls."""
    con = duckdb.connect(db_path)
    log = []

    before = con.execute("SELECT COUNT(*) FROM data_clean").fetchone()[0]
    con.execute("CREATE OR REPLACE TABLE data_clean AS SELECT DISTINCT * FROM data_clean")
    after = con.execute("SELECT COUNT(*) FROM data_clean").fetchone()[0]
    if before != after:
        log.append({"action": "remove_duplicates", "rows_removed": before - after})

    schema = con.execute("DESCRIBE data_clean").fetchall()
    for col_info in schema:
        col, dtype = col_info[0], col_info[1]
        if "VARCHAR" in dtype.upper():
            con.execute(f'UPDATE data_clean SET "{col}" = TRIM("{col}")')
            con.execute(f"""UPDATE data_clean SET "{col}" = NULL
                WHERE "{col}" IN ('N/A','n/a','NA','null','NULL','None','none','','unknown','Unknown')""")
            log.append({"action": "clean_string_column", "column": col})

    con.close()
    return {"status": "success", "log": log}
