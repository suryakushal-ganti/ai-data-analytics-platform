import pandas as pd
import duckdb
import os
import uuid

def process_file(file_path: str) -> dict:
    """Reads CSV or Excel, loads into DuckDB, returns metadata."""
    ext = os.path.splitext(file_path)[1].lower()
    
    if ext == '.csv':
        try:
            df = pd.read_csv(file_path, encoding='utf-8', on_bad_lines='skip')
        except UnicodeDecodeError:
            df = pd.read_csv(file_path, encoding='latin1', on_bad_lines='skip')
    elif ext in ['.xlsx', '.xls']:
        # Read all sheets
        xl = pd.ExcelFile(file_path)
        sheet_names = xl.sheet_names
        # Use first sheet by default
        df = xl.parse(sheet_names[0])
    else:
        raise ValueError(f"Unsupported file format: {ext}")

    # Clean column names
    df.columns = [str(c).strip().replace(' ', '_').replace('/', '_').replace('-', '_') for c in df.columns]

    row_count = len(df)
    columns = df.columns.tolist()
    dtypes = {c: str(df[c].dtype) for c in columns}
    null_counts = df.isnull().sum().to_dict()
    null_counts = {k: int(v) for k, v in null_counts.items()}

    # Unique value samples for categoricals
    samples = {}
    for col in columns:
        unique = df[col].dropna().unique()
        if len(unique) <= 50:
            samples[col] = [str(v) for v in unique[:20]]

    # Store in DuckDB
    os.makedirs("uploads", exist_ok=True)
    db_path = os.path.join("uploads", f"data_{uuid.uuid4().hex[:8]}.duckdb")
    con = duckdb.connect(db_path)
    con.register("raw_df", df)
    con.execute("CREATE TABLE data AS SELECT * FROM raw_df")
    con.execute("CREATE TABLE data_clean AS SELECT * FROM raw_df")
    con.close()

    return {
        "row_count": row_count,
        "columns": columns,
        "data_types": dtypes,
        "null_counts": null_counts,
        "samples": samples,
        "duckdb_path": db_path,
        "sheet_names": sheet_names if ext in ['.xlsx', '.xls'] else ["Sheet1"],
    }


def process_google_sheets(url: str) -> dict:
    """Downloads public Google Sheet as CSV and processes it."""
    import re
    match = re.search(r'/d/([a-zA-Z0-9-_]+)', url)
    if not match:
        raise ValueError("Invalid Google Sheets URL — could not extract sheet ID.")
    sheet_id = match.group(1)
    export_url = f"https://docs.google.com/spreadsheets/d/{sheet_id}/export?format=csv"
    df = pd.read_csv(export_url)
    df.columns = [str(c).strip().replace(' ', '_').replace('/', '_') for c in df.columns]

    os.makedirs("uploads", exist_ok=True)
    db_path = os.path.join("uploads", f"gsheet_{uuid.uuid4().hex[:8]}.duckdb")
    con = duckdb.connect(db_path)
    con.register("raw_df", df)
    con.execute("CREATE TABLE data AS SELECT * FROM raw_df")
    con.execute("CREATE TABLE data_clean AS SELECT * FROM raw_df")
    con.close()

    return {
        "row_count": len(df),
        "columns": df.columns.tolist(),
        "data_types": {c: str(df[c].dtype) for c in df.columns},
        "null_counts": {k: int(v) for k, v in df.isnull().sum().items()},
        "samples": {},
        "duckdb_path": db_path,
        "sheet_names": ["Sheet1"],
    }
