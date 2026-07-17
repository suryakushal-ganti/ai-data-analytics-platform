import os
from dotenv import load_dotenv
load_dotenv()
import uuid
import json
import duckdb
from fastapi import FastAPI, UploadFile, File, Form, HTTPException, BackgroundTasks
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel
from typing import List, Optional, Any
from sqlalchemy import create_engine, Column, Integer, String, Text, JSON
from sqlalchemy.orm import declarative_base, sessionmaker

from agents.connector import process_file, process_google_sheets
from agents.profiler import profile_data, clean_data
from agents.ai_agents import understand_business, discover_kpis, generate_insights, chat_with_data

# ── Database Setup ─────────────────────────────────────────────────────────────
DATABASE_URL = "sqlite:///./analytics.db"
engine = create_engine(DATABASE_URL, connect_args={"check_same_thread": False})
SessionLocal = sessionmaker(bind=engine)
Base = declarative_base()

class DataSourceDB(Base):
    __tablename__ = "data_sources"
    id = Column(Integer, primary_key=True, index=True)
    name = Column(String)
    source_type = Column(String)  # file | google_sheets
    file_path = Column(Text)
    duckdb_path = Column(Text)
    status = Column(String, default="pending")
    metadata_json = Column(JSON)
    profile_json = Column(JSON)
    context_json = Column(JSON)
    kpis_json = Column(JSON)
    insights_json = Column(JSON)

Base.metadata.create_all(bind=engine)

# ── FastAPI App ────────────────────────────────────────────────────────────────
app = FastAPI(title="AI Data Analytics Platform", version="2.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

os.makedirs("uploads", exist_ok=True)


# ── Background Analysis Pipeline ───────────────────────────────────────────────
def run_analysis_pipeline(source_id: int):
    """Runs the full AI pipeline: profile → clean → understand → KPIs → insights."""
    db = SessionLocal()
    try:
        source = db.query(DataSourceDB).filter(DataSourceDB.id == source_id).first()
        if not source:
            return

        # Step 1: Profile
        source.status = "profiling"
        db.commit()
        profile = profile_data(source.duckdb_path)
        source.profile_json = profile
        db.commit()

        # Step 2: Clean
        source.status = "cleaning"
        db.commit()
        clean_data(source.duckdb_path)

        # Step 3: Business Understanding
        source.status = "understanding"
        db.commit()
        samples = source.metadata_json.get("samples", {}) if source.metadata_json else {}
        context = understand_business(profile, samples)
        source.context_json = context
        db.commit()

        # Step 4: KPI Discovery
        source.status = "discovering_kpis"
        db.commit()
        kpis = discover_kpis(context, profile)
        source.kpis_json = kpis

        # Step 5: Fetch data sample for insights
        con = duckdb.connect(source.duckdb_path)
        try:
            sample_df = con.execute("SELECT * FROM data_clean LIMIT 50").df()
            data_sample = sample_df.to_string()
        finally:
            con.close()

        # Step 6: Insights
        source.status = "generating_insights"
        db.commit()
        insights = generate_insights(context, kpis, data_sample)
        source.insights_json = insights

        source.status = "ready"
        db.commit()

    except Exception as e:
        source = db.query(DataSourceDB).filter(DataSourceDB.id == source_id).first()
        if source:
            source.status = f"error: {str(e)[:200]}"
            db.commit()
    finally:
        db.close()


# ── Pydantic Models ────────────────────────────────────────────────────────────
class DataSourceOut(BaseModel):
    id: int
    name: str
    source_type: str
    status: str
    metadata_json: Optional[Any] = None
    profile_json: Optional[Any] = None
    context_json: Optional[Any] = None
    kpis_json: Optional[Any] = None
    insights_json: Optional[Any] = None
    class Config:
        from_attributes = True

class GoogleSheetIn(BaseModel):
    name: str
    url: str

class ChatIn(BaseModel):
    source_id: int
    query: str
    history: List[dict] = []

class ChatOut(BaseModel):
    reply: str

class QueryIn(BaseModel):
    source_id: int
    sql: str


# ── API Endpoints ─────────────────────────────────────────────────────────────

@app.get("/")
def root():
    return {"status": "ok", "message": "AI Data Analytics Platform v2.0"}

@app.get("/health")
def health():
    return {"status": "healthy"}


@app.post("/api/upload", response_model=DataSourceOut)
async def upload_file(
    background_tasks: BackgroundTasks,
    name: str = Form(...),
    file: UploadFile = File(...)
):
    """Upload a CSV or Excel file and trigger the full AI pipeline."""
    allowed = ['.csv', '.xlsx', '.xls']
    ext = os.path.splitext(file.filename)[1].lower()
    if ext not in allowed:
        raise HTTPException(status_code=400, detail=f"Unsupported format {ext}. Use CSV or Excel.")

    os.makedirs("uploads", exist_ok=True)
    unique_name = f"{uuid.uuid4().hex[:8]}_{file.filename}"
    file_path = os.path.join("uploads", unique_name)

    with open(file_path, "wb") as f:
        content = await file.read()
        f.write(content)

    try:
        metadata = process_file(file_path)
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to read file: {str(e)}")

    db = SessionLocal()
    source = DataSourceDB(
        name=name,
        source_type="file",
        file_path=file_path,
        duckdb_path=metadata["duckdb_path"],
        metadata_json=metadata,
        status="queued"
    )
    db.add(source)
    db.commit()
    db.refresh(source)
    source_id = source.id
    db.close()

    background_tasks.add_task(run_analysis_pipeline, source_id)
    return db.query(DataSourceDB).filter(DataSourceDB.id == source_id).first() if False else {
        "id": source_id, "name": name, "source_type": "file", "status": "queued",
        "metadata_json": metadata, "profile_json": None, "context_json": None,
        "kpis_json": None, "insights_json": None
    }


@app.post("/api/connect/google-sheets", response_model=DataSourceOut)
async def connect_google_sheets(payload: GoogleSheetIn, background_tasks: BackgroundTasks):
    """Connect a public Google Sheet and trigger the AI pipeline."""
    try:
        metadata = process_google_sheets(payload.url)
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))

    db = SessionLocal()
    source = DataSourceDB(
        name=payload.name,
        source_type="google_sheets",
        file_path=payload.url,
        duckdb_path=metadata["duckdb_path"],
        metadata_json=metadata,
        status="queued"
    )
    db.add(source)
    db.commit()
    db.refresh(source)
    source_id = source.id
    db.close()

    background_tasks.add_task(run_analysis_pipeline, source_id)
    return {
        "id": source_id, "name": payload.name, "source_type": "google_sheets", "status": "queued",
        "metadata_json": metadata, "profile_json": None, "context_json": None,
        "kpis_json": None, "insights_json": None
    }


