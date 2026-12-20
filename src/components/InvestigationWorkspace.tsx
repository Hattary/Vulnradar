import { useMemo, useState } from "react";
import { BriefcaseBusiness, Clock3, Download, ExternalLink, Plus, Trash2, X } from "lucide-react";
import type { Article } from "../types/article";
import type { IntelRecord } from "../types/intel";
import type { Investigation, InvestigationStatus } from "../types/investigation";
import { addLocalInvestigationNote, createLocalInvestigation, linkLocalInvestigationArticle, linkLocalInvestigationIntel, updateLocalInvestigationStatus } from "../lib/localStore";

type Props = {
  investigations: Investigation[];
  articles: Article[];
  records: IntelRecord[];
  onChange: () => void;
  onDelete: (id: string) => void;
  onClose: () => void;
};

const statusLabels: Record<InvestigationStatus, string> = { OPEN: "Open", IN_PROGRESS: "In progress", CLOSED: "Closed" };

function downloadReport(investigation: Investigation, articles: Article[], records: IntelRecord[]) {
  const linkedArticles = articles.filter((article) => investigation.articleIds.includes(article.id));
  const linkedRecords = records.filter((record) => investigation.intelRecordIds.includes(record.id));
  const date = (value: string) => new Date(value).toLocaleString("en-GB");
  const lines = [
    `# ${investigation.title}`, "", `**Status:** ${statusLabels[investigation.status]}`, `**Created:** ${date(investigation.createdAt)}`, `**Updated:** ${date(investigation.updatedAt)}`, "",
    investigation.description || "No investigation summary.", "", "## Articles", "",
    ...(linkedArticles.length ? linkedArticles.map((article) => `- [${article.title}](${article.url}) — ${article.source} · ${article.publishedAt ? date(article.publishedAt) : "date unknown"}`) : ["No articles linked."]),
    "", "## Indicators", "",
    ...(linkedRecords.length ? linkedRecords.map((record) => `- **${record.type}: ${record.value}** — ${record.assessment.toLowerCase()}, confidence ${record.confidence}% · [${record.source}](${record.articleUrl})${record.note ? `\n  - ${record.note.replace(/\n/g, "\n  - ")}` : ""}`) : ["No indicators linked."]),
    "", "## Investigation timeline", "",
    ...[...investigation.events].sort((a, b) => a.createdAt.localeCompare(b.createdAt)).map((event) => `- ${date(event.createdAt)} — ${event.text.replace(/\n/g, "\n  ")}`),
  ];
  const blob = new Blob([lines.join("\n")], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `${investigation.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "investigation"}.md`;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function InvestigationWorkspace({ investigations, articles, records, onChange, onDelete, onClose }: Props) {
  const [selectedId, setSelectedId] = useState(investigations[0]?.id ?? "");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [note, setNote] = useState("");
  const [articleSearch, setArticleSearch] = useState("");
  const [recordSearch, setRecordSearch] = useState("");
  const [articleToLink, setArticleToLink] = useState("");
  const [recordToLink, setRecordToLink] = useState("");
  const selected = investigations.find((item) => item.id === selectedId) ?? investigations[0];
  const linkedArticles = useMemo(() => selected ? articles.filter((article) => selected.articleIds.includes(article.id)) : [], [articles, selected]);
  const linkedRecords = useMemo(() => selected ? records.filter((record) => selected.intelRecordIds.includes(record.id)) : [], [records, selected]);
  const availableArticles = useMemo(() => {
    const query = articleSearch.trim().toLowerCase();
    return articles.filter((article) => !selected?.articleIds.includes(article.id)
      && (!query || `${article.title} ${article.source}`.toLowerCase().includes(query))).slice(0, 100);
  }, [articleSearch, articles, selected]);
  const availableRecords = useMemo(() => {
    const query = recordSearch.trim().toLowerCase();
    return records.filter((record) => !selected?.intelRecordIds.includes(record.id)
      && (!query || `${record.type} ${record.value} ${record.articleTitle}`.toLowerCase().includes(query))).slice(0, 100);
  }, [recordSearch, records, selected]);

  function createCase(event: React.FormEvent) {
    event.preventDefault();
    if (!title.trim()) return;
    const investigation = createLocalInvestigation(title, description);
    setSelectedId(investigation.id);
    setTitle("");
    setDescription("");
    onChange();
  }

  function refreshSelection() { onChange(); }

  return <div className="details-overlay" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <section className="details-dialog investigation-dialog" role="dialog" aria-modal="true" aria-labelledby="investigation-title">
      <header><div><h2 id="investigation-title"><BriefcaseBusiness size={19} /> Investigations</h2><p>{investigations.length} local dossier{investigations.length === 1 ? "" : "s"} · stored in this browser</p></div><button className="icon-button" onClick={onClose} aria-label="Close"><X size={18} /></button></header>
      <div className="investigation-workspace">
        <aside className="investigation-sidebar">
          <form className="investigation-create" onSubmit={createCase}>
            <strong>New investigation</strong>
            <input value={title} onChange={(event) => setTitle(event.target.value)} placeholder="Investigation title" maxLength={120} required />
            <textarea value={description} onChange={(event) => setDescription(event.target.value)} placeholder="Summary or objective" rows={2} maxLength={600} />
            <button type="submit" className="primary"><Plus size={14} /> Create dossier</button>
          </form>
          <div className="investigation-list">{investigations.map((item) => <button type="button" className={item.id === selected?.id ? "selected" : ""} key={item.id} onClick={() => setSelectedId(item.id)}>
            <strong>{item.title}</strong><span>{statusLabels[item.status]} · {item.articleIds.length} articles · {item.intelRecordIds.length} indicators</span>
          </button>)}</div>
        </aside>
        {selected ? <div className="investigation-content">
          <div className="investigation-heading"><div><span className="investigation-status">{statusLabels[selected.status]}</span><h3>{selected.title}</h3><p>{selected.description || "No summary or objective added."}</p></div>
            <div className="investigation-heading-actions"><select aria-label="Investigation status" value={selected.status} onChange={(event) => { updateLocalInvestigationStatus(selected.id, event.target.value as InvestigationStatus); refreshSelection(); }}>
              {Object.entries(statusLabels).map(([value, label]) => <option value={value} key={value}>{label}</option>)}
            </select><button type="button" onClick={() => downloadReport(selected, articles, records)}><Download size={14} /> Export report</button></div>
          </div>

          <section className="investigation-links">
            <div className="investigation-link-section"><h4>Articles <span>{linkedArticles.length}</span></h4>
              <div className="investigation-link-picker"><input value={articleSearch} onChange={(event) => setArticleSearch(event.target.value)} placeholder="Search local articles..." /><select value={articleToLink} onChange={(event) => setArticleToLink(event.target.value)}><option value="">Choose an article</option>{availableArticles.map((article) => <option value={article.id} key={article.id}>{article.source} · {article.title.slice(0, 110)}</option>)}</select><button type="button" disabled={!articleToLink} onClick={() => { const article = articles.find((item) => item.id === articleToLink); if (article) linkLocalInvestigationArticle(selected.id, article, true); setArticleToLink(""); setArticleSearch(""); refreshSelection(); }}><Plus size={13} /> Add</button></div>
              {linkedArticles.length ? <ul>{linkedArticles.map((article) => <li key={article.id}><a href={article.url} target="_blank" rel="noreferrer"><ExternalLink size={12} /> {article.title}</a><span>{article.source}</span><button type="button" onClick={() => { linkLocalInvestigationArticle(selected.id, article, false); refreshSelection(); }} aria-label="Unlink article"><X size={13} /></button></li>)}</ul> : <p className="investigation-empty">No articles linked yet.</p>}
            </div>
            <div className="investigation-link-section"><h4>Indicators <span>{linkedRecords.length}</span></h4>
              <div className="investigation-link-picker"><input value={recordSearch} onChange={(event) => setRecordSearch(event.target.value)} placeholder="Search saved indicators..." /><select value={recordToLink} onChange={(event) => setRecordToLink(event.target.value)}><option value="">Choose an indicator</option>{availableRecords.map((record) => <option value={record.id} key={record.id}>{record.type}: {record.value} · {record.assessment}</option>)}</select><button type="button" disabled={!recordToLink} onClick={() => { const record = records.find((item) => item.id === recordToLink); if (record) linkLocalInvestigationIntel(selected.id, record, true); setRecordToLink(""); setRecordSearch(""); refreshSelection(); }}><Plus size={13} /> Add</button></div>
              {linkedRecords.length ? <ul>{linkedRecords.map((record) => <li key={record.id}><div><strong>{record.type}: {record.value}</strong><span>{record.assessment} · Confidence {record.confidence}% · {record.source}</span></div><button type="button" onClick={() => { linkLocalInvestigationIntel(selected.id, record, false); refreshSelection(); }} aria-label="Unlink indicator"><X size={13} /></button></li>)}</ul> : <p className="investigation-empty">No indicators linked yet.</p>}
            </div>
          </section>

          <form className="investigation-note-form" onSubmit={(event) => { event.preventDefault(); if (!note.trim()) return; addLocalInvestigationNote(selected.id, note); setNote(""); refreshSelection(); }}>
            <textarea value={note} onChange={(event) => setNote(event.target.value)} placeholder="Add an analyst note or decision to the timeline..." rows={2} />
            <button type="submit" disabled={!note.trim()}><Plus size={13} /> Add timeline note</button>
          </form>

          <section className="investigation-timeline"><h4><Clock3 size={15} /> Investigation timeline</h4>
            <ol>{[...selected.events].reverse().map((event) => <li key={event.id}><time>{new Date(event.createdAt).toLocaleString("en-GB")}</time><p>{event.text}</p></li>)}</ol>
          </section>
          <div className="investigation-footer"><span>Created {new Date(selected.createdAt).toLocaleDateString("en-GB")} · Updated {new Date(selected.updatedAt).toLocaleString("en-GB")}</span><button type="button" className="danger-text" onClick={() => { if (window.confirm(`Delete the local investigation “${selected.title}”? Linked articles and indicators will remain untouched.`)) { onDelete(selected.id); setSelectedId(investigations.find((item) => item.id !== selected.id)?.id ?? ""); } }}><Trash2 size={13} /> Delete dossier</button></div>
        </div> : <div className="investigation-welcome"><BriefcaseBusiness size={30} /><strong>No investigations yet</strong><span>Create a dossier to group articles, indicators and analyst notes.</span></div>}
      </div>
      <p className="details-local-note">Dossiers and timelines stay in this browser profile. Include them in the JSON browser backup to move them to another browser.</p>
    </section>
  </div>;
}
