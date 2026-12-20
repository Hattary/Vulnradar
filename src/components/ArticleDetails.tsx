import { useMemo, useState } from "react";
import { ExternalLink, ListPlus, Plus, Trash2, X } from "lucide-react";
import type { Article } from "../types/article";
import type { IntelAssessment, IntelRecord, IntelRecordInput, IntelType } from "../types/intel";
import { extractIntelCandidates } from "../lib/intelTools";

const intelTypes: IntelType[] = ["CVE", "IPv4", "Domain", "URL", "MD5", "SHA-1", "SHA-256"];

function isValidValue(type: IntelType, value: string) {
  if (type === "CVE") return /^CVE-\d{4}-\d{4,}$/i.test(value);
  if (type === "IPv4") return /^(?:\d{1,3}\.){3}\d{1,3}$/.test(value) && value.split(".").every((part) => Number(part) <= 255);
  if (type === "Domain") return /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(value);
  if (type === "URL") { try { return ["http:", "https:"].includes(new URL(value).protocol); } catch { return false; } }
  const expectedLength = type === "MD5" ? 32 : type === "SHA-1" ? 40 : 64;
  return new RegExp(`^[a-f0-9]{${expectedLength}}$`, "i").test(value);
}

type Props = {
  article: Article;
  records: IntelRecord[];
  onAddRecord: (input: IntelRecordInput) => Promise<void> | void;
  onRemoveRecord: (id: string) => Promise<void> | void;
  onClose: () => void;
};