@app.get("/api/sources", response_model=List[DataSourceOut])
def list_sources():
    db = SessionLocal()
    sources = db.query(DataSourceDB).order_by(DataSourceDB.id.desc()).all()
    result = [DataSourceOut.model_validate(s) for s in sources]
    db.close()
    return result


@app.get("/api/sources/{source_id}", response_model=DataSourceOut)
def get_source(source_id: int):
    db = SessionLocal()
    source = db.query(DataSourceDB).filter(DataSourceDB.id == source_id).first()
    db.close()
    if not source:
        raise HTTPException(status_code=404, detail="Source not found")
    return DataSourceOut.model_validate(source)


@app.post("/api/chat", response_model=ChatOut)
def chat(payload: ChatIn):
    db = SessionLocal()
    source = db.query(DataSourceDB).filter(DataSourceDB.id == payload.source_id).first()
    db.close()
    if not source:
        raise HTTPException(status_code=404, detail="Data source not found")

    context = {
        "name": source.name,
        "domain": source.context_json or {},
        "kpis": source.kpis_json or {},
        "insights": source.insights_json or {},
        "profile_summary": {
            "row_count": (source.profile_json or {}).get("row_count", "unknown"),
            "columns": list((source.profile_json or {}).get("columns", {}).keys()),
        }
    }

    reply = chat_with_data(payload.query, payload.history, context)
    return ChatOut(reply=reply)


@app.post("/api/query")
def run_query(payload: QueryIn):
    """Execute a raw DuckDB SQL query against the data."""
    db = SessionLocal()
    source = db.query(DataSourceDB).filter(DataSourceDB.id == payload.source_id).first()
    db.close()
    if not source:
        raise HTTPException(status_code=404, detail="Data source not found")

    try:
        con = duckdb.connect(source.duckdb_path)
        result = con.execute(payload.sql).df()
        con.close()
        return {"columns": result.columns.tolist(), "rows": result.values.tolist()}
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))
