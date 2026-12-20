import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Article, ArticleResponse, ArticleStatus, Feed } from "../types/article";
import type { Keyword } from "../types/keyword";
import { createLocalFeed, deleteLocalFeed as removeLocalFeed, getLocalArticles, getLocalFeeds, hideLocalArticles, refreshLocalFeeds, saveLocalArticles, setLocalArticleLimit, updateLocalFeed, updateLocalStatuses } from "../lib/localStore";

export type Filters = { page: number; pageSize: number; status: string; source: string; q: string; from: string; to: string; sort: string };
const initialFilters: Filters = { page: 1, pageSize: 20, status: "", source: "", q: "", from: "", to: "", sort: "published_desc" };

export function useArticles(activeKeywords: Keyword[]) {
  const [filters, setFilters] = useState(initialFilters);
  const [allArticles, setAllArticles] = useState<Article[]>([]);
  const [feeds, setFeeds] = useState<Feed[]>(() => getLocalFeeds());
  const [feedsError, setFeedsError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const refreshLock = useRef(false);

  const reload = useCallback(async () => {
    if (refreshLock.current) return;
    refreshLock.current = true;
    setRefreshing(allArticles.length > 0);
    setLoading(allArticles.length === 0);
    setError(null);
    try {
      const result = await refreshLocalFeeds();
      setFeeds(result.feeds);
      setAllArticles(result.articles);
      setFeedsError(result.errors.length ? result.errors.join(" · ") : null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Local feed collection failed.");
    } finally {
      refreshLock.current = false;
      setLoading(false);
      setRefreshing(false);
    }
  }, [allArticles.length]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try { const cached = await getLocalArticles(); if (!cancelled) setAllArticles(cached); }
      catch (reason) { if (!cancelled) setError(reason instanceof Error ? reason.message : "Could not open the local article cache."); }
      if (!cancelled) void reload();
    })();
    return () => { cancelled = true; };
  }, []);

  const filtered = useMemo(() => {
    const query = filters.q.trim().toLocaleLowerCase("en");
    const terms = activeKeywords.map((keyword) => keyword.text.trim().toLocaleLowerCase("en")).filter(Boolean);
    return allArticles.filter((article) => {
      if (filters.status && article.status !== filters.status) return false;
      if (filters.source && article.source !== filters.source) return false;
      const date = article.publishedAt ? new Date(article.publishedAt).getTime() : null;
      if (filters.from && (date === null || date < new Date(filters.from).getTime())) return false;
      if (filters.to && (date === null || date > new Date(filters.to).getTime())) return false;
      const corpus = `${article.title} ${article.summary ?? ""} ${article.source} ${article.topic ?? ""} ${article.tags.join(" ")}`.toLocaleLowerCase("en");
      if (query && !corpus.includes(query)) return false;
      if (terms.length && !terms.some((term) => corpus.includes(term))) return false;
      return true;
    }).sort((a, b) => {
      if (filters.sort === "published_asc") return new Date(a.publishedAt ?? a.fetchedAt).getTime() - new Date(b.publishedAt ?? b.fetchedAt).getTime();
      if (filters.sort === "score_desc") return (b.relevanceScore ?? 0) - (a.relevanceScore ?? 0);
      if (filters.sort === "score_asc") return (a.relevanceScore ?? 0) - (b.relevanceScore ?? 0);
      return new Date(b.publishedAt ?? b.fetchedAt).getTime() - new Date(a.publishedAt ?? a.fetchedAt).getTime();
    });
  }, [allArticles, filters, activeKeywords]);

  const pageCount = Math.max(1, Math.ceil(filtered.length / filters.pageSize));
  const page = Math.min(filters.page, pageCount);
  const data: ArticleResponse = useMemo(() => ({
    items: filtered.slice((page - 1) * filters.pageSize, page * filters.pageSize),
    meta: { total: filtered.length, page, pageSize: filters.pageSize, pageCount, sources: [...new Set([...feeds.map((feed) => feed.name), ...allArticles.map((article) => article.source)])] }
  }), [filtered, page, filters.pageSize, pageCount, feeds]);
  useEffect(() => { if (filters.page > pageCount) setFilters((current) => ({ ...current, page: pageCount })); }, [filters.page, pageCount]);

  const setStatus = useCallback((id: string, status: ArticleStatus) => {
    updateLocalStatuses([id], status);
    setAllArticles((current) => current.map((article) => article.id === id ? { ...article, status } : article));
  }, []);
  const markArticleRead = useCallback((id: string) => setStatus(id, "READ"), [setStatus]);
  const deleteArticle = useCallback((id: string) => {
    hideLocalArticles([id]);
    setAllArticles((current) => { const next = current.filter((article) => article.id !== id); void saveLocalArticles(next).catch((reason) => setError(reason instanceof Error ? reason.message : "Could not save the local article cache.")); return next; });
  }, []);
  const bulkAction = useCallback((ids: string[], action: "mark_read" | "mark_in_progress" | "archive" | "delete") => {
    if (action === "delete") { hideLocalArticles(ids); setAllArticles((current) => { const next = current.filter((article) => !ids.includes(article.id)); void saveLocalArticles(next).catch((reason) => setError(reason instanceof Error ? reason.message : "Could not save the local article cache.")); return next; }); return; }
    const status: ArticleStatus = action === "mark_read" ? "READ" : action === "mark_in_progress" ? "IN_PROGRESS" : "ARCHIVED";
    updateLocalStatuses(ids, status);
    const selected = new Set(ids);
    setAllArticles((current) => current.map((article) => selected.has(article.id) ? { ...article, status } : article));
  }, []);
  const createFeed = useCallback((input: Pick<Feed, "name" | "url" | "refreshIntervalMinutes" | "isActive">) => {
    const feed = createLocalFeed(input); setFeeds(getLocalFeeds()); return feed;
  }, []);
  const editFeed = useCallback((id: string, input: Partial<Pick<Feed, "name" | "url" | "refreshIntervalMinutes" | "isActive">>) => {
    const feed = updateLocalFeed(id, input); setFeeds(getLocalFeeds()); return feed;
  }, []);
  const deleteFeed = useCallback((id: string) => {
    const removed = removeLocalFeed(id);
    if (removed) setFeeds(getLocalFeeds());
    return removed;
  }, []);
  const changeArticleLimit = useCallback(async (limit: number) => {
    const articles = await setLocalArticleLimit(limit);
    setAllArticles(articles);
  }, []);

  return { filters, setFilters, data, allArticles, feeds, feedsError, loading, refreshing, error, markArticleRead, setStatus, deleteArticle, bulkAction, createFeed, editFeed, deleteFeed, changeArticleLimit, reload };
}