export function ArticleDetails({ article, records, onAddRecord, onRemoveRecord, onClose }: Props) {
  const candidates = useMemo(() => extractIntelCandidates(article), [article]);
  const [type, setType] = useState<IntelType>("CVE");
  const [value, setValue] = useState("");
  const [confidence, setConfidence] = useState(50);
  const [assessment, setAssessment] = useState<IntelAssessment>("UNREVIEWED");
  const [note, setNote] = useState("");
  const [message, setMessage] = useState("");
  const [savingCandidate, setSavingCandidate] = useState<string | null>(null);
  const [savingAllCandidates, setSavingAllCandidates] = useState(false);
  const exists = (candidateType: IntelType, candidateValue: string) => records.some(
    (record) => record.type === candidateType && record.value.toLowerCase() === candidateValue.toLowerCase()
  );

  async function addRecord(input: IntelRecordInput) {
    if (!isValidValue(input.type, input.value.trim())) {
      setMessage(`Enter a valid ${input.type} value.`);
      return false;
    }
    if (exists(input.type, input.value.trim())) {
      setMessage(`${input.value.trim()} is already linked to this article.`);
      return false;
    }
    await onAddRecord({ ...input, assessment, value: input.type === "CVE" ? input.value.trim().toUpperCase() : input.value.trim() });
    setMessage("");
    return true;
  }

  async function addCandidate(candidate: (typeof candidates)[number]) {
    const key = `${candidate.type}:${candidate.canonicalValue}`;
    setSavingCandidate(key);
    try {
      await addRecord({ ...candidate, confidence, note: note.trim() });
    } catch (error) {
      setMessage(error instanceof Error ? error.message : `Could not save ${candidate.value}.`);
    } finally { setSavingCandidate(null); }
  }

  async function addAllCandidates() {
    const pending = candidates.filter((candidate) => !exists(candidate.type, candidate.value));
    if (!pending.length) { setMessage("All detected candidates are already linked to this article."); return; }
    setSavingAllCandidates(true);
    setMessage("");
    let added = 0;
    const failures: string[] = [];
    for (const candidate of pending) {
      try {
        if (await addRecord({ ...candidate, confidence, note: note.trim() })) added++;
      } catch (error) {
        failures.push(error instanceof Error ? error.message : candidate.value);
      }
    }
    setMessage(failures.length
      ? `${added} saved; ${failures.length} could not be saved: ${failures.slice(0, 3).join(" · ")}`
      : `${added} detected indicator${added === 1 ? "" : "s"} added to the local CTI library.`);
    setSavingAllCandidates(false);
  }

  async function submitRecord(event: React.FormEvent) {
    event.preventDefault();
    try {
      const saved = await addRecord({ type, value, confidence, note: note.trim() });
      if (saved) {
      setValue("");
      setNote("");
      }
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not save this indicator."); }
  }

  return <div className="details-overlay" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <section className="details-dialog" role="dialog" aria-modal="true" aria-labelledby="details-title">
      <header><div><span className="source-pill">{article.source}</span><h2 id="details-title">{article.title}</h2></div><button className="icon-button" onClick={onClose} aria-label="Close"><X size={18} /></button></header>
      <p>{article.summary || "No summary available."}</p>
      <a href={article.url} target="_blank" rel="noreferrer"><ExternalLink size={14} /> Open original source</a>
      <section className="article-priority-detail">
        <strong>{article.cvssScore !== null ? `CVSS ${article.cvssScore.toFixed(1)}/10` : `Priority score ${article.relevanceScore ?? 0}/100`}</strong>
        <span>CVSS is shown when provided by the source. Otherwise, the priority score is based on text signals and is indicative.</span>
        <ul>{article.priorityReasons.length ? article.priorityReasons.map((reason) => <li key={reason}>{reason}</li>) : <li>No detailed priority signals are available for this article.</li>}</ul>
        <small>Published: {article.publishedAt ? new Date(article.publishedAt).toLocaleString("en-GB") : "Unknown date"} · Collected: {new Date(article.fetchedAt).toLocaleString("en-GB")}</small>
      </section>

      <section className="intel-article-section">
        <div className="intel-section-heading"><div><h3>Local intelligence</h3><p>{records.length} record{records.length === 1 ? "" : "s"} linked to this article</p></div></div>
        {candidates.length > 0 ? <div className="intel-candidates">
          <div className="intel-candidate-heading"><div><strong>Detected candidates · review before saving</strong><span>{candidates.filter((candidate) => !exists(candidate.type, candidate.value)).length} not yet linked</span></div><button type="button" className="primary" disabled={savingAllCandidates || candidates.every((candidate) => exists(candidate.type, candidate.value))} onClick={() => void addAllCandidates()}><ListPlus size={14} /> {savingAllCandidates ? "Saving candidates…" : `Add all ${candidates.filter((candidate) => !exists(candidate.type, candidate.value)).length}`}</button></div>
          <p className="intel-candidate-hint">Use the confidence and assessment below for this batch. Candidates are saved only when you click Add.</p>
          <div className="intel-candidate-list">
            {candidates.map((candidate) => <div className="intel-candidate" key={`${candidate.type}:${candidate.value}`}>
              <span className="intel-kind">{candidate.type}</span><code>{candidate.value}</code>
              <button type="button" disabled={exists(candidate.type, candidate.value) || savingAllCandidates || savingCandidate === `${candidate.type}:${candidate.canonicalValue}`} onClick={() => void addCandidate(candidate)} aria-label={`Save ${candidate.type} ${candidate.value}`}>
                {exists(candidate.type, candidate.value) ? "Saved" : savingCandidate === `${candidate.type}:${candidate.canonicalValue}` ? "Saving…" : <><Plus size={13} /> Add</>}
              </button>
            </div>)}
          </div>
        </div> : <p className="intel-empty-note">No CVE or common IOC patterns were detected in the title or summary. You can add one manually below.</p>}

        <form className="intel-entry-form" onSubmit={(event) => void submitRecord(event)}>
          <div className="intel-form-fields">
            <label>Type<select value={type} onChange={(event) => setType(event.target.value as IntelType)}>{intelTypes.map((item) => <option key={item}>{item}</option>)}</select></label>
            <label>Value<input value={value} onChange={(event) => setValue(event.target.value)} placeholder={type === "CVE" ? "CVE-2026-12345" : "Indicator value"} required /></label>
            <label>Confidence<input type="number" min="0" max="100" value={confidence} onChange={(event) => setConfidence(Number(event.target.value))} /></label>
            <label>Assessment<select value={assessment} onChange={(event) => setAssessment(event.target.value as IntelAssessment)}><option value="UNREVIEWED">Unreviewed</option><option value="SUSPICIOUS">Suspicious</option><option value="MALICIOUS">Malicious</option><option value="BENIGN">Benign</option></select></label>
          </div>
          <label>Analyst note (optional)<textarea value={note} onChange={(event) => setNote(event.target.value)} rows={2} placeholder="Why is this indicator relevant?" /></label>
          {message ? <div className="feed-error" role="alert">{message}</div> : null}
          <button type="submit" className="primary"><Plus size={14} /> Save to local CTI library</button>
        </form>

        {records.length > 0 ? <div className="intel-record-list">{records.map((record) => <article className="intel-record-card" key={record.id}>
          <div><span className="intel-kind">{record.type}</span><code>{record.value}</code><span className={`intel-assessment assessment-${record.assessment.toLowerCase()}`}>{record.assessment.replace("_", " ")}</span><span className="intel-confidence">Confidence {record.confidence}%</span></div>
          {record.note ? <p>{record.note}</p> : null}
          <button type="button" className="intel-remove" onClick={() => onRemoveRecord(record.id)} aria-label={`Remove ${record.value}`} title="Remove local record"><Trash2 size={14} /></button>
        </article>)}</div> : null}
      </section>
      <p className="details-local-note">These records are stored only in this browser. Export a browser backup to keep a copy.</p>
    </section>
  </div>;
}
