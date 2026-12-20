import { useEffect, useMemo, useState } from "react";
import { Database, ExternalLink, Pause, Play, Search, Trash2, X } from "lucide-react";
import type { IntelAssessment, IntelBackfillRun, IntelRecord, IntelType } from "../types/intel";
import { bulkAssessLocalIntelIndicators, clearLocalIntelLibrary, getLocalIntelBackfillStatus, getLocalIntelRecords, pauseLocalIntelBackfill, runLocalIntelBackfill } from "../lib/localStore";

type Props = { records: IntelRecord[]; onRecordsChange: (records: IntelRecord[]) => void; onRemove: (id: string) => Promise<void> | void; onAssess: (id: string, assessment: IntelAssessment) => Promise<void> | void; onClose: () => void };
const assessments: { value: IntelAssessment | "ALL"; label: string }[] = [
  { value: "ALL", label: "All assessments" }, { value: "UNREVIEWED", label: "Unreviewed" },
  { value: "SUSPICIOUS", label: "Suspicious" }, { value: "MALICIOUS", label: "Malicious" }, { value: "BENIGN", label: "Benign" },
];
const types: Array<IntelType | "ALL"> = ["ALL", "CVE", "IPv4", "Domain", "URL", "MD5", "SHA-1", "SHA-256"];
const PAGE_SIZE = 25;

