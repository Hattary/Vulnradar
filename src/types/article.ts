export type ArticleStatus = "NEW" | "IN_PROGRESS" | "READ" | "ARCHIVED";

export type Article = {
  id: string;
  title: string;
  source: string;
  url: string;
  summary: string | null;
  publishedAt: string | null;
  fetchedAt: string;
  tags: string[];
  topic: string | null;
  status: ArticleStatus;
  relevanceScore: number | null;
  cvssScore: number | null;
  priorityReasons: string[];
};

export type Feed = {
  id: string;
  name: string;
  url: string;
  category?: string | null;
  isActive: boolean;
  refreshIntervalMinutes: number;
  lastFetchedAt?: string | null;
  articleCount?: number;
  lastRunStatus?: string | null;
  lastRunError?: string | null;
  lastRunAt?: string | null;
};

export type ArticleResponse = {
  items: Article[];
  meta: {
    total: number;
    page: number;
    pageSize: number;
    pageCount: number;
    sources: string[];
  };
};
