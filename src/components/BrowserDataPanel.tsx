import { useRef } from "react";
import { useState } from "react";
import { BriefcaseBusiness, ChevronDown, ChevronUp, Database, Download, FileJson, HardDrive, Upload } from "lucide-react";
import { createBrowserBackup, importBrowserBackup } from "../lib/localStore";
import { createStixBundle } from "../lib/intelTools";
import type { IntelRecord } from "../types/intel";

function downloadJson(filename: string, data: unknown) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

type Props = { records: IntelRecord[]; investigationCount: number; articleLimit: number; onChangeArticleLimit: (limit: number) => Promise<void>; onOpenLibrary: () => void; onOpenInvestigations: () => void };

export function BrowserDataPanel({ records, investigationCount, articleLimit, onChangeArticleLimit, onOpenLibrary, onOpenInvestigations }: Props) {
  const fileInput = useRef<HTMLInputElement>(null);
  const [savingBackup, setSavingBackup] = useState(false);
  const [updatingLimit, setUpdatingLimit] = useState(false);
  const [isPanelOpen, setIsPanelOpen] = useState(() => {
    try { return localStorage.getItem("vt-browser-data-panel-open") === "true"; } catch { return false; }
  });

  async function importFile(file?: File) {
    if (!file) return;
    try {
      const parsed: unknown = JSON.parse(await file.text());
      if (!window.confirm("Merge this backup with the data currently saved in this browser? Existing matching records will be updated.")) return;
      const result = await importBrowserBackup(parsed);
      window.alert(`Backup merged. ${result.intelligence} intelligence records, ${result.investigations} investigations and ${result.articles} articles are now stored in this browser.`);
      window.location.reload();
    } catch (error) {
      window.alert(error instanceof Error ? error.message : "Could not read this backup file.");
    } finally {
      if (fileInput.current) fileInput.current.value = "";
    }
  }

  async function exportBackup() {
    setSavingBackup(true);
    try { downloadJson("vuln-radar-browser-backup.json", await createBrowserBackup()); }
    catch (error) { window.alert(error instanceof Error ? error.message : "Could not export this browser backup."); }
    finally { setSavingBackup(false); }
  }

  async function changeLimit(value: string) {
    const next = Number(value);
    if (next < articleLimit && !window.confirm(`Reduce the cache to ${next.toLocaleString()} articles? Older articles beyond this limit will be removed from this browser.`)) return;
    setUpdatingLimit(true);
    try { await onChangeArticleLimit(next); }
    catch (error) { window.alert(error instanceof Error ? error.message : "Could not update the article cache limit."); }
    finally { setUpdatingLimit(false); }
  }

  return <section className="browser-data-panel sidebar-panel">
    <div className="sidebar-panel-heading">
      <button type="button" className="sidebar-panel-toggle" onClick={() => setIsPanelOpen((current) => {
        const next = !current;
        try { localStorage.setItem("vt-browser-data-panel-open", String(next)); } catch { /* Keep the panel usable without storage. */ }
        return next;
      })} aria-expanded={isPanelOpen}>
        <Database size={14} />
        <span className="sidebar-overview-copy"><strong>Browser data</strong><span>Local only</span></span>
        <span className="sidebar-badge">{records.length + investigationCount}</span>
        {isPanelOpen ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
      </button>
    </div>
    {isPanelOpen ? <>
    <button type="button" onClick={onOpenLibrary}><FileJson size={14} /> Intelligence records <span>{records.length}</span></button>
    <button type="button" onClick={onOpenInvestigations}><BriefcaseBusiness size={14} /> Investigations <span>{investigationCount}</span></button>
    <label className="browser-data-limit"><span><HardDrive size={13} /> Article cache</span><select value={articleLimit} disabled={updatingLimit} onChange={(event) => void changeLimit(event.target.value)}><option value={2000}>2,000 articles</option><option value={5000}>5,000 articles</option><option value={10000}>10,000 articles</option><option value={20000}>20,000 articles</option></select></label>
    <div className="browser-data-actions">
      <button type="button" disabled={savingBackup} onClick={() => void exportBackup()} title="Export articles, sources, filters, and intelligence"><Download size={13} /> {savingBackup ? "Preparing…" : "Backup"}</button>
      <button type="button" onClick={() => fileInput.current?.click()} title="Merge a browser backup"><Upload size={13} /> Import</button>
      <button type="button" disabled={!records.length} onClick={() => downloadJson("vuln-radar-stix-bundle.json", createStixBundle(records))} title="Export intelligence records as a STIX 2.1 bundle"><Download size={13} /> STIX 2.1</button>
    </div>
    <input ref={fileInput} type="file" accept="application/json,.json" hidden onChange={(event) => void importFile(event.target.files?.[0])} />
    <small>Import merges the backup with this browser's data.</small>
    </> : null}
  </section>;
}
