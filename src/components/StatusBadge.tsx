import type { ArticleStatus } from "../types/article";

const statusClassMap: Record<ArticleStatus, string> = {
  NEW: "status-badge status-new",
  IN_PROGRESS: "status-badge status-in-progress",
  READ: "status-badge status-read",
  ARCHIVED: "status-badge status-archived"
};

const labelMap: Record<ArticleStatus, string> = {
  NEW: "Unread",
  IN_PROGRESS: "In progress",
  READ: "Read",
  ARCHIVED: "Archived"
};

export function StatusBadge({ status }: { status: ArticleStatus }) {
  return <span className={statusClassMap[status]}>{labelMap[status]}</span>;
}