export function IntelLibrary({ records, onRecordsChange, onRemove, onAssess, onClose }: Props) {
  const [query, setQuery] = useState("");
  const [typeFilter, setTypeFilter] = useState<IntelType | "ALL">("ALL");
  const [assessmentFilter, setAssessmentFilter] = useState<IntelAssessment | "ALL">("ALL");
  const [sortMode, setSortMode] = useState<"priority" | "sightings" | "recent">("priority");
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<string[]>([]);
  const [backfill, setBackfill] = useState<IntelBackfillRun | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => { getLocalIntelBackfillStatus().then(setBackfill).catch((error) => setMessage(error instanceof Error ? error.message : "Could not read history analysis status.")); }, []);
  const groups = useMemo(() => {
    const search = query.trim().toLowerCase();
    const matching = records.filter((record) => (typeFilter === "ALL" || record.type === typeFilter)
      && (assessmentFilter === "ALL" || record.assessment === assessmentFilter)
      && (!search || `${record.type} ${record.value} ${record.assessment} ${record.articleTitle} ${record.source} ${record.note}`.toLowerCase().includes(search)));
    const grouped = new Map<string, IntelRecord[]>();
    for (const record of matching) {
      const key = record.indicatorId ?? `${record.type}:${record.canonicalValue ?? record.value.toLowerCase()}`;
      const list = grouped.get(key); if (list) list.push(record); else grouped.set(key, [record]);
    }
    const allByArticle = new Map<string, Map<string, { type: IntelType; value: string; count: number }>>();
    for (const record of records) {
      const key = record.indicatorId ?? `${record.type}:${record.canonicalValue ?? record.value.toLowerCase()}`;
      const indicators = allByArticle.get(record.articleId) ?? new Map();
      const entry = indicators.get(key) ?? { type: record.type, value: record.value, count: 0 };
      entry.count++; indicators.set(key, entry); allByArticle.set(record.articleId, indicators);
    }
    const result = [...grouped.entries()].map(([key, sightings]) => {
      sightings.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      const articleIds = new Set(sightings.map((record) => record.articleId));
      const related = new Map<string, { type: IntelType; value: string; articles: Set<string> }>();
      for (const articleId of articleIds) for (const [relatedKey, item] of allByArticle.get(articleId) ?? []) {
        if (relatedKey === key) continue;
        const entry = related.get(relatedKey) ?? { type: item.type, value: item.value, articles: new Set<string>() };
        entry.articles.add(articleId); related.set(relatedKey, entry);
      }
      return { key, sightings, related: [...related.entries()].map(([relatedKey, item]) => ({ key: relatedKey, type: item.type, value: item.value, articleCount: item.articles.size })).sort((a, b) => b.articleCount - a.articleCount || a.value.localeCompare(b.value)) };
    });
    return result.sort((a, b) => {
      if (sortMode === "sightings" && a.sightings.length !== b.sightings.length) return b.sightings.length - a.sightings.length;
      if (sortMode === "priority") {
        const priority = (group: typeof a) => group.sightings.filter((item) => item.assessment === "UNREVIEWED").length;
        if (priority(a) !== priority(b)) return priority(b) - priority(a);
        if (a.sightings.length !== b.sightings.length) return b.sightings.length - a.sightings.length;
      }
      return b.sightings[0].updatedAt.localeCompare(a.sightings[0].updatedAt);
    });
  }, [assessmentFilter, query, records, sortMode, typeFilter]);
  const pageCount = Math.max(1, Math.ceil(groups.length / PAGE_SIZE));
  const visibleGroups = groups.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const visibleKeys = visibleGroups.map((group) => group.key);

  useEffect(() => { setPage(1); setSelected([]); }, [query, typeFilter, assessmentFilter, sortMode]);
  useEffect(() => { if (page > pageCount) setPage(pageCount); }, [page, pageCount]);
  function toggleSelect(key: string) { setSelected((current) => current.includes(key) ? current.filter((item) => item !== key) : [...current, key]); }
  async function assessSelected(assessment: IntelAssessment) {
    setBusy(true); setMessage("");
    try { await bulkAssessLocalIntelIndicators(selected, assessment); onRecordsChange(await getLocalIntelRecords()); setSelected([]); }
    catch (error) { setMessage(error instanceof Error ? error.message : "Could not update the selected indicators."); }
    finally { setBusy(false); }
  }
  async function startBackfill() {
    setBusy(true); setMessage("");
    try {
      const result = await runLocalIntelBackfill(setBackfill);
      setBackfill(result); onRecordsChange(await getLocalIntelRecords());
    } catch (error) { setMessage(error instanceof Error ? error.message : "History analysis failed."); getLocalIntelBackfillStatus().then(setBackfill).catch(() => undefined); }
    finally { setBusy(false); }
  }
  async function clearLibrary() {
    if (!window.confirm("Delete all local CTI indicators and article sightings from this browser? This cannot be undone.")) return;
    setBusy(true); setMessage("");
    try { await clearLocalIntelLibrary(); onRecordsChange(await getLocalIntelRecords()); setSelected([]); }
    catch (error) { setMessage(error instanceof Error ? error.message : "Could not clear the local CTI library."); }
    finally { setBusy(false); }
  }
  const uniqueCount = new Set(records.map((record) => record.indicatorId ?? `${record.type}:${record.value.toLowerCase()}`)).size;
  const progress = backfill && backfill.totalArticles ? Math.min(100, Math.round(backfill.processedArticles / backfill.totalArticles * 100)) : 0;

  return <div className="details-overlay" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <section className="details-dialog intel-library-dialog" role="dialog" aria-modal="true" aria-labelledby="intel-library-title">
      <header><div><h2 id="intel-library-title"><Database size={20} /> CTI Library</h2><p>Normalized indicators linked to their source articles.</p><div className="intel-library-summary"><span>{uniqueCount.toLocaleString()} indicators</span><span>Browser-local data</span><span>{records.length.toLocaleString()} article sightings</span></div></div><button className="icon-button" onClick={onClose} aria-label="Close"><X size={18} /></button></header>
      <section className="intel-backfill-panel">
        <div><strong>Index article history</strong><p>Analyze cached articles in batches. New indicators remain unreviewed until you qualify them.</p>
          {backfill?.status === "COMPLETED" ? <small>Last analysis completed: {backfill.totalArticles.toLocaleString()} articles · {backfill.createdIndicators.toLocaleString()} new indicators · {backfill.createdSightings.toLocaleString()} sightings · {backfill.removedSightings.toLocaleString()} stale detections removed</small> : <small>{backfill?.totalArticles ?? 0} cached articles available for analysis</small>}
        </div>
        <div className="intel-backfill-controls">
          {backfill?.status === "RUNNING" ? <button type="button" onClick={() => { pauseLocalIntelBackfill(); setMessage("Pause requested; the current batch will finish first."); }}><Pause size={14} /> Pause</button> : <button type="button" className="primary" onClick={() => void startBackfill()} disabled={busy}><Play size={14} /> {backfill?.status === "PAUSED" || backfill?.status === "FAILED" ? "Resume analysis" : backfill?.status === "COMPLETED" ? "Rerun analysis" : "Start analysis"}</button>}
          <span>{backfill?.status ?? "NOT_STARTED"} · {backfill?.processedArticles ?? 0}/{backfill?.totalArticles ?? 0} articles · {progress}%</span>
        </div>
        <progress max={100} value={progress} aria-label="History analysis progress" />
        {backfill?.errorMessage ? <p className="feed-error">{backfill.errorMessage}</p> : null}
      </section>
      <div className="intel-library-filters">
        <label className="intel-library-search"><Search size={15} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search CVEs, indicators, sources..." /></label>
        <select aria-label="Filter by indicator type" value={typeFilter} onChange={(event) => setTypeFilter(event.target.value as IntelType | "ALL")}>{types.map((item) => <option key={item} value={item}>{item === "ALL" ? "All types" : item}</option>)}</select>
        <select aria-label="Filter by analyst assessment" value={assessmentFilter} onChange={(event) => setAssessmentFilter(event.target.value as IntelAssessment | "ALL")}>{assessments.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select>
        <select aria-label="Sort intelligence records" value={sortMode} onChange={(event) => setSortMode(event.target.value as typeof sortMode)}><option value="priority">Review priority</option><option value="sightings">Most sightings</option><option value="recent">Recently updated</option></select>
      </div>
      <div className="intel-bulk-toolbar">
        <label><input type="checkbox" checked={visibleKeys.length > 0 && visibleKeys.every((key) => selected.includes(key))} onChange={(event) => setSelected(event.target.checked ? [...new Set([...selected, ...visibleKeys])] : selected.filter((key) => !visibleKeys.includes(key)))} /> Select page</label>
        <span>{selected.length} selected</span>
        <select aria-label="Set selected indicator assessment" defaultValue="" disabled={!selected.length || busy} onChange={(event) => { if (event.target.value) void assessSelected(event.target.value as IntelAssessment); event.target.value = ""; }}><option value="">Set assessment…</option>{assessments.filter((item) => item.value !== "ALL").map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select>
        <button type="button" onClick={() => void clearLibrary()} disabled={busy || !records.length}><Trash2 size={14} /> Clear library</button>
        <span className="intel-page-control">{groups.length ? (page - 1) * PAGE_SIZE + 1 : 0}–{Math.min(page * PAGE_SIZE, groups.length)} of {groups.length}<button type="button" disabled={page <= 1} onClick={() => setPage((value) => value - 1)}>Previous</button><button type="button" disabled={page >= pageCount} onClick={() => setPage((value) => value + 1)}>Next</button></span>
      </div>
      {message ? <div className="feed-error" role="alert">{message}</div> : null}
      {visibleGroups.length ? <div className="intel-library-list">{visibleGroups.map(({ key, sightings, related }) => {
        const representative = sightings[0];
        return <article className="intel-library-row" key={key}>
          <label className="intel-indicator-select"><input type="checkbox" checked={selected.includes(key)} onChange={() => toggleSelect(key)} aria-label={`Select ${representative.value}`} /></label>
          <div className="intel-record-main"><span className="intel-kind">{representative.type}</span><code>{representative.value}</code><span className="intel-sighting-count">{sightings.length} sighting{sightings.length === 1 ? "" : "s"}</span></div>
          {related.length ? <div className="intel-related"><span>Also found in the same articles:</span><div>{related.slice(0, 6).map((item) => <button type="button" key={item.key} title={`Found together in ${item.articleCount} article${item.articleCount === 1 ? "" : "s"}`} onClick={() => { setTypeFilter("ALL"); setAssessmentFilter("ALL"); setQuery(item.value); }}><span>{item.type}</span> {item.value}<small>{item.articleCount}</small></button>)}{related.length > 6 ? <span className="intel-related-more">+{related.length - 6} more</span> : null}</div></div> : null}
          <div className="intel-sightings">{sightings.map((record) => <div className="intel-sighting" key={record.id}>
            <div className="intel-sighting-copy"><strong>{record.articleTitle}</strong><span>{record.source} · First seen {new Date(record.firstSeenAt).toLocaleDateString("en-GB")}{record.autoExtracted ? " · Extracted" : " · Analyst added"}</span>{record.note ? <p>{record.note}</p> : null}</div>
            <span className={`intel-assessment assessment-${record.assessment.toLowerCase()}`}>{assessments.find((item) => item.value === record.assessment)?.label}</span><span className="intel-confidence">Confidence {record.confidence}%</span>
            <div className="intel-library-actions"><a href={record.articleUrl} target="_blank" rel="noreferrer"><ExternalLink size={13} /> Article</a><label>Assessment<select value={record.assessment} onChange={(event) => void onAssess(record.id, event.target.value as IntelAssessment)}>{assessments.filter((item) => item.value !== "ALL").map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label><button type="button" onClick={() => void onRemove(record.id)} aria-label={`Remove ${record.value} sighting from ${record.source}`}><Trash2 size={14} /> Remove</button></div>
          </div>)}</div>
        </article>;
      })}</div> : <div className="intel-empty-note">{records.length ? "No intelligence records match this search." : "No records yet. Run history analysis or open an article's Details to create a local CVE or IOC record."}</div>}
      <p className="details-local-note">This library exists only in this browser profile. Use Export backup to move it to another browser.</p>
    </section>
  </div>;
}
