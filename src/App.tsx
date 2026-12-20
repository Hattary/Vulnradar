import { useCallback, useEffect, useMemo, useState } from "react";
import { Activity, ChevronDown, ChevronUp, Clock3, Pencil, Plus, Rss, Shield, SlidersHorizontal, Trash2 } from "lucide-react";
import { ArticleTable } from "./components/ArticleTable";
import { ArticleDetails } from "./components/ArticleDetails";
import { BulkToolbar } from "./components/BulkToolbar";
import { FilterBar } from "./components/FilterBar";
import { KeywordFilter } from "./components/KeywordFilter";
import { BrowserDataPanel } from "./components/BrowserDataPanel";
import { IntelLibrary } from "./components/IntelLibrary";
import { InvestigationWorkspace } from "./components/InvestigationWorkspace";
import { useArticles } from "./hooks/useArticles";
import { createLocalIntelRecord, deleteLocalIntelRecord, deleteLocalInvestigation, getLocalArticleLimit, getLocalIntelRecords, getLocalInvestigations, updateLocalIntelAssessment } from "./lib/localStore";
import type { Keyword } from "./hooks/useKeywordFilter";
import type { Article, ArticleStatus } from "./types/article";
import type { IntelRecord, IntelRecordInput } from "./types/intel";
import type { Investigation } from "./types/investigation";

const initialFeedForm = {
  name: "",
  url: "",
  refreshIntervalMinutes: "60",
  isActive: true
};

function formatFeedAge(lastFetchedAt?: string | null) {
  if (!lastFetchedAt) {
    return "Never";
  }

  const minutes = Math.max(1, Math.round((Date.now() - new Date(lastFetchedAt).getTime()) / 60000));
  if (minutes < 60) {
    return `${minutes}m ago`;
  }

  const hours = Math.round(minutes / 60);
  if (hours < 24) {
    return `${hours}h ago`;
  }

  const days = Math.round(hours / 24);
  return `${days}d ago`;
}

