"use client";
import { useState, useEffect, useRef, useCallback } from "react";
import axios, { AxiosError } from "axios";
import ReactECharts from "echarts-for-react";
import * as echarts from "echarts";
import {
  Database, Upload, Plus, RefreshCw, ChevronDown,
  CheckCircle2, Clock, FileSpreadsheet, Globe, Send,
  User, Zap, TrendingUp, LayoutDashboard, Share2,
} from "lucide-react";

const API = "http://localhost:8001";

// ─── Types ───────────────────────────────────────────────────────────────────

interface SourceMetadata {
  row_count?: number;
  columns?: string[];
  [key: string]: unknown;
}
interface KpiDefinition { name: string; sql_query: string; [key: string]: unknown; }
interface Source {
  id: number;
  name: string;
  source_type: string;
  status: string;
  metadata_json: SourceMetadata | null;
  context_json: { summary?: string } | null;
  profile_json: Record<string, unknown> | null;
  kpis_json: { kpis?: KpiDefinition[] } | null;
  insights_json: { insights?: unknown[]; executive_summary?: string } | null;
}
interface Message { role: "user" | "assistant"; content: string; }
interface QueryResult { rows: (string | number)[][]; columns?: string[]; }

// ─── Constants ───────────────────────────────────────────────────────────────

const BRAND = {
  bgGlass: "bg-white/60 backdrop-blur-xl border border-white/50",
  panelGlass: "bg-white/70 backdrop-blur-md border border-white/40",
};

// ─── Sub-components ──────────────────────────────────────────────────────────

