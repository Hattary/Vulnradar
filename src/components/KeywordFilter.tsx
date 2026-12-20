import { useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronUp, Download, Eye, EyeOff, Filter, Plus, Trash2, Upload, X } from "lucide-react";
import type { Keyword } from "../hooks/useKeywordFilter";
import { useKeywordFilter } from "../hooks/useKeywordFilter";

type Props = {
  onKeywordsChange: (keywords: Keyword[]) => void;
};

export function KeywordFilter({ onKeywordsChange }: Props) {
  const importInput = useRef<HTMLInputElement>(null);
  const {
    keywords,
    activeKeywords,
    newKeyword,
    setNewKeyword,
    addKeyword,
    removeKeyword,
    toggleKeyword,
    clearKeywords,
    toggleAllKeywords,
    importKeywords,
  } = useKeywordFilter();
  const [message, setMessage] = useState("");
  const [isPanelOpen, setIsPanelOpen] = useState(() => {
    try { return localStorage.getItem("vt-keyword-panel-open") !== "false"; } catch { return true; }
  });
  const [showKeywordList, setShowKeywordList] = useState(() => {
    try {
      return localStorage.getItem("vt-keyword-list-visible") === "true";
    } catch {
      return false;
    }
  });

  async function submitKeyword(event: React.FormEvent) {
    event.preventDefault();
    const value = newKeyword.trim();
    if (!value) {
      setMessage("Enter a keyword first.");
      return;
    }
    if (keywords.some((item) => item.text.toLowerCase() === value.toLowerCase())) {
      setMessage("That keyword is already in your list.");
      return;
    }
    await addKeyword(value);
    setNewKeyword("");
    setMessage("");
    setShowKeywordList(true);
  }

  useEffect(() => {
    onKeywordsChange(activeKeywords);
  }, [activeKeywords, onKeywordsChange]);

  useEffect(() => {
    try {
      localStorage.setItem("vt-keyword-panel-open", String(isPanelOpen));
      localStorage.setItem("vt-keyword-list-visible", String(showKeywordList));
    } catch {
      // Keep the control usable if browser storage is disabled.
    }
  }, [isPanelOpen, showKeywordList]);

  const allKeywordsActive = keywords.length > 0 && activeKeywords.length === keywords.length;

  function exportKeywords() {
    const text = keywords.map((item) => item.text).join("\n");
    const url = URL.createObjectURL(new Blob([text ? `${text}\n` : ""], { type: "text/plain;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "vuln-radar-keywords.txt";
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function handleImport(file?: File) {
    if (!file) return;
    try {
      const text = (await file.text()).replace(/^\uFEFF/, "");
      const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
      const added = importKeywords(lines);
      setMessage(`${added} keyword${added === 1 ? "" : "s"} imported${lines.length > added ? ` · ${lines.length - added} duplicate or blank line${lines.length - added === 1 ? "" : "s"} ignored` : ""}.`);
      if (added) setShowKeywordList(true);
    } catch (error) {
      setMessage(error instanceof Error ? `Could not import keywords: ${error.message}` : "Could not import this text file.");
    } finally {
      if (importInput.current) importInput.current.value = "";
    }
  }

  return (
    <section className="keyword-panel sidebar-panel">
      <div className="sidebar-panel-heading">
        <button type="button" className="sidebar-panel-toggle" onClick={() => setIsPanelOpen((current) => !current)} aria-expanded={isPanelOpen}>
          <Filter size={14} />
          <span className="sidebar-overview-copy"><strong>Keyword filters</strong><span>Personal article filters</span></span>
          <span className="sidebar-badge">{activeKeywords.length}</span>
          {isPanelOpen ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
        </button>
      </div>

      {isPanelOpen ? <>
        <div className="keyword-header-actions">
          <button type="button" onClick={() => importInput.current?.click()} title="Import keywords from a text file"><Upload size={14} /> Import</button>
          <button type="button" onClick={exportKeywords} disabled={!keywords.length} title="Export one keyword per line"><Download size={14} /> Export</button>
          {keywords.length > 0 ? (
            <>
              <button type="button" onClick={() => setShowKeywordList((current) => !current)} title={showKeywordList ? "Hide saved keywords" : "Show saved keywords"} aria-expanded={showKeywordList}>
                {showKeywordList ? <ChevronUp size={14} /> : <ChevronDown size={14} />} {showKeywordList ? "Hide list" : "Show list"}
              </button>
              <button type="button" onClick={() => void clearKeywords()} title="Remove all keywords" aria-label="Remove all keywords">
                <Trash2 size={14} />
              </button>
              <button
                type="button"
                onClick={() => void toggleAllKeywords()}
                title={allKeywordsActive ? "Disable all keywords" : "Enable all keywords"}
                aria-label={allKeywordsActive ? "Disable all keywords" : "Enable all keywords"}
              >
                {allKeywordsActive ? <EyeOff size={14} /> : <Eye size={14} />}
              </button>
            </>
          ) : null}
        </div>

      <form className="keyword-form" onSubmit={(event) => void submitKeyword(event)}>
        <input
          value={newKeyword}
          onChange={(event) => {
            setNewKeyword(event.target.value);
            if (message) setMessage("");
          }}
          placeholder="Add a keyword..."
          aria-label="Add a personal keyword filter"
        />
        <button type="submit" disabled={!newKeyword.trim()} aria-label="Add keyword" title="Add keyword">
          <Plus size={14} />
        </button>
      </form>

      <input ref={importInput} type="file" accept="text/plain,.txt" hidden onChange={(event) => void handleImport(event.target.files?.[0])} />

      {message ? <div className="keyword-list-collapsed" role="status">{message}</div> : null}

      {showKeywordList && keywords.length > 0 ? (
        <div className="keyword-list">
          {keywords.map((keyword) => (
            <div key={keyword.id} className={`keyword-chip ${keyword.colorClass} ${keyword.isActive ? "active" : "muted"}`}>
              <button
                type="button"
                className="keyword-chip-label"
                onClick={() => void toggleKeyword(keyword.id)}
                aria-pressed={keyword.isActive}
                title={keyword.isActive ? "Disable this keyword filter" : "Enable this keyword filter"}
              >
                {keyword.text}
              </button>
              <button
                type="button"
                className="keyword-chip-remove"
                onClick={() => void removeKeyword(keyword.id)}
                aria-label={`Remove ${keyword.text}`}
                title={`Remove ${keyword.text}`}
              >
                <X size={12} />
              </button>
            </div>
          ))}
        </div>
      ) : keywords.length > 0 ? (
        <div className="keyword-list-collapsed">
          {keywords.length} saved keyword{keywords.length === 1 ? "" : "s"} · {activeKeywords.length} active
        </div>
      ) : (
        <div className="keyword-list-collapsed">Add keywords to build your personal article filter.</div>
      )}

      {activeKeywords.length > 0 ? (
        <div className="keyword-active-banner">
          Active filter: {activeKeywords.length} keyword{activeKeywords.length === 1 ? "" : "s"}
        </div>
      ) : null}
      </> : null}
    </section>
  );
}
