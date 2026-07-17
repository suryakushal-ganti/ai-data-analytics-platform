import os
import json
import duckdb
from typing import List, Dict, Any, Optional
from langchain_core.prompts import ChatPromptTemplate, MessagesPlaceholder
from langchain_core.messages import HumanMessage, AIMessage, SystemMessage
from langchain_groq import ChatGroq
from pydantic import BaseModel, Field


def _get_llm(temperature: float = 0.0):
    api_key = os.getenv("GROQ_API_KEY")
    if not api_key:
        raise ValueError("GROQ_API_KEY not set in .env file")
    return ChatGroq(model="llama-3.3-70b-versatile", temperature=temperature, groq_api_key=api_key)
# ── Business Context ───────────────────────────────────────────────────────────

class BusinessContext(BaseModel):
    domain: str = Field(description="Business domain, e.g. 'E-commerce Marketplace', 'Collections', 'CRM'")
    entities: List[str] = Field(description="Key business entities: Customer, Order, Product, Seller, etc.")
    processes: List[str] = Field(description="Key business processes: checkout, collections, dispatch, etc.")
    summary: str = Field(description="Two-sentence business summary of what this data represents.")
    recommended_analyses: List[str] = Field(description="5 analysis questions this data can answer.")


def understand_business(profile: dict, samples: dict) -> dict:
    try:
        llm = _get_llm()
        prompt = ChatPromptTemplate.from_messages([
            ("system", "You are an expert Enterprise Business Analyst. Given a dataset schema profile and sample values, infer the business domain, entities, processes. Reason deeply — do not just repeat column names."),
            ("user", "Profile:\n{profile}\n\nSample Values:\n{samples}")
        ])
        chain = prompt | llm.with_structured_output(BusinessContext)
        result = chain.invoke({"profile": str(profile)[:4000], "samples": str(samples)[:4000]})
        return result.model_dump()
    except Exception as e:
        return {"domain": "Unknown", "entities": [], "processes": [], "summary": str(e), "recommended_analyses": []}


# ── KPI Discovery ──────────────────────────────────────────────────────────────

class KPI(BaseModel):
    name: str
    definition: str
    formula: str
    importance: str
    visualization: str  # 'bar', 'line', 'pie', 'number'
    sql_query: str = Field(description="DuckDB SQL query to compute this KPI from the data_clean table")


class KPIList(BaseModel):
    kpis: List[KPI]


def discover_kpis(business_context: dict, profile: dict) -> dict:
    try:
        llm = _get_llm()
        prompt = ChatPromptTemplate.from_messages([
            ("system", "You are a BI Developer. Given the business context and data schema, generate 5 specific, computable KPIs. For each, write a valid DuckDB SQL query using the table name 'data_clean'. Use actual column names from the profile."),
            ("user", "Business Context:\n{ctx}\n\nProfile:\n{profile}")
        ])
        chain = prompt | llm.with_structured_output(KPIList)
        result = chain.invoke({"ctx": json.dumps(business_context), "profile": str(profile)[:4000]})
        return result.model_dump()
    except Exception as e:
        return {"kpis": [], "error": str(e)}


# ── Insight Engine ─────────────────────────────────────────────────────────────

class Insight(BaseModel):
    title: str
    explanation: str
    evidence: str
    confidence: str  # High, Medium, Low
    recommended_action: str
    priority: str  # High, Medium, Low


class InsightReport(BaseModel):
    insights: List[Insight]
    executive_summary: str


def generate_insights(business_context: dict, kpis: dict, data_sample: str) -> dict:
    try:
        llm = _get_llm(temperature=0.2)
        prompt = ChatPromptTemplate.from_messages([
            ("system", "You are a Lead Data Scientist and Executive Consultant. Analyze the KPI data and sample, explain WHY trends happen, identify root causes, anomalies, and opportunities. Be specific and evidence-driven."),
            ("user", "Context:\n{ctx}\n\nKPIs:\n{kpis}\n\nData Sample:\n{sample}")
        ])
        chain = prompt | llm.with_structured_output(InsightReport)
        result = chain.invoke({
            "ctx": json.dumps(business_context),
            "kpis": json.dumps(kpis),
            "sample": data_sample[:6000]
        })
        return result.model_dump()
    except Exception as e:
        return {"insights": [], "executive_summary": str(e)}


# ── Conversational Analyst ─────────────────────────────────────────────────────

def chat_with_data(query: str, history: list, context: dict) -> str:
    try:
        llm = _get_llm(temperature=0.3)
        system_prompt = f"""You are a Senior Business Analyst AI for an enterprise data platform. 
Answer user questions about their data clearly and professionally.
Use the provided context which includes the business domain, KPIs, and insights.

CONTEXT:
{json.dumps(context, indent=2)[:8000]}

Always be specific. When you don't know something, say so honestly."""
        
        messages = [SystemMessage(content=system_prompt)]
        for h in history:
            if h.get("role") == "user":
                messages.append(HumanMessage(content=h["content"]))
            else:
                messages.append(AIMessage(content=h["content"]))
        messages.append(HumanMessage(content=query))
        
        response = llm.invoke(messages)
        return response.content
    except Exception as e:
        return f"⚠️ Error: {str(e)}. Make sure GROQ_API_KEY is set in backend/.env"
