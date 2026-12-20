import { Filter, RefreshCw, Rocket } from "lucide-react";
import type { Filters } from "../hooks/useArticles";

type Props = {
  filters: Filters;
  sources: string[];
  totalArticles: number;
  unreadCount: number;
  activeKeywordCount: number;
  isIngesting: boolean;
  onChange: (updater: (current: Filters) => Filters) => void;
  onRefresh: () => void;
  onIngest: () => void;
};

export function FilterBar({
  filters,
  sources,
  totalArticles,
  unreadCount,
  activeKeywordCount,
  isIngesting,
  onChange,
  onRefresh,
  onIngest
}: Props) {
  const activeFilterCount =
    [filters.status, filters.source, filters.from, filters.to, filters.q].filter(Boolean).length +
    (activeKeywordCount > 0 ? 1 : 0);

  return (
    <section className="filter-shell">
      <div className="filter-heading">
        <div className="filter-heading-copy">
          <span className="toolbar-title">
            <Filter size={16} />
            Smart filters
          </span>
          <span className="toolbar-meta">
            {totalArticles} articles · {unreadCount} unread on this page · {activeFilterCount} active filters
          </span>
        </div>
      </div>

      <div className="filter-primary-controls">
        <div className="control-group control-group-wide">
          <label>Search</label>
          <input
            value={filters.q}
            onChange={(event) =>
              onChange((current) => ({ ...current, q: event.target.value, page: 1 }))
            }
            placeholder="CVE, ransomware, vendor..."
          />
        </div>

        <div className="control-group">
          <label>Status</label>
          <select
            value={filters.status}
            onChange={(event) =>
              onChange((current) => ({ ...current, status: event.target.value, page: 1 }))
            }
          >
            <option value="">All</option>
            <option value="NEW">Unread</option>
            <option value="IN_PROGRESS">In progress</option>
            <option value="READ">Read</option>
            <option value="ARCHIVED">Archived</option>
          </select>
        </div>
      </div>

      <details className="filter-advanced">
        <summary>Advanced filters{filters.source || filters.from || filters.to ? " · active" : ""}</summary>
        <div className="filter-advanced-content">
        <div className="control-group">
          <label>From</label>
          <input
            type="datetime-local"
            value={filters.from}
            onChange={(event) =>
              onChange((current) => ({ ...current, from: event.target.value, page: 1 }))
            }
          />
        </div>

        <div className="control-group">
          <label>To</label>
          <input
            type="datetime-local"
            value={filters.to}
            onChange={(event) =>
              onChange((current) => ({ ...current, to: event.target.value, page: 1 }))
            }
          />
        </div>
        <div className="advanced-source-list">
          <span>Choose a source</span>
          <div className="chip-row chip-row-scroll">
            <button className={`filter-chip ${filters.source === "" ? "active" : ""}`} onClick={() => onChange((current) => ({ ...current, source: "", page: 1 }))}>All</button>
            {sources.map((source) => (
              <button key={source} className={`filter-chip ${filters.source === source ? "active" : ""}`} onClick={() => onChange((current) => ({ ...current, source: current.source === source ? "" : source, page: 1 }))}>{source}</button>
            ))}
          </div>
        </div>
        </div>
      </details>

      <div className="toolbar-actions">
        <button onClick={onRefresh}>
          <RefreshCw size={14} />
          Refresh
        </button>
        <button className="primary" onClick={onIngest} disabled={isIngesting}>
          <Rocket size={14} />
          {isIngesting ? "Collecting feeds…" : "Fetch feeds"}
        </button>
      </div>

      {activeKeywordCount > 0 ? (
        <div className="filter-scope-note">
          {activeKeywordCount} active keyword(s). This filter applies to all results.
        </div>
      ) : null}
    </section>
  );
}
