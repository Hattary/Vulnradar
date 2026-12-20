import { AlertTriangle, ExternalLink, Shield, Trash2 } from "lucide-react";
import type { Article, ArticleStatus } from "../types/article";
import { StatusBadge } from "./StatusBadge";

type Props = {
  articles: Article[];
  selectedIds: string[];
  onSelect: (id: string, checked: boolean) => void;
  onSelectAll: (checked: boolean) => void;
  onChangeStatus: (id: string, status: ArticleStatus) => void;
  onOpenArticle: (article: Article) => void;
  onViewDetails: (article: Article) => void;
  onDelete: (id: string) => void;
};

function getSeverity(article: Article) {
  const score = article.relevanceScore ?? 0;
  const cvss = article.cvssScore ?? 0;
  if (score >= 85 || cvss >= 9) {
    return { label: "CRITICAL", className: "severity-critical", icon: <AlertTriangle size={14} /> };
  }
  if (score >= 55 || cvss >= 7) {
    return { label: "HIGH", className: "severity-high", icon: <AlertTriangle size={14} /> };
  }
  if (score >= 30 || cvss >= 4) {
    return { label: "MEDIUM", className: "severity-medium", icon: <Shield size={14} /> };
  }
  return { label: "INFO", className: "severity-info", icon: <Shield size={14} /> };
}

function formatRelativeDate(value: string | null) {
  if (!value) {
    return "-";
  }

  const diffMs = Date.now() - new Date(value).getTime();
  const diffMinutes = Math.max(1, Math.round(diffMs / 60000));

  if (diffMinutes < 60) {
    return `${diffMinutes}m ago`;
  }

  const diffHours = Math.round(diffMinutes / 60);
  if (diffHours < 24) {
    return `${diffHours}h ago`;
  }

  const diffDays = Math.round(diffHours / 24);
  return `${diffDays}d ago`;
}

export function ArticleTable({
  articles,
  selectedIds,
  onSelect,
  onSelectAll,
  onChangeStatus,
  onOpenArticle,
  onViewDetails,
  onDelete
}: Props) {
  const allChecked = articles.length > 0 && articles.every((article) => selectedIds.includes(article.id));

  if (articles.length === 0) {
    return (
      <section className="article-shell article-empty">
        <strong>No articles match these filters</strong>
        <p>Try another keyword or source, or widen the date range.</p>
      </section>
    );
  }

  return (
    <section className="article-shell">
      <table className="article-table">
        <thead>
          <tr>
            <th>
              <input type="checkbox" checked={allChecked} onChange={(e) => onSelectAll(e.target.checked)} />
            </th>
            <th></th>
            <th>Severity</th>
            <th>Source</th>
            <th>Title</th>
            <th>Date</th>
            <th>Actions</th>
          </tr>
        </thead>
        <tbody>
          {articles.map((article) => {
            const severity = getSeverity(article);
            const visibleTags = article.tags.slice(0, 2);
            const hiddenTagCount = article.tags.length - visibleTags.length;

            return (
              <tr key={article.id} className="article-row">
                <td>
                  <input
                    type="checkbox"
                    checked={selectedIds.includes(article.id)}
                    onChange={(e) => onSelect(article.id, e.target.checked)}
                  />
                </td>
                <td>
                  <span
                    className={`row-dot ${
                      article.status === "NEW"
                        ? "active"
                        : article.status === "IN_PROGRESS"
                          ? "in-progress"
                          : ""
                    }`}
                  />
                </td>
                <td>
                  <span className={`severity-pill ${severity.className}`}>
                    {severity.icon}
                    {severity.label}
                    {article.cvssScore !== null && article.cvssScore !== undefined ? <span className="severity-score">{article.cvssScore.toFixed(1)}</span> : null}
                  </span>
                </td>
                <td>
                  <span className="source-pill">{article.source}</span>
                </td>
                <td className="article-title-cell">
                  <div
                    className="article-content-open"
                    role="button"
                    tabIndex={0}
                    aria-label={`Open details for ${article.title}`}
                    onClick={() => onViewDetails(article)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        onViewDetails(article);
                      }
                    }}
                  >
                  <div className="article-title-row">
                    <div className="article-title">{article.title}</div>
                    {article.topic ? <div className="topic-pill">{article.topic}</div> : null}
                  </div>
                  <div className="article-meta-line">{article.summary || "No summary available"}</div>
                  <div className="tag-list">
                    {visibleTags.map((tag) => <span key={tag}>{tag}</span>)}
                    {hiddenTagCount > 0 ? <span>+{hiddenTagCount}</span> : null}
                  </div>
                  </div>
                </td>
                <td>
                  <div className="article-date-main">
                    {article.publishedAt ? new Date(article.publishedAt).toLocaleString("en-GB") : "-"}
                  </div>
                  <div className="article-date-sub">{formatRelativeDate(article.publishedAt)}</div>
                </td>
                <td>
                  <div className="row-actions">
                    <a
                      className="icon-link"
                      href={article.url}
                      target="_blank"
                      rel="noreferrer"
                      title="Open article"
                      onClick={() => onOpenArticle(article)}
                      onAuxClick={() => onOpenArticle(article)}
                    >
                      <ExternalLink size={16} />
                    </a>
                    <StatusBadge status={article.status} />
                    <details className="article-action-menu">
                      <summary>Actions</summary>
                      <div className="article-action-options">
                        <button onClick={() => onChangeStatus(article.id, "IN_PROGRESS")}>In progress</button>
                        <button onClick={() => onChangeStatus(article.id, "READ")}>Mark read</button>
                        <button onClick={() => onChangeStatus(article.id, "ARCHIVED")}>Archive</button>
                        <button className="danger-text" onClick={() => { if (window.confirm("Hide this article on this device?")) onDelete(article.id); }}><Trash2 size={14} /> Hide</button>
                      </div>
                    </details>
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}