const StatusBadge = ({ status }: { status: string }) => {
  const isReady = status === "ready";
  return (
    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-semibold uppercase tracking-wider
      ${isReady ? "text-[#306552] bg-[#306552]/10 border border-[#306552]/20"
        : "text-amber-600 bg-amber-50 border border-amber-200"}`}>
      {isReady ? <CheckCircle2 className="w-3.5 h-3.5" /> : <Clock className="w-3.5 h-3.5 animate-spin" />}
      {isReady ? "READY" : status.replace(/_/g, " ")}
    </span>
  );
};

const LogoKnot = () => (
  <div className="relative w-32 h-32 mx-auto flex items-center justify-center my-6">
    <div className="absolute inset-0 flex items-center justify-center opacity-80">
      <div className="w-24 h-24 border-[6px] border-[#306552] rounded-full rotate-45 absolute mix-blend-multiply" />
      <div className="w-24 h-24 border-[6px] border-[#4A8F79] rounded-full -translate-x-3 absolute mix-blend-multiply" />
      <div className="w-24 h-24 border-[6px] border-[#C89B37] rounded-full translate-x-3 absolute mix-blend-multiply" />
      <div className="w-24 h-24 border-[6px] border-[#1A3A2F] rounded-full -translate-y-3 absolute mix-blend-multiply" />
    </div>
    <div className="z-10 bg-white/90 backdrop-blur px-3 py-1.5 rounded-lg shadow-sm border border-white/50 font-black text-xl text-[#111827]">
      Recykal
    </div>
  </div>
);

// ─── Main Component ───────────────────────────────────────────────────────────

export default function Workspace() {
  // ── State ──────────────────────────────────────────────────────────────────
  const [sources, setSources] = useState<Source[]>([]);
  const [activeSourceId, setActiveSourceId] = useState<number | null>(null);
  const [mode, setMode] = useState<"dashboard" | "upload">("upload");

  const [uploadTab, setUploadTab] = useState<"file" | "sheets">("file");
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [fileName, setFileName] = useState("");
  const [sheetsUrl, setSheetsUrl] = useState("");
  const [sheetsName, setSheetsName] = useState("");

  const [messages, setMessages] = useState<Record<number, Message[]>>({});
  const [chatInput, setChatInput] = useState("");
  const [chatLoading, setChatLoading] = useState(false);
  const chatEndRef = useRef<HTMLDivElement>(null);

  const [queryResults, setQueryResults] = useState<Record<number, Record<string, QueryResult | null>>>({});

  // Use a ref set to guard KPI queries — avoids state-based infinite re-render loop
  const queriedRef = useRef<Set<number>>(new Set());

  // ── Fetch sources (polling every 3s) ───────────────────────────────────────

  const fetchSources = useCallback(async () => {
    try {
      const r = await axios.get<Source[]>(`${API}/api/sources`);
      setSources(r.data);
      setActiveSourceId(prev => {
        if (prev === null && r.data.length > 0) {
          setMode("dashboard");
          return r.data[0].id;
        }
        return prev;
      });
    } catch (e) {
      console.error("Failed to fetch sources", e);
    }
  }, []);

  useEffect(() => {
    void fetchSources();
    const interval = setInterval(() => { void fetchSources(); }, 3000);
    return () => clearInterval(interval);
  }, [fetchSources]);

  const activeSource = sources.find(s => s.id === activeSourceId) ?? null;

  // ── File drop ──────────────────────────────────────────────────────────────

  const onDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setDragging(false);
    const f = e.dataTransfer.files[0];
    if (f) { setFile(f); setFileName(f.name.replace(/\.[^.]+$/, "")); }
  }, []);

  // ── Upload file ────────────────────────────────────────────────────────────

  const doUploadFile = async () => {
    if (!file) return;
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("name", fileName || file.name);
      const r = await axios.post<{ id: number }>(`${API}/api/upload`, fd, {
        headers: { "Content-Type": "multipart/form-data" },
      });
      setFile(null);
      setFileName("");
      await fetchSources();
      setActiveSourceId(r.data.id);
      setMode("dashboard");
    } catch (err) {
      const e = err as AxiosError<{ detail: string }>;
      alert("Upload failed: " + (e.response?.data?.detail ?? e.message));
    } finally {
      setUploading(false);
    }
  };

  // ── Connect Google Sheets ──────────────────────────────────────────────────

  const doConnectSheets = async () => {
    if (!sheetsUrl.trim()) return;
    setUploading(true);
    try {
      const r = await axios.post<{ id: number }>(`${API}/api/connect/google-sheets`, {
        name: sheetsName || "Google Sheet",
        url: sheetsUrl,
      });
      setSheetsUrl("");
      setSheetsName("");
      await fetchSources();
      setActiveSourceId(r.data.id);
      setMode("dashboard");
    } catch (err) {
      const e = err as AxiosError<{ detail: string }>;
      alert("Google Sheets connection failed: " + (e.response?.data?.detail ?? e.message));
    } finally {
      setUploading(false);
    }
  };

  // ── KPI queries (guarded by ref to prevent infinite loop) ─────────────────

  const runKpiQueries = useCallback(async (source: Source) => {
    if (!source.kpis_json?.kpis) return;
    if (queriedRef.current.has(source.id)) return;
    queriedRef.current.add(source.id);

    const results: Record<string, QueryResult | null> = {};
    for (const kpi of source.kpis_json.kpis) {
      try {
        const r = await axios.post<QueryResult>(`${API}/api/query`, {
          source_id: source.id,
          sql: kpi.sql_query,
        });
        results[kpi.name] = r.data;
      } catch {
        results[kpi.name] = null;
      }
    }
    setQueryResults(prev => ({ ...prev, [source.id]: results }));
  }, []);

  useEffect(() => {
    if (activeSource?.status === "ready") {
      void runKpiQueries(activeSource);
    }
  }, [activeSource, runKpiQueries]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, chatLoading]);

  // ── Chat ───────────────────────────────────────────────────────────────────

  const sendChat = useCallback(async (query: string) => {
    if (!query.trim() || chatLoading || !activeSource) return;
    const sid = activeSource.id;
    const currentMsgs = messages[sid] ?? [];
    const newMsgs: Message[] = [...currentMsgs, { role: "user", content: query }];
    setMessages(prev => ({ ...prev, [sid]: newMsgs }));
    setChatInput("");
    setChatLoading(true);
    try {
      const r = await axios.post<{ reply: string }>(`${API}/api/chat`, {
        source_id: sid,
        query,
        history: currentMsgs,
      });
      setMessages(prev => ({ ...prev, [sid]: [...newMsgs, { role: "assistant", content: r.data.reply }] }));
    } catch (err) {
      const e = err as AxiosError<{ detail: string }>;
      setMessages(prev => ({ ...prev, [sid]: [...newMsgs, { role: "assistant", content: `⚠️ **Error**: ${e.response?.data?.detail ?? e.message}` }] }));
    } finally {
      setChatLoading(false);
    }
  }, [chatLoading, activeSource, messages]);

  // ── Helpers ────────────────────────────────────────────────────────────────

  const formatChat = (content: string) => content
    .replace(/\*\*(.*?)\*\*/g, '<strong class="font-bold text-[#111827]">$1</strong>')
    .replace(/\n/g, "<br/>")
    .replace(/```([\s\S]*?)```/g, '<pre class="bg-white/50 p-2 rounded text-xs font-mono text-[#306552] overflow-x-auto my-1 border border-white">$1</pre>');

  const buildMiniChart = (data: QueryResult | null | undefined, color: string): object | null => {
    if (!data?.rows?.length || data.rows.length < 2) return null;
    const yData = data.rows.map(r => Number(r[1]) || 0);
    return {
      grid: { top: 5, right: 5, bottom: 5, left: 5 },
      xAxis: { type: "category", show: false },
      yAxis: { type: "value", show: false, min: "dataMin" },
      series: [{
        data: yData, type: "line", smooth: true,
        itemStyle: { opacity: 0 },
        lineStyle: { width: 2, color },
        areaStyle: {
          color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
            { offset: 0, color: color + "40" },
            { offset: 1, color: color + "00" },
          ]),
        },
      }],
    };
  };

  const QUICK_PROMPTS = ["What trends do you see?", "Summarise this dataset", "What are the top KPIs?"];

  // ── Render ─────────────────────────────────────────────────────────────────

  return (
    <div className="flex h-screen w-full bg-[url('/bg-map.jpg')] bg-cover bg-center overflow-hidden text-[#111827] font-sans">

      {/* ── LEFT PANEL ─────────────────────────────────────────────────────── */}
      <div className={`w-[300px] flex flex-col flex-shrink-0 z-30 ${BRAND.panelGlass} rounded-r-3xl m-2 mr-0 shadow-xl overflow-hidden`}>
        <div className="h-[72px] px-6 border-b border-white/40 flex items-center gap-3 bg-white/30">
          <div className="w-8 h-8 rounded-lg bg-[#306552] flex items-center justify-center shadow-inner">
            <Zap className="w-4 h-4 text-white fill-white" />
          </div>
          <div className="flex flex-col">
            <span className="text-[#111827] font-bold text-lg leading-none">Recykal</span>
            <span className="text-[10px] text-[#6B7280] font-semibold uppercase tracking-wider mt-1">Analytics OS</span>
          </div>
        </div>

        <div className="p-4 border-b border-white/30">
          <button
            onClick={() => { setMode("upload"); setActiveSourceId(null); }}
            className={`w-full flex items-center justify-center gap-2 px-4 py-2 rounded-lg font-medium text-sm transition-colors border shadow-sm
              ${mode === "upload" ? "bg-white/80 text-[#306552] border-white" : "bg-white/40 text-[#111827] border-white hover:bg-white/60"}`}>
            <Plus className="w-4 h-4" /> Add Source
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-3 py-4 scrollbar-hide">
          <p className="px-3 py-2 text-xs font-semibold text-[#6B7280] uppercase tracking-wider">Your Datasets</p>
          <div className="space-y-1 mt-1">
            {sources.map(s => (
              <button key={s.id} onClick={() => { setActiveSourceId(s.id); setMode("dashboard"); }}
                className={`w-full flex flex-col items-start px-3 py-2 rounded-lg transition-all text-left border
                  ${activeSourceId === s.id ? "bg-white/80 border-white shadow-sm" : "bg-transparent border-transparent hover:bg-white/40"}`}>
                <div className="flex items-center gap-2 w-full">
                  <FileSpreadsheet className={`w-4 h-4 flex-shrink-0 ${activeSourceId === s.id ? "text-[#306552]" : "text-[#6B7280]"}`} />
                  <span className={`text-sm font-semibold truncate ${activeSourceId === s.id ? "text-[#306552]" : "text-[#374151]"}`}>{s.name}</span>
                </div>
                <div className="mt-1 pl-6"><StatusBadge status={s.status} /></div>
              </button>
            ))}
          </div>

          <div className="mt-10 px-6">
            <LogoKnot />
            <div className="mt-8 text-center">
              <h3 className="font-bold text-sm text-[#306552] flex items-center justify-center gap-1.5 mb-3">
                <Globe className="w-4 h-4" /> Global API Gateway
              </h3>
              <p className="text-xs text-[#4B5563] leading-relaxed font-medium">
                Multi-regional performance management for global logistics data. Key-level metrics across all regions.
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* ── CENTER PANEL ───────────────────────────────────────────────────── */}
      <div className="flex-1 flex flex-col min-w-0 z-10 p-4 overflow-hidden">

        {/* Header */}
        <div className={`py-4 ${BRAND.panelGlass} rounded-2xl mb-4 flex flex-wrap items-center justify-between px-6 gap-4 flex-shrink-0 shadow-lg min-h-[72px]`}>
          <div className="flex items-center gap-3 min-w-fit">
            {mode === "dashboard" && activeSource ? (
              <div className="flex items-center gap-3 text-lg font-bold text-[#111827]">
                <span className="truncate max-w-[200px]">{activeSource.name}</span>
                <span className="text-[#9CA3AF]">|</span>
                <StatusBadge status={activeSource.status} />
              </div>
            ) : (
              <h2 className="text-xl font-bold text-[#111827]">Workspace</h2>
            )}
          </div>

          {mode === "dashboard" && (
            <div className="flex flex-wrap items-center gap-2 bg-white/40 p-1.5 rounded-lg border border-white/60 flex-1 justify-center min-w-[300px]">
              {["Date Range", "Campaign Type", "Platform"].map(l => (
                <button key={l} className="flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-white border border-white shadow-sm text-[#374151] hover:bg-white/80 text-xs font-semibold whitespace-nowrap">
                  {l} <ChevronDown className="w-3 h-3 text-[#9CA3AF]" />
                </button>
              ))}
              <button className="flex items-center gap-2 px-4 py-1.5 rounded-md bg-[#1A3A2F] text-white text-xs font-semibold shadow-md ml-auto hover:bg-[#11251e] whitespace-nowrap">
                Manage KPIs
              </button>
            </div>
          )}

          <div className="flex items-center gap-2 min-w-fit">
            <button className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/60 border border-white shadow-sm text-sm font-medium hover:bg-white/90">
              <Share2 className="w-4 h-4" /> Share
            </button>
            <button onClick={() => void fetchSources()} className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#306552] text-white shadow-md text-sm font-medium hover:bg-[#22473a]">
              <RefreshCw className="w-4 h-4" /> Sync
            </button>
          </div>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto rounded-2xl scrollbar-hide pb-10">

          {/* ── UPLOAD MODE ────────────────────────────────────────────────── */}
          {mode === "upload" && (
            <div className={`max-w-xl mx-auto mt-16 ${BRAND.bgGlass} rounded-2xl p-8 shadow-xl`}>
              <h2 className="text-xl font-bold mb-5 text-center text-[#306552]">Connect Data Source</h2>

              {/* Tabs */}
              <div className="flex rounded-xl overflow-hidden border border-white/60 mb-6 bg-white/30">
                <button onClick={() => setUploadTab("file")}
                  className={`flex-1 flex items-center justify-center gap-2 py-2.5 text-sm font-bold transition-colors
                    ${uploadTab === "file" ? "bg-[#306552] text-white" : "text-[#374151] hover:bg-white/40"}`}>
                  <Upload className="w-4 h-4" /> Upload File
                </button>
                <button onClick={() => setUploadTab("sheets")}
                  className={`flex-1 flex items-center justify-center gap-2 py-2.5 text-sm font-bold transition-colors
                    ${uploadTab === "sheets" ? "bg-[#306552] text-white" : "text-[#374151] hover:bg-white/40"}`}>
                  <Globe className="w-4 h-4" /> Google Sheets
                </button>
              </div>

              {/* File Upload */}
              {uploadTab === "file" && (
                <div className="space-y-3">
                  <div onDragOver={e => { e.preventDefault(); setDragging(true); }}
                    onDragLeave={() => setDragging(false)} onDrop={onDrop}
                    className={`border-2 border-dashed rounded-xl p-10 text-center transition-colors bg-white/50
                      ${dragging ? "border-[#306552] bg-[#306552]/5" : "border-white/80 hover:border-[#306552]/40"}`}>
                    <input type="file" accept=".csv,.xlsx,.xls" className="hidden" id="file-upload"
                      onChange={e => { const f = e.target.files?.[0]; if (f) { setFile(f); setFileName(f.name.replace(/\.[^.]+$/, "")); } }} />
                    <label htmlFor="file-upload" className="cursor-pointer flex flex-col items-center gap-2">
                      <Upload className="w-8 h-8 text-[#306552]" />
                      <p className="font-semibold text-[#111827]">{file ? file.name : "Click or drag CSV / Excel file"}</p>
                      <p className="text-xs text-[#6B7280]">Supports .csv, .xlsx, .xls</p>
                    </label>
                  </div>
                  {file && (
                    <>
                      <input value={fileName} onChange={e => setFileName(e.target.value)}
                        placeholder="Dataset name..."
                        className="w-full px-4 py-2 rounded-lg border border-white bg-white/70 text-sm font-medium focus:outline-none focus:ring-2 focus:ring-[#306552]/50" />
                      <button onClick={() => void doUploadFile()} disabled={uploading}
                        className="w-full py-3 bg-[#306552] text-white rounded-lg font-bold shadow-md disabled:opacity-60 hover:bg-[#22473a] transition-colors">
                        {uploading ? "⏳ Analysing with AI..." : "🚀 Analyse Dataset"}
                      </button>
                    </>
                  )}
                </div>
              )}

              {/* Google Sheets */}
              {uploadTab === "sheets" && (
                <div className="space-y-3">
                  <p className="text-xs text-[#6B7280] bg-white/50 rounded-lg p-3 border border-white">
                    ⚠️ The Google Sheet must be <strong>publicly shared</strong> — Anyone with the link can view.
                  </p>
                  <input value={sheetsUrl} onChange={e => setSheetsUrl(e.target.value)}
                    placeholder="https://docs.google.com/spreadsheets/d/..."
                    className="w-full px-4 py-2.5 rounded-lg border border-white bg-white/70 text-sm font-medium focus:outline-none focus:ring-2 focus:ring-[#306552]/50" />
                  <input value={sheetsName} onChange={e => setSheetsName(e.target.value)}
                    placeholder="Dataset name (e.g. Sales Q1 2024)"
                    className="w-full px-4 py-2.5 rounded-lg border border-white bg-white/70 text-sm font-medium focus:outline-none focus:ring-2 focus:ring-[#306552]/50" />
                  <button onClick={() => void doConnectSheets()} disabled={uploading || !sheetsUrl.trim()}
                    className="w-full py-3 bg-[#306552] text-white rounded-lg font-bold shadow-md disabled:opacity-60 hover:bg-[#22473a] transition-colors">
                    {uploading ? "⏳ Connecting..." : "🔗 Connect Sheet"}
                  </button>
                </div>
              )}
            </div>
          )}

          {/* ── DASHBOARD MODE ─────────────────────────────────────────────── */}
          {mode === "dashboard" && activeSource && (
            <div className="max-w-[1200px] mx-auto space-y-4">

              {/* KPI Cards */}
              <div className="grid grid-cols-4 gap-4">
                {[
                  { label: "TOTAL RECORDS", value: activeSource.metadata_json?.row_count?.toLocaleString() ?? "—", color: "green", icon: Database },
                  { label: "DIMENSIONS", value: activeSource.metadata_json?.columns?.length ?? "—", color: "green", icon: LayoutDashboard },
                  { label: "KPIS TRACKED", value: activeSource.kpis_json?.kpis?.length ?? "0", color: "gold", icon: TrendingUp, extra: "Defined in KPI analysis" },
                  { label: "AI INSIGHTS", value: activeSource.insights_json?.insights?.length ?? "0", color: "gold", icon: Zap, extra: "AI analysis complete" },
                ].map((card, i) => {
                  const isGreen = card.color === "green";
                  const firstKpiData = i === 0 && activeSource.kpis_json?.kpis?.[0]
                    ? (queryResults[activeSource.id] ?? {})[activeSource.kpis_json.kpis[0].name]
                    : undefined;
                  const chartOption = buildMiniChart(firstKpiData, "#306552");
                  return (
                    <div key={i} className="flex flex-col rounded-xl overflow-hidden shadow-xl bg-white/60 border border-white/50 backdrop-blur-md">
                      <div className={`${isGreen ? "bg-[#306552]" : "bg-[#C89B37]"} px-4 py-2.5 flex items-center gap-2 text-white border-b border-black/10`}>
                        <card.icon className="w-4 h-4 opacity-90" />
                        <span className="text-[10px] font-bold uppercase tracking-widest">{card.label}</span>
                      </div>
                      <div className="flex-1 p-5 flex flex-col justify-between min-h-[140px]">
                        <p className="text-4xl font-black text-[#111827]">{card.value}</p>
                        {card.extra ? (
                          <div className="mt-4">
                            <p className="text-sm font-bold text-[#111827] truncate">{card.extra}</p>
                            {i === 3 && (
                              <button className="mt-3 w-full py-2 bg-[#1A3A2F] hover:bg-[#11251e] text-white text-[11px] font-bold rounded-lg shadow-md transition-colors">
                                Request New Insight
                              </button>
                            )}
                          </div>
                        ) : (
                          <div className="h-14 w-full mt-3 -mb-2 -ml-1">
                            {chartOption ? (
                              <ReactECharts option={chartOption} style={{ height: "100%", width: "100%" }} />
                            ) : (
                              <svg className="w-full h-full text-[#306552]/30" preserveAspectRatio="none" viewBox="0 0 100 20">
                                <path d="M0 20 L10 15 L20 18 L30 10 L40 12 L50 5 L60 14 L70 8 L80 15 L90 4 L100 10 L100 20 Z" fill="currentColor" />
                                <path d="M0 20 L10 15 L20 18 L30 10 L40 12 L50 5 L60 14 L70 8 L80 15 L90 4 L100 10" fill="transparent" stroke="#306552" strokeWidth="1.5" />
                              </svg>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Executive Summary */}
              <div className={`${BRAND.bgGlass} rounded-xl p-5 shadow-lg`}>
                <div className="flex items-center gap-2 mb-2">
                  <Share2 className="w-4 h-4 text-[#306552]" />
                  <h3 className="text-sm font-bold text-[#111827] uppercase tracking-wider">Executive Summary</h3>
                </div>
                <p className="text-xs text-[#374151] leading-relaxed font-medium">
                  {activeSource.insights_json?.executive_summary
                    ?? activeSource.context_json?.summary
                    ?? "Performance across dimensions is stable. Upload or sync data to generate AI insights."}
                </p>
              </div>

              {/* Charts & Insights */}
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                <div className={`lg:col-span-2 ${BRAND.bgGlass} rounded-xl p-5 shadow-lg flex flex-col`}>
                  <div className="flex items-center justify-between mb-4">
                    <h3 className="text-sm font-bold text-[#111827] uppercase tracking-wider">Performance Dashboard</h3>
                    <button onClick={() => { queriedRef.current.delete(activeSource.id); void runKpiQueries(activeSource); }}
                      className="text-xs font-semibold px-2 py-1 rounded bg-white/50 border border-white flex items-center gap-1.5 text-[#374151] shadow-sm hover:bg-white/80">
                      <RefreshCw className="w-3 h-3" /> Sync Data
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-4 flex-1">
                    {activeSource.kpis_json?.kpis?.slice(0, 2).map((kpi, i) => {
                      const data = (queryResults[activeSource.id] ?? {})[kpi.name];
                      return (
                        <div key={i} className="bg-white/40 rounded-lg p-3 border border-white/60 shadow-sm flex flex-col">
                          <h4 className="text-xs font-bold text-[#111827] mb-2 truncate" title={kpi.name}>{kpi.name}</h4>
                          <div className="flex-1 min-h-[150px] w-full">
                            {data && data.rows.length > 1 ? (
                              <ReactECharts option={{
                                grid: { top: 10, right: 10, bottom: 20, left: 30 },
                                xAxis: { type: "category", data: data.rows.map(r => r[0]), axisLabel: { fontSize: 9 } },
                                yAxis: { type: "value", splitLine: { lineStyle: { type: "dashed" } }, axisLabel: { fontSize: 9 } },
                                series: [{ data: data.rows.map(r => Number(r[1])), type: "line", smooth: true, areaStyle: { opacity: 0.1 }, lineStyle: { color: "#306552" } }],
                              }} style={{ height: "100%", width: "100%" }} />
                            ) : (
                              <div className="h-full flex items-center justify-center text-xs text-[#6B7280]">
                                {data === null ? "Query failed" : "No timeseries data"}
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                    {(!activeSource.kpis_json?.kpis || activeSource.kpis_json.kpis.length === 0) && (
                      <div className="col-span-2 h-full flex items-center justify-center text-xs text-[#6B7280] py-10">
                        <div className="text-center">
                          <Zap className="w-6 h-6 mx-auto mb-2 text-[#9CA3AF]" />
                          {activeSource.status === "ready" ? "No KPIs found in this dataset." : `Processing... (${activeSource.status})`}
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                <div className={`${BRAND.bgGlass} rounded-xl p-5 shadow-lg`}>
                  <h3 className="text-sm font-bold text-[#111827] uppercase tracking-wider mb-4">Actionable Insights</h3>
                  {activeSource.insights_json?.insights && activeSource.insights_json.insights.length > 0 ? (
                    <div className="space-y-3">
                      {(activeSource.insights_json.insights as string[]).slice(0, 4).map((ins, i) => (
                        <div key={i} className="text-xs text-[#374151] bg-white/50 rounded-lg p-2.5 border border-white leading-relaxed">{ins}</div>
                      ))}
                    </div>
                  ) : (
                    <div className="flex flex-col items-center justify-center h-[200px] text-center text-[#6B7280]">
                      <Zap className="w-8 h-8 text-[#9CA3AF] mb-3" />
                      <p className="text-sm font-bold text-[#111827]">No insights yet.</p>
                      <p className="text-xs mt-1">Add KPIs to generate AI insights.</p>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* ── RIGHT PANEL (Chat) ─────────────────────────────────────────────── */}
      <div className={`w-[350px] flex flex-col flex-shrink-0 z-30 ${BRAND.panelGlass} rounded-l-3xl m-2 ml-0 shadow-2xl overflow-hidden`}>
        <div className="h-[72px] px-6 border-b border-white/40 flex items-center gap-3 bg-white/30">
          <div className="w-10 h-10 rounded-full bg-[#1A3A2F] border-2 border-white shadow flex items-center justify-center overflow-hidden">
            <Globe className="w-6 h-6 text-white/60" />
          </div>
          <div>
            <p className="text-base font-bold text-[#111827] leading-none">AI Copilot</p>
            <div className="flex items-center gap-1.5 mt-1">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shadow-[0_0_5px_#10b981]" />
              <p className="text-[10px] text-[#6B7280] font-bold uppercase tracking-wider">Online</p>
            </div>
          </div>
        </div>

        {/* Messages */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4 scrollbar-hide bg-white/10">
          {!activeSource ? (
            <div className="flex flex-col items-center justify-center h-full text-center gap-3 py-12">
              <Globe className="w-10 h-10 text-[#9CA3AF]" />
              <p className="text-sm font-bold text-[#374151]">No dataset selected</p>
              <p className="text-xs text-[#6B7280]">Upload or connect a data source to start chatting.</p>
            </div>
          ) : (messages[activeSource.id] ?? []).length === 0 ? (
            <div className="flex flex-col items-center justify-center h-full text-center gap-3 py-10">
              <div className="w-12 h-12 rounded-full bg-[#1A3A2F] flex items-center justify-center mb-1">
                <Globe className="w-7 h-7 text-white/60" />
              </div>
              <p className="text-sm font-bold text-[#374151]">Ask me anything about</p>
              <p className="text-sm font-bold text-[#306552] truncate max-w-[200px]">{activeSource.name}</p>
              <div className="flex flex-col gap-2 w-full mt-2">
                {QUICK_PROMPTS.map(q => (
                  <button key={q} onClick={() => void sendChat(q)}
                    className="w-full text-xs text-left px-3 py-2 rounded-lg bg-white/60 border border-white hover:bg-white/90 text-[#374151] font-medium shadow-sm transition-colors">
                    💬 {q}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <>
              {(messages[activeSource.id] ?? []).map((msg, i) => (
                <div key={i} className={`flex items-end gap-2 ${msg.role === "user" ? "flex-row-reverse" : ""}`}>
                  <div className={`w-8 h-8 rounded-full flex-shrink-0 border-2 border-white shadow flex items-center justify-center
                    ${msg.role === "user" ? "bg-white" : "bg-[#1A3A2F]"}`}>
                    {msg.role === "user"
                      ? <User className="w-4 h-4 text-[#374151]" />
                      : <Globe className="w-5 h-5 text-white/60" />}
                  </div>
                  <div className="flex flex-col max-w-[75%]">
                    <div className={`px-4 py-3 text-sm font-medium backdrop-blur-md border shadow-md
                      ${msg.role === "user"
                        ? "bg-[#1A3A2F]/90 border-[#1A3A2F] text-white rounded-[20px] rounded-br-sm"
                        : "bg-white/80 border-white text-[#111827] rounded-[20px] rounded-bl-sm"}`}
                      dangerouslySetInnerHTML={{ __html: formatChat(msg.content) }} />
                  </div>
                </div>
              ))}
              {chatLoading && (
                <div className="flex items-end gap-2">
                  <div className="w-8 h-8 rounded-full flex-shrink-0 bg-[#1A3A2F] border-2 border-white shadow flex items-center justify-center">
                    <Globe className="w-5 h-5 text-white/60" />
                  </div>
                  <div className="px-4 py-3 rounded-[20px] rounded-bl-sm bg-white/80 border border-white shadow-md flex items-center gap-1.5">
                    <div className="w-1.5 h-1.5 rounded-full bg-[#1A3A2F]/50 animate-bounce" />
                    <div className="w-1.5 h-1.5 rounded-full bg-[#1A3A2F]/50 animate-bounce [animation-delay:100ms]" />
                    <div className="w-1.5 h-1.5 rounded-full bg-[#1A3A2F]/50 animate-bounce [animation-delay:200ms]" />
                  </div>
                </div>
              )}
              <div ref={chatEndRef} />
            </>
          )}
        </div>

        {/* Input */}
        <div className="p-3 border-t border-white/40 bg-white/30 backdrop-blur-md">
          <form onSubmit={e => { e.preventDefault(); void sendChat(chatInput); }} className="relative flex items-center">
            <input value={chatInput} onChange={e => setChatInput(e.target.value)}
              placeholder={activeSource ? "Ask a question..." : "Select a dataset first..."}
              disabled={!activeSource || chatLoading}
              className="w-full pl-4 pr-10 py-3 bg-white/60 border border-white rounded-xl text-sm font-medium text-[#111827] focus:outline-none focus:ring-2 focus:ring-[#306552]/50 shadow-inner disabled:opacity-50" />
            <button type="submit" disabled={!chatInput.trim() || chatLoading || !activeSource}
              className="absolute right-1.5 w-8 h-8 bg-[#306552] disabled:opacity-40 rounded-lg flex items-center justify-center text-white shadow-sm hover:bg-[#22473a]">
              <Send className="w-3.5 h-3.5 ml-0.5" />
            </button>
          </form>
        </div>
      </div>

    </div>
  );
}
