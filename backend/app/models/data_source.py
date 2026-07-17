from sqlalchemy import Column, Integer, String, DateTime, JSON, Text
from sqlalchemy.sql import func
from app.core.database import Base

class DataSource(Base):
    __tablename__ = "data_sources"
    id = Column(Integer, primary_key=True, index=True)
    name = Column(String, index=True, nullable=False)
    source_type = Column(String, nullable=False)
    connection_string = Column(Text, nullable=True)
    metadata_json = Column(JSON, nullable=True)
    profile_json = Column(JSON, nullable=True)
    business_context_json = Column(JSON, nullable=True)
    kpis_json = Column(JSON, nullable=True)
    status = Column(String, default="pending")
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), onupdate=func.now())