function App() {
  const [activeKeywords, setActiveKeywords] = useState<Keyword[]>([]);
  const { filters, setFilters, data, allArticles, feeds, feedsError, loading, refreshing, error, markArticleRead, setStatus, deleteArticle, bulkAction, createFeed, editFeed, deleteFeed, changeArticleLimit, reload } = useArticles(activeKeywords);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [ingesting, setIngesting] = useState(false);
  const [showSourcesPanel, setShowSourcesPanel] = useState(true);
  const [showAddSourceForm, setShowAddSourceForm] = useState(false);
  const [editingFeedId, setEditingFeedId] = useState<string | null>(null);
  const [feedForm, setFeedForm] = useState(initialFeedForm);
  const [feedFormBusy, setFeedFormBusy] = useState(false);
  const [feedFormMessage, setFeedFormMessage] = useState<string | null>(null);
  const [sourceManagerMessage, setSourceManagerMessage] = useState<string | null>(null);
  const [detailsArticle, setDetailsArticle] = useState<Article | null>(null);
  const [intelRecords, setIntelRecords] = useState<IntelRecord[]>([]);
  const [showIntelLibrary, setShowIntelLibrary] = useState(false);
  const [investigations, setInvestigations] = useState<Investigation[]>(() => getLocalInvestigations());
  const [showInvestigations, setShowInvestigations] = useState(false);
  const [pageDraft, setPageDraft] = useState("1");

  const handleKeywordsChange = useCallback((keywords: Keyword[]) => {
    setActiveKeywords(keywords);
    setFilters((current) => current.page === 1 ? current : { ...current, page: 1 });
  }, [setFilters]);

  const items = data?.items ?? [];
  const sources = useMemo(() => {
    const merged = new Set<string>();

    for (const source of data?.meta.sources ?? []) {
      if (source.trim()) {
        merged.add(source);
      }
    }

    for (const feed of feeds) {
      if (feed.name.trim()) {
        merged.add(feed.name);
      }
    }

    return Array.from(merged).sort((left, right) => left.localeCompare(right, "en", { sensitivity: "base" }));
  }, [data?.meta.sources, feeds]);
  const unreadCount = useMemo(
    () => items.filter((article) => article.status === "NEW").length,
    [items]
  );
  const activeFilterCount =
    [filters.status, filters.source, filters.from, filters.to, filters.q].filter(Boolean).length +
    (activeKeywords.length > 0 ? 1 : 0);

  const currentLabel = filters.source || "All sources";
  const total = data?.meta.total ?? 0;
  const page = filters.page;
  const pageSize = filters.pageSize;
  const pageCount = data?.meta.pageCount ?? 1;
  const startItem = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const endItem = total === 0 ? 0 : Math.min(page * pageSize, total);
  const activeFeedCount = feeds.filter((feed) => feed.isActive).length;

  useEffect(() => setPageDraft(String(page)), [page]);

  useEffect(() => {
    let active = true;
    getLocalIntelRecords().then((records) => { if (active) setIntelRecords(records); }).catch((loadError) => console.error("Could not load local CTI records:", loadError));
    return () => { active = false; };
  }, []);

  function jumpToPage() {
    const requested = Number.parseInt(pageDraft, 10);
    const target = Number.isFinite(requested) ? Math.max(1, Math.min(pageCount, requested)) : page;
    setFilters((current) => ({ ...current, page: target }));
    setPageDraft(String(target));
  }

  useEffect(() => {
    setSelectedIds([]);
  }, [items]);

  async function handleBulk(action: "mark_read" | "mark_in_progress" | "archive" | "delete") {
    bulkAction(selectedIds, action);
    setSelectedIds([]);
  }

  async function handleStatusChange(id: string, status: ArticleStatus) {
    setStatus(id, status);
  }

  async function handleDelete(id: string) {
    deleteArticle(id);
  }

  function handleOpenArticle(article: Article) { markArticleRead(article.id); }

  async function handleIngestion() {
    if (busy) return;
    setBusy(true);
    setIngesting(true);
    try {
      await reload();
    } finally { setBusy(false); setIngesting(false); }
  }

  async function handleCreateFeed(event: React.FormEvent) {
    event.preventDefault();
    setFeedFormBusy(true);
    setFeedFormMessage(null);
    setSourceManagerMessage(null);

    try {
      const payload = {
        name: feedForm.name.trim(),
        url: feedForm.url.trim(),
        refreshIntervalMinutes: Number(feedForm.refreshIntervalMinutes),
        isActive: feedForm.isActive
      };
      if (!payload.name) throw new Error("Enter a name for this source.");
      let parsedFeedUrl: URL;
      try { parsedFeedUrl = new URL(payload.url); }
      catch { throw new Error("Enter a complete feed URL, for example https://example.com/feed.xml."); }
      if (parsedFeedUrl.protocol !== "https:" || parsedFeedUrl.username || parsedFeedUrl.password || (parsedFeedUrl.port && parsedFeedUrl.port !== "443")) {
        throw new Error("Feed sources must use a public HTTPS URL on the standard port.");
      }
      payload.url = parsedFeedUrl.toString();
      if (editingFeedId) {
        const previousName = feeds.find((feed) => feed.id === editingFeedId)?.name;
        const updatedFeed = editFeed(editingFeedId, payload);
        if (previousName && filters.source === previousName) {
          setFilters((current) => ({ ...current, source: updatedFeed.name, page: 1 }));
        }
      } else {
        const createdFeed = createFeed(payload);
        setFilters((current) => ({ ...current, source: createdFeed.name, page: 1 }));
      }
      setFeedForm(initialFeedForm);
      setEditingFeedId(null);
      setShowAddSourceForm(false);
      setShowSourcesPanel(true);
      setSourceManagerMessage("Source saved. Collection is running in the background.");
      void reload();
    } catch (creationError) {
      setFeedFormMessage(creationError instanceof Error ? creationError.message : "Could not save the feed.");
    } finally {
      setFeedFormBusy(false);
    }
  }

  function handleEditFeed(feed: (typeof feeds)[number]) {
    setEditingFeedId(feed.id);
    setFeedForm({
      name: feed.name,
      url: feed.url,
      refreshIntervalMinutes: String(feed.refreshIntervalMinutes),
      isActive: feed.isActive
    });
    setFeedFormMessage(null);
    setShowSourcesPanel(true);
    setShowAddSourceForm(true);
  }

  function handleDeleteFeed(feed: (typeof feeds)[number]) {
    const confirmed = window.confirm(
      `Remove the source “${feed.name}” from this browser? It will stop being collected. Already collected articles, their read/archive states, and linked CTI records will be kept.`
    );
    if (!confirmed) return;
    try {
      deleteFeed(feed.id);
      setSourceManagerMessage(`“${feed.name}” was removed. Previously collected articles were kept.`);
      if (editingFeedId === feed.id) {
        setShowAddSourceForm(false);
        setEditingFeedId(null);
        setFeedForm(initialFeedForm);
        setFeedFormMessage(null);
      }
    } catch (deleteError) {
      setSourceManagerMessage(deleteError instanceof Error ? deleteError.message : "Could not remove this source.");
    }
  }

  async function handleAddIntelRecord(input: IntelRecordInput) {
    if (!detailsArticle) return;
    await createLocalIntelRecord({
      ...input,
      assessment: input.assessment ?? "UNREVIEWED",
      articleId: detailsArticle.id,
      articleTitle: detailsArticle.title,
      articleUrl: detailsArticle.url,
      source: detailsArticle.source,
    });
    setIntelRecords(await getLocalIntelRecords());
  }

  async function handleRemoveIntelRecord(id: string) {
    await deleteLocalIntelRecord(id);
    setIntelRecords(await getLocalIntelRecords());
  }

  async function handleAssessIntelRecord(id: string, assessment: IntelRecord["assessment"]) {
    await updateLocalIntelAssessment(id, assessment);
    setIntelRecords(await getLocalIntelRecords());
  }

  function handleInvestigationChange() {
    setInvestigations(getLocalInvestigations());
  }

  return (
    <div className="vt-shell">
      <aside className="vt-sidebar">
        <div className="sidebar-header">
          <div className="sidebar-brand">
            <div className="sidebar-brand-mark">
              <Shield size={18} />
            </div>
            <div className="sidebar-brand-copy">
              <h1>Vuln Radar</h1>
            </div>
          </div>
        </div>

        <div className="sidebar-body">
          <KeywordFilter onKeywordsChange={handleKeywordsChange} />
          <BrowserDataPanel records={intelRecords} investigationCount={investigations.length} articleLimit={getLocalArticleLimit()} onChangeArticleLimit={changeArticleLimit} onOpenLibrary={() => setShowIntelLibrary(true)} onOpenInvestigations={() => setShowInvestigations(true)} />

          <button
            className={`sidebar-overview ${filters.source === "" ? "active" : ""}`}
            onClick={() => setFilters((current) => ({ ...current, source: "", page: 1 }))}
          >
            <div className="sidebar-overview-copy">
              <strong>All sources</strong>
              <span>Overview</span>
            </div>
            <span className="sidebar-badge">{total}</span>
          </button>

          <section className={`sidebar-section-card sidebar-panel ${showAddSourceForm ? "sidebar-section-card-adding" : ""}`}>
            <div className="sidebar-section-toolbar">
              <button
                className="sidebar-section-toggle sidebar-panel-toggle"
                onClick={() => setShowSourcesPanel((current) => !current)}
                aria-expanded={showSourcesPanel}
              >
                <Rss size={14} />
                <span className="sidebar-overview-copy"><strong>Sources</strong><span>Configured feeds</span></span>
                <span className="sidebar-section-toggle-meta">
                  <span className="sidebar-group-meta">{feeds.length}</span>
                  {showSourcesPanel ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                </span>
              </button>

              <button
                className="sidebar-section-add"
                onClick={() => {
                  setShowAddSourceForm((current) => !current);
                  setEditingFeedId(null);
                  setFeedForm(initialFeedForm);
                  setFeedFormMessage(null);
                }}
              >
                <Plus size={14} />
                Add source
              </button>
            </div>

            {showAddSourceForm ? (
              <form className="source-form" onSubmit={handleCreateFeed}>
                <strong>{editingFeedId ? "Edit feed" : "New feed"}</strong>
                <div className="source-form-grid">
                  <div className="control-group">
                    <label>Name</label>
                    <input
                      value={feedForm.name}
                      onChange={(event) =>
                        setFeedForm((current) => ({ ...current, name: event.target.value }))
                      }
                      placeholder="Ex: CISA Alerts"
                    />
                  </div>
                  <div className="control-group">
                    <label>RSS URL</label>
                    <input
                      value={feedForm.url}
                      onChange={(event) =>
                        setFeedForm((current) => ({ ...current, url: event.target.value }))
                      }
                      placeholder="https://..."
                    />
                  </div>
                  <div className="control-group">
                    <label>Refresh interval</label>
                    <select
                      value={feedForm.refreshIntervalMinutes}
                      onChange={(event) =>
                        setFeedForm((current) => ({
                          ...current,
                          refreshIntervalMinutes: event.target.value
                        }))
                      }
                    >
                      <option value={10}>10 min</option>
                      <option value={30}>30 min</option>
                      <option value={60}>60 min</option>
                      <option value={240}>4 h</option>
                      <option value={1440}>24 h</option>
                    </select>
                  </div>
                  <div className="control-group">
                    <label>Status</label>
                    <select
                      value={String(feedForm.isActive)}
                      onChange={(event) => setFeedForm((current) => ({ ...current, isActive: event.target.value === "true" }))}
                    >
                      <option value="true">Active</option>
                      <option value="false">Inactive</option>
                    </select>
                  </div>
                </div>

                {feedFormMessage ? <div className="source-form-message error">{feedFormMessage}</div> : null}

                <div className="source-form-actions">
                  <button type="submit" className="primary" disabled={feedFormBusy}>
                    {feedFormBusy ? "Saving..." : editingFeedId ? "Save changes" : "Add feed"}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowAddSourceForm(false);
                      setEditingFeedId(null);
                      setFeedForm(initialFeedForm);
                      setFeedFormMessage(null);
                    }}
                  >
                    Cancel
                  </button>
                </div>
              </form>
            ) : null}

            {showSourcesPanel ? (
              <div className="sidebar-feed-list">
                {sourceManagerMessage ? <div className="source-manager-message" role="status">{sourceManagerMessage}</div> : null}
                {feedsError ? <div className="feed-error" role="alert">{feedsError}</div> : null}
                {feeds.map((feed) => (
                  <div key={feed.id} className={`feed-card ${filters.source === feed.name ? "active" : ""}`}>
                    <div className="feed-card-head">
                      <button
                        type="button"
                        className="feed-card-select"
                        onClick={() => setFilters((current) => ({ ...current, source: feed.name, page: 1 }))}
                      >
                        <span className="feed-card-name">
                          <span className={`feed-dot ${feed.isActive ? "" : "inactive"}`} />
                          <span className="feed-card-title">{feed.name}</span>
                        </span>
                      </button>
                      <span className="feed-count-badge">{feed.articleCount ?? 0}</span>
                      <button type="button" className="feed-card-edit" aria-label={`Edit ${feed.name}`} title={`Edit ${feed.name}`} onClick={() => handleEditFeed(feed)}>
                        <Pencil size={13} />
                      </button>
                      <button type="button" className="feed-card-delete" aria-label={`Remove ${feed.name}`} title={`Remove ${feed.name}`} onClick={() => handleDeleteFeed(feed)}>
                        <Trash2 size={13} />
                      </button>
                    </div>
                    <div className="feed-card-subline">
                      <Clock3 size={14} />
                      <span>Last synced: {formatFeedAge(feed.lastFetchedAt)}</span>
                    </div>
                    <div className="feed-card-footer">
                      <span className={`feed-state-line ${feed.isActive ? "active" : "inactive"}`}>
                        <span className={`feed-status-dot ${feed.isActive ? "active" : "inactive"}`} />
                        {feed.isActive ? "Active" : "Inactive"}
                      </span>
                      <span className={`feed-health ${feed.lastRunStatus === "FAILED" ? "failed" : feed.lastRunStatus === "SUCCESS" ? "success" : "pending"}`} title={feed.lastRunError || undefined}>
                        {feed.lastRunStatus === "FAILED" ? "Last collection failed" : feed.lastRunStatus === "SUCCESS" ? "Last collection succeeded" : "No collection yet"}
                      </span>
                    </div>
                    {feed.lastRunError ? <div className="feed-error" title={feed.lastRunError}>{feed.lastRunError}</div> : null}
                  </div>
                ))}
              </div>
            ) : (
              <div className="sources-collapsed-note">
                {feeds.length} hidden feeds. Open the menu to show them.
              </div>
            )}
          </section>

        </div>
      </aside>

      <main className="vt-main">
        <header className="content-header content-hero">
          <div className="content-title-stack">
            <div className="content-title-row">
              <Shield size={18} />
              <h2>{currentLabel}</h2>
            </div>
            <p className="content-subtitle">
              Prioritised reading, clear filters, and quick article actions.
            </p>
          </div>

          <div className="content-hero-pills">
            <span className="hero-pill">
              <SlidersHorizontal size={13} />
              {activeFilterCount} active filters
            </span>
            <span className="hero-pill">
              <Rss size={13} />
              {activeFeedCount}/{feeds.length} active feeds
            </span>
            <span className={`hero-pill ${busy ? "busy" : ""}`}>
              <Activity size={13} />
              {busy ? "Collecting feeds" : "Monitoring active"}
            </span>
          </div>
        </header>

        <FilterBar
          filters={filters}
          sources={sources}
          totalArticles={total}
          unreadCount={unreadCount}
          activeKeywordCount={activeKeywords.length}
          isIngesting={ingesting}
          onChange={(updater) => setFilters((current) => updater(current))}
          onRefresh={() => void reload()}
          onIngest={() => void handleIngestion()}
        />

        {selectedIds.length > 0 ? (
          <BulkToolbar
            selectedCount={selectedIds.length}
            onMarkRead={() => void handleBulk("mark_read")}
            onMarkInProgress={() => void handleBulk("mark_in_progress")}
            onArchive={() => void handleBulk("archive")}
            onDelete={() => void handleBulk("delete")}
          />
        ) : null}

        <section className="content-toolbar">
          <div className="content-toolbar-left">
            <button
              className={`toolbar-chip ${filters.status === "NEW" ? "active" : ""}`}
              onClick={() =>
                setFilters((current) => ({
                  ...current,
                  status: current.status === "NEW" ? "" : "NEW",
                  page: 1
                }))
              }
            >
              Unread
            </button>
            <div className="toolbar-select-wrap">
              <label>Per page</label>
              <select
                value={filters.pageSize}
                onChange={(event) =>
                  setFilters((current) => ({
                    ...current,
                    pageSize: Number(event.target.value),
                    page: 1
                  }))
                }
              >
                <option value={20}>20</option>
                <option value={25}>25</option>
                <option value={50}>50</option>
                <option value={100}>100</option>
              </select>
            </div>
            <button
              className="toolbar-chip primary"
              onClick={() =>
                setSelectedIds(selectedIds.length === items.length ? [] : items.map((item) => item.id))
              }
            >
              {selectedIds.length === items.length && items.length > 0
                ? "Clear selection"
                : "Select all"}
            </button>
          </div>
          <div className="content-toolbar-right">
            <label className="sort-control">Sort
              <select value={filters.sort} onChange={(event) => setFilters((current) => ({ ...current, sort: event.target.value, page: 1 }))}>
                <option value="published_desc">Newest</option>
                <option value="published_asc">Oldest</option>
                <option value="score_desc">Highest priority</option>
                <option value="score_asc">Lowest priority</option>
              </select>
            </label>
            <span className="pager-range">
              {startItem}-{endItem} / {total}
            </span>
            <span className="pager-page">
              {page}/{pageCount}
            </span>
            <label className="pager-jump">
              <span>Go to</span>
              <input
                type="number"
                inputMode="numeric"
                aria-label={`Go to page, from 1 to ${pageCount}`}
                min={1}
                max={pageCount}
                value={pageDraft}
                onChange={(event) => setPageDraft(event.target.value)}
                onBlur={jumpToPage}
                onKeyDown={(event) => { if (event.key === "Enter") { jumpToPage(); event.currentTarget.blur(); } }}
              />
              <button type="button" onClick={jumpToPage} disabled={pageCount <= 1}>Go</button>
            </label>
            <button
              disabled={page <= 1}
              onClick={() => setFilters((current) => ({ ...current, page: current.page - 1 }))}
            >
              Previous
            </button>
            <button
              disabled={page >= pageCount}
              onClick={() => setFilters((current) => ({ ...current, page: current.page + 1 }))}
            >
              Next
            </button>
          </div>
        </section>

        {loading && !data ? <div className="panel-message">Loading articles...</div> : null}
        {refreshing ? <div className="panel-message">Refreshing feeds...</div> : null}
        {error ? <div className="panel-message error">{error}</div> : null}

        {data ? (
          <ArticleTable
            articles={items}
            selectedIds={selectedIds}
            onSelect={(id, checked) =>
              setSelectedIds((current) =>
                checked ? [...new Set([...current, id])] : current.filter((entry) => entry !== id)
              )
            }
            onSelectAll={(checked) =>
              setSelectedIds(checked ? items.map((item) => item.id) : [])
            }
            onChangeStatus={(id, status) => void handleStatusChange(id, status)}
            onOpenArticle={(article) => void handleOpenArticle(article)}
            onViewDetails={setDetailsArticle}
            onDelete={(id) => void handleDelete(id)}
          />
        ) : null}
        {detailsArticle ? <ArticleDetails
          key={detailsArticle.id}
          article={detailsArticle}
          records={intelRecords.filter((record) => record.articleId === detailsArticle.id)}
          onAddRecord={handleAddIntelRecord}
          onRemoveRecord={handleRemoveIntelRecord}
          onClose={() => setDetailsArticle(null)}
        /> : null}
        {showIntelLibrary ? <IntelLibrary records={intelRecords} onRecordsChange={setIntelRecords} onRemove={handleRemoveIntelRecord} onAssess={handleAssessIntelRecord} onClose={() => setShowIntelLibrary(false)} /> : null}
        {showInvestigations ? <InvestigationWorkspace
          investigations={investigations}
          articles={allArticles}
          records={intelRecords}
          onChange={handleInvestigationChange}
          onDelete={(id) => { deleteLocalInvestigation(id); handleInvestigationChange(); }}
          onClose={() => setShowInvestigations(false)}
        /> : null}
        <footer className="app-footer">
          Created by <a href="https://www.linkedin.com/in/mahdibakir/" target="_blank" rel="noopener noreferrer">Mahdi BAKIR</a>
        </footer>
      </main>
    </div>
  );
}

export default App;
