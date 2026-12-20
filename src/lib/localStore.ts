import type { Article, ArticleStatus, Feed } from "../types/article";
import type { Keyword } from "../types/keyword";
import type { IntelAssessment, IntelBackfillRun, IntelRecord, IntelRecordInput } from "../types/intel";
import { extractIntelCandidates, normalizeIntel } from "./intelTools";
import type { Investigation, InvestigationEvent, InvestigationStatus } from "../types/investigation";

const FEEDS_KEY = "vt-user-feeds-v1";
const ARTICLES_KEY = "vt-user-articles-v1";
const ARTICLE_LIMIT_KEY = "vt-user-article-limit-v1";
const STATUS_KEY = "vt-user-status-v1";
const HIDDEN_KEY = "vt-user-hidden-v1";
const KEYWORDS_KEY = "vt-user-keywords-v1";
const INTEL_KEY = "vt-user-intel-records-v1";
const INVESTIGATIONS_KEY = "vt-user-investigations-v1";
const RETENTION_MS = 365 * 24 * 60 * 60 * 1000;
const DEFAULT_ARTICLE_LIMIT = 10_000;
const ARTICLE_LIMIT_OPTIONS = [2_000, 5_000, 10_000, 20_000];
const ARTICLE_DB_NAME = "vuln-radar-browser-data";
const ARTICLE_DB_VERSION = 2;
const ARTICLE_STORE = "articles";
const META_STORE = "meta";
const INTEL_INDICATOR_STORE = "intelIndicators";
const INTEL_SIGHTING_STORE = "intelSightings";
let articleDbPromise: Promise<IDBDatabase> | null = null;
let intelMigrationPromise: Promise<void> | null = null;
let intelBackfillActive = false;
let intelBackfillPauseRequested = false;

const DEFAULT_FEEDS = [
  { name: "FortiGuard IR", url: "https://www.fortiguard.com/rss/ir.xml", refreshIntervalMinutes: 1440 },
  { name: "FortiGuard Firmware Updates", url: "https://support.fortinet.com/rss/firmware.xml", refreshIntervalMinutes: 1440 },
  { name: "F5 BigIP", url: "https://www.f5.com/labs/rss-feeds/all.xml", refreshIntervalMinutes: 60 },
  { name: "Juniper", url: "https://supportportal.juniper.net/knowledgerss?type=Security", refreshIntervalMinutes: 60 },
  { name: "Microsoft CVEs", url: "https://api.msrc.microsoft.com/update-guide/rss", refreshIntervalMinutes: 60 },
  { name: "Huawei IR", url: "https://www.huawei.com/en/rss-feeds/psirt/rss", refreshIntervalMinutes: 60 },
  { name: "CVEFeed Latest CVEs", url: "https://cvefeed.io/rssfeed/latest.xml", refreshIntervalMinutes: 10 },
  { name: "CVEFeed Vulnerability Feed", url: "https://cvefeed.io/rssfeed/newsroom.xml", refreshIntervalMinutes: 10 },
  { name: "ZDI Published Advisories", url: "https://www.zerodayinitiative.com/rss/published/", refreshIntervalMinutes: 1440 },
  { name: "VulDB CVEs", url: "https://vuldb.com/?rss.updates", refreshIntervalMinutes: 60 },
  { name: "Exploit DB", url: "https://www.exploit-db.com/rss.xml", refreshIntervalMinutes: 1440 },
  { name: "The Hacker News", url: "https://feeds.feedburner.com/TheHackersNews", refreshIntervalMinutes: 60 },
  { name: "CERT-FR", url: "https://www.cert.ssi.gouv.fr/avis/feed/", refreshIntervalMinutes: 1440 },
  { name: "DataBreacher", url: "https://www.databreaches.net/feed/", refreshIntervalMinutes: 60 }
];

function readJson<T>(key: string, fallback: T): T {
  try { const raw = localStorage.getItem(key); return raw ? JSON.parse(raw) as T : fallback; } catch { return fallback; }
}
function writeJson(key: string, value: unknown) {
  try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; }
}

function openArticleDb(): Promise<IDBDatabase> {
  if (articleDbPromise) return articleDbPromise;
  articleDbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("This browser does not support IndexedDB, so the article cache cannot be opened."));
      return;
    }
    const request = indexedDB.open(ARTICLE_DB_NAME, ARTICLE_DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(ARTICLE_STORE)) db.createObjectStore(ARTICLE_STORE, { keyPath: "id" });
      if (!db.objectStoreNames.contains(META_STORE)) db.createObjectStore(META_STORE, { keyPath: "key" });
      if (!db.objectStoreNames.contains(INTEL_INDICATOR_STORE)) {
        const indicators = db.createObjectStore(INTEL_INDICATOR_STORE, { keyPath: "id" });
        indicators.createIndex("byTypeCanonicalValue", ["type", "canonicalValue"], { unique: true });
      }
      if (!db.objectStoreNames.contains(INTEL_SIGHTING_STORE)) {
        const sightings = db.createObjectStore(INTEL_SIGHTING_STORE, { keyPath: "id" });
        sightings.createIndex("byIndicatorId", "indicatorId", { unique: false });
        sightings.createIndex("byArticleId", "articleId", { unique: false });
        sightings.createIndex("byArticleIndicator", ["articleId", "indicatorId"], { unique: true });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Could not open the browser article database."));
    request.onblocked = () => reject(new Error("Close other Vuln Radar tabs to finish updating the browser article database."));
  });
  return articleDbPromise;
}

function requestValue<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB request failed."));
  });
}

function transactionComplete(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error ?? new Error("The browser article database transaction was aborted."));
    transaction.onerror = () => reject(transaction.error ?? new Error("The browser article database transaction failed."));
  });
}

export function getLocalArticleLimit(): number {
  const configured = Number(readJson<number>(ARTICLE_LIMIT_KEY, DEFAULT_ARTICLE_LIMIT));
  return ARTICLE_LIMIT_OPTIONS.includes(configured) ? configured : DEFAULT_ARTICLE_LIMIT;
}
let migrationPromise: Promise<void> | null = null;
async function ensureArticleMigration() {
  if (migrationPromise) return migrationPromise;
  migrationPromise = (async () => {
    const db = await openArticleDb();
    const read = db.transaction([ARTICLE_STORE, META_STORE], "readonly");
    const markerRequest = requestValue(read.objectStore(META_STORE).get("localStorageMigrationV1")) as Promise<{ key: string; value: boolean } | undefined>;
    const articlesRequest = requestValue(read.objectStore(ARTICLE_STORE).getAll()) as Promise<Article[]>;
    const [marker, existing] = await Promise.all([markerRequest, articlesRequest]);
    await transactionComplete(read);
    if (marker?.value) return;
    const legacy = readJson<Article[]>(ARTICLES_KEY, []);
    const merged = new Map(existing.map((item) => [item.id, item]));
    for (const item of legacy) if (item && typeof item.id === "string") merged.set(item.id, item);
    const cutoff = Date.now() - RETENTION_MS;
    const kept = [...merged.values()].filter((article) => new Date(article.fetchedAt).getTime() >= cutoff)
      .sort((a, b) => new Date(b.publishedAt ?? b.fetchedAt).getTime() - new Date(a.publishedAt ?? a.fetchedAt).getTime())
      .slice(0, getLocalArticleLimit());
    await writeStoredArticles(kept, true);
    try { localStorage.removeItem(ARTICLES_KEY); } catch { /* migration remains complete in IndexedDB */ }
  })().catch((error) => { migrationPromise = null; throw error; });
  return migrationPromise;
}
async function readStoredArticles(): Promise<Article[]> {
  await ensureArticleMigration();
  const db = await openArticleDb();
  const tx = db.transaction(ARTICLE_STORE, "readonly");
  const rows = await requestValue(tx.objectStore(ARTICLE_STORE).getAll()) as Article[];
  await transactionComplete(tx);
  return rows;
}
async function writeStoredArticles(articles: Article[], markMigrated = false) {
  const db = await openArticleDb();
  const stores = markMigrated ? [ARTICLE_STORE, META_STORE] : [ARTICLE_STORE];
  const tx = db.transaction(stores, "readwrite");
  const store = tx.objectStore(ARTICLE_STORE);
  store.clear();
  articles.forEach((article) => store.put(article));
  if (markMigrated) tx.objectStore(META_STORE).put({ key: "localStorageMigrationV1", value: true });
  await transactionComplete(tx);
}
export async function setLocalArticleLimit(limit: number): Promise<Article[]> {
  if (!ARTICLE_LIMIT_OPTIONS.includes(limit)) throw new Error("Choose one of the available article limits.");
  writeJson(ARTICLE_LIMIT_KEY, limit);
  await saveLocalArticles(await readStoredArticles());
  return getLocalArticles();
}
function makeId(value: string) {
  let hash = 2166136261;
  for (const char of value) { hash ^= char.charCodeAt(0); hash = Math.imul(hash, 16777619); }
  return `local-${(hash >>> 0).toString(36)}`;
}

export function getLocalFeeds(): Feed[] {
  const saved = readJson<Feed[] | null>(FEEDS_KEY, null);
  if (saved) {
    const upgradedFeeds = saved.map((feed) => feed.url === "https://www.f5.com/labs/rss-feeds/threats.xml"
      ? { ...feed, url: "https://www.f5.com/labs/rss-feeds/all.xml" }
      : feed);
    if (upgradedFeeds.some((feed, index) => feed.url !== saved[index]?.url)) writeJson(FEEDS_KEY, upgradedFeeds);
    return upgradedFeeds;
  }
  const feeds = DEFAULT_FEEDS.map((feed) => ({ ...feed, id: makeId(feed.url), isActive: true, lastFetchedAt: null, articleCount: 0, lastRunStatus: null, lastRunAt: null, lastRunError: null }));
  writeJson(FEEDS_KEY, feeds);
  return feeds;
}
export function saveLocalFeeds(feeds: Feed[]) { writeJson(FEEDS_KEY, feeds); }
export function createLocalFeed(input: Pick<Feed, "name" | "url" | "refreshIntervalMinutes" | "isActive">) {
  const feeds = getLocalFeeds();
  if (feeds.some((feed) => feed.url === input.url)) throw new Error("This feed already exists on this device.");
  const feed: Feed = { ...input, id: makeId(`${input.url}:${Date.now()}`), lastFetchedAt: null, articleCount: 0, lastRunStatus: null, lastRunAt: null, lastRunError: null };
  saveLocalFeeds([...feeds, feed]);
  return feed;
}
export function updateLocalFeed(id: string, input: Partial<Pick<Feed, "name" | "url" | "refreshIntervalMinutes" | "isActive">>) {
  const feeds = getLocalFeeds().map((feed) => feed.id === id ? { ...feed, ...input } : feed);
  saveLocalFeeds(feeds);
  return feeds.find((feed) => feed.id === id)!;
}
export function deleteLocalFeed(id: string) {
  const feeds = getLocalFeeds();
  const removed = feeds.find((feed) => feed.id === id);
  if (!removed) return null;
  saveLocalFeeds(feeds.filter((feed) => feed.id !== id));
  return removed;
}
function readStatuses() { return readJson<Record<string, ArticleStatus>>(STATUS_KEY, {}); }
function readHidden() { return readJson<Record<string, number>>(HIDDEN_KEY, {}); }
export async function getLocalArticles(): Promise<Article[]> {
  const cutoff = Date.now() - RETENTION_MS;
  const hidden = readHidden();
  const statuses = readStatuses();
  return (await readStoredArticles()).filter((article) => !(article.id in hidden) && new Date(article.fetchedAt).getTime() >= cutoff)
    .map((article) => ({ ...article, status: statuses[article.id] ?? article.status }));
}
export async function saveLocalArticles(articles: Article[]) {
  const cutoff = Date.now() - RETENTION_MS;
  const kept = articles.filter((article) => new Date(article.fetchedAt).getTime() >= cutoff)
    .sort((a, b) => new Date(b.publishedAt ?? b.fetchedAt).getTime() - new Date(a.publishedAt ?? a.fetchedAt).getTime()).slice(0, getLocalArticleLimit());
  const ids = new Set(kept.map((article) => article.id));
  writeJson(STATUS_KEY, Object.fromEntries(Object.entries(readStatuses()).filter(([id]) => ids.has(id))));
  await writeStoredArticles(kept);
}
export function updateLocalStatuses(ids: string[], status: ArticleStatus) {
  const statuses = readStatuses();
  ids.forEach((id) => { statuses[id] = status; });
  writeJson(STATUS_KEY, statuses);
}
export function hideLocalArticles(ids: string[]) {
  const hidden = readHidden();
  ids.forEach((id) => { hidden[id] = Date.now(); });
  writeJson(HIDDEN_KEY, hidden);
}

function childText(node: Element, names: string[]) {
  return Array.from(node.children).find((child) => names.includes(child.localName.toLowerCase()))?.textContent?.trim() ?? "";
}
function stripHtml(text: string) {
  return new DOMParser().parseFromString(text, "text/html").body.textContent?.replace(/\s+/g, " ").trim().slice(0, 1500) ?? "";
}
function analyze(text: string) {
  const cvss = text.match(/\bCVSS(?:\s+v[234](?:\.\d)?)?\s+(?:base\s+)?score\s*[:=]?\s*(10(?:\.0)?|[0-9](?:\.\d{1,2})?)/i)?.[1]
    ?? text.match(/\bCVSS\s*[:=]\s*(10(?:\.0)?|[0-9](?:\.\d{1,2})?)/i)?.[1];
  const cvssScore = cvss === undefined ? null : Number(cvss);
  let score = cvssScore === null ? 15 : Math.round(cvssScore * 10);
  const reasons: string[] = [];
  if (cvssScore !== null) reasons.push(`Explicit CVSS score: ${cvssScore.toFixed(1)}/10`);
  const signals: Array<[RegExp, number, string]> = [
    [/actively exploited|exploited in the wild|known exploited|cisa kev/i, 32, "Active exploitation or CISA KEV mention"],
    [/zero[- ]day/i, 24, "Zero-day vulnerability"],
    [/remote code execution|\bRCE\b/i, 22, "Remote code execution"],
    [/authentication bypass|privilege escalation|security control bypass/i, 16, "Authentication bypass or privilege escalation"],
    [/critical vulnerability|critical severity|severity\s*[:=]\s*critical|risk\s*[:=]\s*critical/i, cvssScore === null ? 35 : 0, "Source reports critical severity"],
    [/high severity|severity\s*[:=]\s*high|risk\s*[:=]\s*high/i, cvssScore === null ? 23 : 0, "Source reports high severity"],
    [/\bCVE-\d{4}-\d{4,}\b/i, 9, "CVE identifier detected"],
    [/security vulnerability|security advisory|security flaw/i, 7, "Security advisory or vulnerability"],
    [/data breach|sensitive data exposure|data leak/i, 12, "Potential data exposure"]
  ];
  for (const [pattern, points, reason] of signals) if (points && pattern.test(text)) { score += points; reasons.push(reason); }
  if (!reasons.length) reasons.push("No additional urgency signals detected");
  const lower = text.toLowerCase();
  const topic = [["Ransomware", /ransomware|locker|extortion/], ["Identity", /identity|oauth|sso|credential|mfa|okta/], ["Cloud", /aws|azure|gcp|cloud|kubernetes|container/], ["Vulnerability", /cve-|vulnerability|patch|zero-day|advisory|exploit/], ["Threat Intel", /apt|campaign|ioc|botnet|malware|phishing/]].find(([, re]) => (re as RegExp).test(lower))?.[0] as string | undefined;
  return { relevanceScore: Math.min(score, 100), cvssScore, priorityReasons: reasons, topic: topic ?? null };
}
function parseFeed(xml: string, feed: Feed): Article[] {
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  if (doc.querySelector("parsererror")) throw new Error("The feed contains invalid XML.");
  const rootName = doc.documentElement?.localName.toLowerCase();
  if (!rootName || !["rss", "feed", "rdf"].includes(rootName)) {
    throw new Error("The URL did not return an RSS or Atom feed. Use the feed endpoint, not the website homepage.");
  }
  const entries = [...Array.from(doc.getElementsByTagName("item")), ...Array.from(doc.getElementsByTagName("entry"))];
  return entries.flatMap((entry) => {
    const atomLink = Array.from(entry.children).find((child) => child.localName.toLowerCase() === "link");
    const link = childText(entry, ["link"]) || atomLink?.getAttribute("href") || childText(entry, ["guid", "id"]);
    const title = childText(entry, ["title"]) || "Untitled article";
    try {
      const url = new URL(link, feed.url).toString();
      if (!/^https?:/.test(url)) return [];
      const summary = stripHtml(childText(entry, ["description", "summary", "encoded", "content"]));
      const text = `${title} ${summary}`;
      const analysis = analyze(text);
      const dateText = childText(entry, ["pubdate", "published", "updated", "date"]);
      const date = dateText && !Number.isNaN(new Date(dateText).getTime()) ? new Date(dateText).toISOString() : null;
      const tags = Array.from(entry.children).filter((child) => child.localName.toLowerCase() === "category").map((child) => child.getAttribute("term") || child.textContent?.trim() || "").filter(Boolean);
      return [{ id: url, title, source: feed.name, url, summary: summary || null, publishedAt: date, fetchedAt: new Date().toISOString(), tags, topic: analysis.topic, status: "NEW" as const, relevanceScore: analysis.relevanceScore, cvssScore: analysis.cvssScore, priorityReasons: analysis.priorityReasons }];
    } catch { return []; }
  });
}
async function fetchFeed(feed: Feed) {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 20000);
  let endpoint = "/api/rss.php";
  let responseStatus: number | null = null;
  let responseBody = "";
  try {
    const query = `?url=${encodeURIComponent(feed.url)}`;
    let response = await fetch(`${endpoint}${query}`, { signal: controller.signal, cache: "no-store" });
    // Netlify has no PHP runtime; retry using its serverless function when the PHP route is absent.
    if (response.status === 404) {
      endpoint = "/.netlify/functions/rss";
      response = await fetch(`/.netlify/functions/rss${query}`, { signal: controller.signal, cache: "no-store" });
    }
    responseStatus = response.status;
    responseBody = await response.text();
    if (!response.ok) {
      const detail = responseBody.replace(/\s+/g, " ").trim().slice(0, 300);
      throw new Error(`HTTP ${response.status}${detail ? `: ${detail}` : ""}`);
    }
    const parsedArticles = parseFeed(responseBody, feed);
    return { feed: { ...feed, lastFetchedAt: new Date().toISOString(), lastRunAt: new Date().toISOString(), lastRunStatus: "SUCCESS", lastRunError: null }, articles: parsedArticles, error: null as string | null };
  } catch (error) {
    const message = error instanceof Error && error.name === "AbortError" ? "Request timed out after 20 seconds" : error instanceof Error ? error.message : "Feed unavailable.";
    const upstreamStatus = responseBody.match(/upstream feed returned http (\d+)/i)?.[1];
    const diagnostic = responseStatus === 403 && /blocked|private|public ipv4|must use https/i.test(responseBody)
      ? "The RSS proxy blocked this URL because it is not a public HTTPS feed address. Use a public hostname on HTTPS and the standard port."
      : responseStatus === 502 && upstreamStatus
        ? `The source server returned HTTP ${upstreamStatus}. Check that this is the direct RSS/Atom URL; the site may block automated access, require authentication, or no longer provide this feed.`
      : responseStatus === 403
        ? "The source or proxy denied this request. Check the feed URL and whether the source requires authentication or blocks automated access."
        : responseStatus !== null && responseStatus >= 500
          ? "The RSS proxy could not retrieve this feed. Check its server logs and whether the source is online."
          : "Check the network request, the proxy endpoint, and the source URL.";
    console.groupCollapsed(`%c[Vuln Radar] Feed collection failed: ${feed.name}`, "color:#ff8b8b;font-weight:bold");
    console.error("Feed URL:", feed.url);
    console.error("Proxy endpoint:", endpoint);
    console.error("HTTP status:", responseStatus ?? "No HTTP response");
    console.error("Error:", error);
    if (responseBody) console.error("Proxy response body:", responseBody.slice(0, 1500));
    console.info("Diagnosis:", diagnostic);
    console.groupEnd();
    return { feed: { ...feed, lastRunAt: new Date().toISOString(), lastRunStatus: "FAILED", lastRunError: message }, articles: [] as Article[], error: `${feed.name}: ${message}` };
  } finally { window.clearTimeout(timeout); }
}
export async function refreshLocalFeeds() {
  const feeds = getLocalFeeds();
  const enabled = feeds.filter((feed) => feed.isActive);
  const results: Awaited<ReturnType<typeof fetchFeed>>[] = [];
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(enabled.length, 4) }, async () => { while (next < enabled.length) { const i = next++; results[i] = await fetchFeed(enabled[i]); } }));
  const articles = await readStoredArticles();
  const statuses = readStatuses();
  const hidden = readHidden();
  const byId = new Map(articles.map((article) => [article.id, article]));
  const currentFeeds = getLocalFeeds();
  const currentFeedIds = new Set(currentFeeds.map((feed) => feed.id));
  const updatedFeeds = currentFeeds.map((feed) => {
    const result = results.find((item) => item.feed.id === feed.id);
    if (!result) return feed;
    for (const article of result.articles) if (currentFeedIds.has(feed.id) && !(article.id in hidden)) byId.set(article.id, { ...article, status: statuses[article.id] ?? byId.get(article.id)?.status ?? "NEW" });
    return { ...result.feed, ...feed, lastFetchedAt: result.feed.lastFetchedAt, lastRunStatus: result.feed.lastRunStatus,
      lastRunAt: result.feed.lastRunAt, lastRunError: result.feed.lastRunError,
      articleCount: result.error ? articles.filter((article) => article.source === feed.name).length : result.articles.length };
  });
  await saveLocalArticles([...byId.values()]);
  saveLocalFeeds(updatedFeeds);
  const currentIds = new Set(updatedFeeds.map((feed) => feed.id));
  return { feeds: updatedFeeds, articles: await getLocalArticles(), errors: results.filter((result) => currentIds.has(result.feed.id)).flatMap((result) => result.error ? [result.error] : []) };
}

export function getLocalKeywords(): Keyword[] {
  const saved = readJson<Keyword[] | null>(KEYWORDS_KEY, null);
  // Remove the old bundled defaults while retaining keywords the user added themselves.
  const keywords = (saved ?? []).filter((item) => item.id !== makeId(`keyword:${item.text}`));
  if (!saved || keywords.length !== saved.length) writeJson(KEYWORDS_KEY, keywords);
  try { localStorage.removeItem("vt-user-default-keywords-v1"); } catch { /* storage may be unavailable */ }
  return keywords;
}
export function saveLocalKeywords(value: Keyword[]) { writeJson(KEYWORDS_KEY, value); }

type StoredIntelIndicator = { id: string; type: IntelRecord["type"]; value: string; canonicalValue: string; createdAt: string; updatedAt: string };
const INTEL_MIGRATION_META = "intelLocalStorageMigrationV1";
const INTEL_BACKFILL_META = "intelBackfillRunV1";
const INTEL_BATCH_SIZE = 100;

function newLocalIntelId() {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `intel-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}
export function getIntelIndicatorId(type: IntelRecord["type"], value: string) {
  const normalized = normalizeIntel(type, value);
  return `${normalized.type}:${encodeURIComponent(normalized.canonicalValue)}`;
}
function indicatorFromRecord(record: IntelRecord): StoredIntelIndicator {
  const normalized = normalizeIntel(record.type, record.canonicalValue || record.value);
  return { id: getIntelIndicatorId(normalized.type, normalized.value), type: normalized.type, value: normalized.value, canonicalValue: normalized.canonicalValue, createdAt: record.firstSeenAt, updatedAt: record.updatedAt };
}
function normalizeStoredRecord(record: IntelRecord): IntelRecord {
  const normalized = normalizeIntel(record.type, record.canonicalValue || record.value);
  return { ...record, ...normalized, indicatorId: getIntelIndicatorId(normalized.type, normalized.value), canonicalValue: normalized.canonicalValue,
    assessment: record.assessment ?? "UNREVIEWED", autoExtracted: record.autoExtracted ?? false };
}

async function ensureIntelMigration() {
  if (intelMigrationPromise) return intelMigrationPromise;
  intelMigrationPromise = (async () => {
    await ensureArticleMigration();
    const db = await openArticleDb();
    const read = db.transaction([INTEL_INDICATOR_STORE, INTEL_SIGHTING_STORE, META_STORE], "readonly");
    const markerRequest = requestValue(read.objectStore(META_STORE).get(INTEL_MIGRATION_META)) as Promise<{ key: string; value: boolean } | undefined>;
    const indicatorsRequest = requestValue(read.objectStore(INTEL_INDICATOR_STORE).getAll()) as Promise<StoredIntelIndicator[]>;
    const sightingsRequest = requestValue(read.objectStore(INTEL_SIGHTING_STORE).getAll()) as Promise<IntelRecord[]>;
    const [marker, existingIndicators, existingSightings] = await Promise.all([markerRequest, indicatorsRequest, sightingsRequest]);
    await transactionComplete(read);
    if (marker?.value) return;

    const records = [...existingSightings, ...readJson<IntelRecord[]>(INTEL_KEY, [])];
    const byArticleIndicator = new Map<string, IntelRecord>();
    const aliases = new Map<string, string>();
    for (const raw of records) {
      if (!raw || typeof raw.id !== "string" || typeof raw.articleId !== "string" || typeof raw.type !== "string" || typeof raw.value !== "string") continue;
      try {
        const record = normalizeStoredRecord(raw);
        const key = `${record.articleId}\u0000${record.indicatorId}`;
        const current = byArticleIndicator.get(key);
        if (!current) byArticleIndicator.set(key, record);
        else {
          aliases.set(record.id, current.id);
          const assessments = [current.assessment, record.assessment].filter((value) => value !== "UNREVIEWED");
          byArticleIndicator.set(key, { ...current, confidence: Math.max(current.confidence, record.confidence),
            assessment: assessments[0] ?? "UNREVIEWED", note: [...new Set([current.note.trim(), record.note.trim()].filter(Boolean))].join("\n"),
            firstSeenAt: current.firstSeenAt < record.firstSeenAt ? current.firstSeenAt : record.firstSeenAt,
            updatedAt: current.updatedAt > record.updatedAt ? current.updatedAt : record.updatedAt,
            autoExtracted: current.autoExtracted && record.autoExtracted });
        }
      } catch { /* Skip malformed legacy/imported CTI values without blocking migration. */ }
    }
    const migrated = [...byArticleIndicator.values()];
    const indicatorMap = new Map<string, StoredIntelIndicator>();
    for (const record of migrated) {
      const indicator = indicatorFromRecord(record);
      const previous = indicatorMap.get(indicator.id);
      if (!previous || indicator.createdAt < previous.createdAt) indicatorMap.set(indicator.id, indicator);
    }
    const tx = db.transaction([INTEL_INDICATOR_STORE, INTEL_SIGHTING_STORE, META_STORE], "readwrite");
    const indicatorStore = tx.objectStore(INTEL_INDICATOR_STORE);
    const sightingStore = tx.objectStore(INTEL_SIGHTING_STORE);
    indicatorStore.clear(); sightingStore.clear();
    indicatorMap.forEach((indicator) => indicatorStore.put(indicator));
    migrated.forEach((record) => sightingStore.put(record));
    tx.objectStore(META_STORE).put({ key: INTEL_MIGRATION_META, value: true });
    await transactionComplete(tx);
    if (aliases.size) {
      saveLocalInvestigations(getLocalInvestigations().map((item) => ({ ...item,
        intelRecordIds: [...new Set(item.intelRecordIds.map((id) => aliases.get(id) ?? id))] })));
    }
    try { localStorage.removeItem(INTEL_KEY); } catch { /* Keep the migrated records in IndexedDB. */ }
  })().catch((error) => { intelMigrationPromise = null; throw error; });
  return intelMigrationPromise;
}

export async function getLocalIntelRecords(): Promise<IntelRecord[]> {
  await ensureIntelMigration();
  const db = await openArticleDb();
  const tx = db.transaction(INTEL_SIGHTING_STORE, "readonly");
  const records = await requestValue(tx.objectStore(INTEL_SIGHTING_STORE).getAll()) as IntelRecord[];
  await transactionComplete(tx);
  return records.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function saveLocalIntelRecords(records: IntelRecord[]) {
  await ensureIntelMigration();
  const normalizedByArticleIndicator = new Map<string, IntelRecord>();
  for (const raw of records) {
    try {
      const record = normalizeStoredRecord(raw);
      normalizedByArticleIndicator.set(`${record.articleId}\u0000${record.indicatorId}`, record);
    } catch { /* Ignore invalid backup entries while retaining valid records. */ }
  }
  const normalized = [...normalizedByArticleIndicator.values()];
  const indicators = new Map(normalized.map((record) => { const indicator = indicatorFromRecord(record); return [indicator.id, indicator] as const; }));
  const db = await openArticleDb();
  const tx = db.transaction([INTEL_INDICATOR_STORE, INTEL_SIGHTING_STORE], "readwrite");
  const indicatorStore = tx.objectStore(INTEL_INDICATOR_STORE);
  const sightingStore = tx.objectStore(INTEL_SIGHTING_STORE);
  indicatorStore.clear(); sightingStore.clear();
  indicators.forEach((indicator) => indicatorStore.put(indicator));
  normalized.forEach((record) => sightingStore.put(record));
  await transactionComplete(tx);
  return normalized;
}

export async function createLocalIntelRecord(input: Omit<IntelRecord, "id" | "firstSeenAt" | "updatedAt">): Promise<IntelRecord> {
  await ensureIntelMigration();
  const normalized = normalizeIntel(input.type, input.value);
  const indicatorId = getIntelIndicatorId(normalized.type, normalized.value);
  const db = await openArticleDb();
  let saved: IntelRecord | null = null;
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([INTEL_INDICATOR_STORE, INTEL_SIGHTING_STORE], "readwrite");
    const indicators = tx.objectStore(INTEL_INDICATOR_STORE);
    const sightings = tx.objectStore(INTEL_SIGHTING_STORE);
    const existingRequest = sightings.index("byArticleIndicator").get([input.articleId, indicatorId]);
    existingRequest.onsuccess = () => {
      const now = new Date().toISOString();
      const existing = existingRequest.result as IntelRecord | undefined;
      saved = { ...existing, ...input, ...normalized, id: existing?.id ?? newLocalIntelId(), indicatorId, canonicalValue: normalized.canonicalValue,
        confidence: Math.max(0, Math.min(100, Math.round(input.confidence))),
        assessment: existing && existing.assessment !== "UNREVIEWED" ? existing.assessment : input.assessment ?? "UNREVIEWED",
        note: input.note.trim() || existing?.note || "", autoExtracted: false,
        firstSeenAt: existing?.firstSeenAt ?? now, updatedAt: now };
      indicators.put({ id: indicatorId, type: normalized.type, value: normalized.value, canonicalValue: normalized.canonicalValue,
        createdAt: saved.firstSeenAt, updatedAt: now } satisfies StoredIntelIndicator);
      sightings.put(saved);
    };
    existingRequest.onerror = () => { try { tx.abort(); } catch { /* Already aborted. */ } };
    tx.oncomplete = () => resolve();
    tx.onabort = tx.onerror = () => reject(tx.error ?? new Error("Could not save the CTI sighting."));
  });
  if (!saved) throw new Error("Could not save the CTI sighting.");
  return saved;
}

async function pruneIntelIndicators(ids: string[]) {
  if (!ids.length) return;
  const db = await openArticleDb();
  await Promise.all(ids.map((id) => new Promise<void>((resolve, reject) => {
    const tx = db.transaction([INTEL_INDICATOR_STORE, INTEL_SIGHTING_STORE], "readwrite");
    const request = tx.objectStore(INTEL_SIGHTING_STORE).index("byIndicatorId").count(id);
    request.onsuccess = () => { if (request.result === 0) tx.objectStore(INTEL_INDICATOR_STORE).delete(id); };
    request.onerror = () => { try { tx.abort(); } catch { /* Already aborted. */ } };
    tx.oncomplete = () => resolve();
    tx.onabort = tx.onerror = () => reject(tx.error ?? new Error("Could not update the local CTI index."));
  })));
}

export async function deleteLocalIntelRecord(id: string) {
  await ensureIntelMigration();
  const db = await openArticleDb();
  let indicatorId: string | undefined;
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(INTEL_SIGHTING_STORE, "readwrite");
    const store = tx.objectStore(INTEL_SIGHTING_STORE);
    const request = store.get(id);
    request.onsuccess = () => { indicatorId = (request.result as IntelRecord | undefined)?.indicatorId; store.delete(id); };
    request.onerror = () => { try { tx.abort(); } catch { /* Already aborted. */ } };
    tx.oncomplete = () => resolve();
    tx.onabort = tx.onerror = () => reject(tx.error ?? new Error("Could not remove the CTI sighting."));
  });
  if (indicatorId) await pruneIntelIndicators([indicatorId]);
}

export async function updateLocalIntelAssessment(id: string, assessment: IntelAssessment) {
  await ensureIntelMigration();
  const db = await openArticleDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(INTEL_SIGHTING_STORE, "readwrite");
    const store = tx.objectStore(INTEL_SIGHTING_STORE);
    const request = store.get(id);
    request.onsuccess = () => {
      const record = request.result as IntelRecord | undefined;
      if (record) store.put({ ...record, assessment, autoExtracted: false, updatedAt: new Date().toISOString() });
    };
    request.onerror = () => { try { tx.abort(); } catch { /* Already aborted. */ } };
    tx.oncomplete = () => resolve();
    tx.onabort = tx.onerror = () => reject(tx.error ?? new Error("Could not update the CTI assessment."));
  });
}

export async function bulkAssessLocalIntelIndicators(indicatorIds: string[], assessment: IntelAssessment) {
  await ensureIntelMigration();
  const selected = new Set(indicatorIds);
  const records = await getLocalIntelRecords();
  const updatedAt = new Date().toISOString();
  await saveLocalIntelRecords(records.map((record) => record.indicatorId && selected.has(record.indicatorId)
    ? { ...record, assessment, autoExtracted: false, updatedAt }
    : record));
}

export async function clearLocalIntelLibrary() {
  await ensureIntelMigration();
  const db = await openArticleDb();
  const countTx = db.transaction([INTEL_INDICATOR_STORE, INTEL_SIGHTING_STORE], "readonly");
  const sightingsRequest = requestValue(countTx.objectStore(INTEL_SIGHTING_STORE).count());
  const indicatorsRequest = requestValue(countTx.objectStore(INTEL_INDICATOR_STORE).count());
  const [sightings, indicators] = await Promise.all([sightingsRequest, indicatorsRequest]);
  await transactionComplete(countTx);
  const tx = db.transaction([INTEL_INDICATOR_STORE, INTEL_SIGHTING_STORE], "readwrite");
  tx.objectStore(INTEL_INDICATOR_STORE).clear(); tx.objectStore(INTEL_SIGHTING_STORE).clear();
  await transactionComplete(tx);
  return { indicators, sightings };
}

function blankIntelBackfillRun(): IntelBackfillRun {
  return { status: "NOT_STARTED", startedAt: null, updatedAt: new Date().toISOString(), completedAt: null, totalArticles: 0,
    processedArticles: 0, createdIndicators: 0, createdSightings: 0, removedSightings: 0, lastArticleId: null, errorMessage: null };
}

async function readIntelBackfillMeta(): Promise<IntelBackfillRun | null> {
  const db = await openArticleDb();
  const tx = db.transaction(META_STORE, "readonly");
  const row = await requestValue(tx.objectStore(META_STORE).get(INTEL_BACKFILL_META)) as { key: string; value: IntelBackfillRun } | undefined;
  await transactionComplete(tx);
  return row?.value ?? null;
}

async function writeIntelBackfillMeta(run: IntelBackfillRun) {
  const db = await openArticleDb();
  const tx = db.transaction(META_STORE, "readwrite");
  tx.objectStore(META_STORE).put({ key: INTEL_BACKFILL_META, value: run });
  await transactionComplete(tx);
}

export async function getLocalIntelBackfillStatus() {
  await ensureIntelMigration();
  const run = await readIntelBackfillMeta();
  if (!run) return blankIntelBackfillRun();
  if (run.status === "RUNNING" && !intelBackfillActive) {
    const paused = { ...run, status: "PAUSED" as const, updatedAt: new Date().toISOString() };
    await writeIntelBackfillMeta(paused);
    return paused;
  }
  return run;
}

async function writeIntelDelta(upserts: IntelRecord[], deletions: IntelRecord[]) {
  if (!upserts.length && !deletions.length) return;
  const db = await openArticleDb();
  const tx = db.transaction([INTEL_INDICATOR_STORE, INTEL_SIGHTING_STORE], "readwrite");
  const indicators = tx.objectStore(INTEL_INDICATOR_STORE);
  const sightings = tx.objectStore(INTEL_SIGHTING_STORE);
  for (const record of upserts) {
    const indicator = indicatorFromRecord(record);
    indicators.put(indicator);
    sightings.put(record);
  }
  deletions.forEach((record) => sightings.delete(record.id));
  await transactionComplete(tx);
  await pruneIntelIndicators([...new Set(deletions.map((record) => record.indicatorId).filter((id): id is string => Boolean(id)))]);
}

export function pauseLocalIntelBackfill() { intelBackfillPauseRequested = true; }

export async function runLocalIntelBackfill(onProgress?: (run: IntelBackfillRun) => void) {
  if (intelBackfillActive) throw new Error("A CTI history analysis is already running in this browser tab.");
  intelBackfillActive = true; intelBackfillPauseRequested = false;
  let run = await getLocalIntelBackfillStatus();
  try {
    const articles = await getLocalArticles();
    const existingRecords = await getLocalIntelRecords();
    const currentCursor = run.status === "PAUSED" || run.status === "FAILED" ? articles.findIndex((article) => article.id === run.lastArticleId) : -1;
    const resume = currentCursor >= 0 && run.totalArticles === articles.length && run.processedArticles < articles.length;
    let start = resume ? currentCursor + 1 : 0;
    if (!resume) run = { ...blankIntelBackfillRun(), startedAt: new Date().toISOString(), totalArticles: articles.length };
    run = { ...run, status: "RUNNING", totalArticles: articles.length, updatedAt: new Date().toISOString(), completedAt: null, errorMessage: null };
    await writeIntelBackfillMeta(run); onProgress?.(run);

    const existingByArticleIndicator = new Map(existingRecords.map((record) => [`${record.articleId}\u0000${record.indicatorId ?? getIntelIndicatorId(record.type, record.value)}`, record]));
    const knownIndicators = new Set(existingRecords.map((record) => record.indicatorId ?? getIntelIndicatorId(record.type, record.value)));
    for (let offset = start; offset < articles.length; offset += INTEL_BATCH_SIZE) {
      if (intelBackfillPauseRequested) {
        run = { ...run, status: "PAUSED", updatedAt: new Date().toISOString() };
        await writeIntelBackfillMeta(run); onProgress?.(run); return run;
      }
      const batch = articles.slice(offset, offset + INTEL_BATCH_SIZE);
      const upserts: IntelRecord[] = [];
      const deletions: IntelRecord[] = [];
      let createdIndicators = 0;
      let createdSightings = 0;
      for (const article of batch) {
        const detected = extractIntelCandidates(article);
        const candidateIds = new Set<string>();
        for (const candidate of detected) {
          const indicatorId = getIntelIndicatorId(candidate.type, candidate.value);
          candidateIds.add(indicatorId);
          const key = `${article.id}\u0000${indicatorId}`;
          const existing = existingByArticleIndicator.get(key);
          if (existing) continue;
          const record: IntelRecord = { id: newLocalIntelId(), articleId: article.id, articleTitle: article.title, articleUrl: article.url,
            source: article.source, type: candidate.type, value: candidate.value, canonicalValue: candidate.canonicalValue, indicatorId,
            confidence: 50, assessment: "UNREVIEWED", note: "", firstSeenAt: article.fetchedAt, updatedAt: new Date().toISOString(), autoExtracted: true };
          upserts.push(record); existingByArticleIndicator.set(key, record); createdSightings++;
          if (!knownIndicators.has(indicatorId)) { knownIndicators.add(indicatorId); createdIndicators++; }
        }
        for (const record of existingRecords) {
          if (record.articleId !== article.id || !record.autoExtracted || record.assessment !== "UNREVIEWED" || record.note.trim()) continue;
          const indicatorId = record.indicatorId ?? getIntelIndicatorId(record.type, record.value);
          if (!candidateIds.has(indicatorId)) {
            deletions.push(record); existingByArticleIndicator.delete(`${article.id}\u0000${indicatorId}`);
          }
        }
      }
      await writeIntelDelta(upserts, deletions);
      run = { ...run, processedArticles: Math.min(articles.length, offset + batch.length), createdIndicators: run.createdIndicators + createdIndicators,
        createdSightings: run.createdSightings + createdSightings, removedSightings: run.removedSightings + deletions.length,
        lastArticleId: batch[batch.length - 1]?.id ?? run.lastArticleId, updatedAt: new Date().toISOString() };
      await writeIntelBackfillMeta(run); onProgress?.(run);
      await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
    }
    run = { ...run, status: "COMPLETED", processedArticles: articles.length, completedAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
    await writeIntelBackfillMeta(run); onProgress?.(run);
    return run;
  } catch (error) {
    run = { ...run, status: "FAILED", updatedAt: new Date().toISOString(), errorMessage: error instanceof Error ? error.message : "CTI history analysis failed." };
    await writeIntelBackfillMeta(run); onProgress?.(run); throw error;
  } finally { intelBackfillActive = false; intelBackfillPauseRequested = false; }
}

function createLocalId(prefix: string) {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? `${prefix}-${crypto.randomUUID()}`
    : `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function makeInvestigationEvent(type: InvestigationEvent["type"], text: string): InvestigationEvent {
  return { id: createLocalId("event"), type, text, createdAt: new Date().toISOString() };
}

export function getLocalInvestigations(): Investigation[] {
  return readJson<Investigation[]>(INVESTIGATIONS_KEY, []);
}

function saveLocalInvestigations(investigations: Investigation[]) {
  writeJson(INVESTIGATIONS_KEY, investigations);
}

export function createLocalInvestigation(title: string, description: string) {
  const now = new Date().toISOString();
  const investigation: Investigation = {
    id: createLocalId("case"), title: title.trim(), description: description.trim(), status: "OPEN",
    articleIds: [], intelRecordIds: [], events: [makeInvestigationEvent("CREATED", "Investigation created")],
    createdAt: now, updatedAt: now,
  };
  saveLocalInvestigations([investigation, ...getLocalInvestigations()]);
  return investigation;
}

export function deleteLocalInvestigation(id: string) {
  saveLocalInvestigations(getLocalInvestigations().filter((item) => item.id !== id));
}

export function updateLocalInvestigationStatus(id: string, status: InvestigationStatus) {
  const investigations = getLocalInvestigations().map((item) => {
    if (item.id !== id || item.status === status) return item;
    return { ...item, status, updatedAt: new Date().toISOString(), events: [makeInvestigationEvent("STATUS", `Status changed to ${status.replace("_", " ").toLowerCase()}`), ...item.events] };
  });
  saveLocalInvestigations(investigations);
}

export function addLocalInvestigationNote(id: string, note: string) {
  const text = note.trim();
  if (!text) return;
  const investigations = getLocalInvestigations().map((item) => item.id === id
    ? { ...item, updatedAt: new Date().toISOString(), events: [makeInvestigationEvent("NOTE", text), ...item.events] }
    : item);
  saveLocalInvestigations(investigations);
}

export function linkLocalInvestigationArticle(id: string, article: Article, linked: boolean) {
  const investigations = getLocalInvestigations().map((item) => {
    if (item.id !== id) return item;
    if (item.articleIds.includes(article.id) === linked) return item;
    const text = linked ? `Article linked: ${article.title}` : `Article unlinked: ${article.title}`;
    return { ...item, articleIds: linked ? [...item.articleIds, article.id] : item.articleIds.filter((entry) => entry !== article.id),
      updatedAt: new Date().toISOString(), events: [makeInvestigationEvent(linked ? "ARTICLE_LINKED" : "ARTICLE_UNLINKED", text), ...item.events] };
  });
  saveLocalInvestigations(investigations);
}

export function linkLocalInvestigationIntel(id: string, record: IntelRecord, linked: boolean) {
  const investigations = getLocalInvestigations().map((item) => {
    if (item.id !== id) return item;
    if (item.intelRecordIds.includes(record.id) === linked) return item;
    const text = linked ? `Indicator linked: ${record.type} ${record.value}` : `Indicator unlinked: ${record.type} ${record.value}`;
    return { ...item, intelRecordIds: linked ? [...item.intelRecordIds, record.id] : item.intelRecordIds.filter((entry) => entry !== record.id),
      updatedAt: new Date().toISOString(), events: [makeInvestigationEvent(linked ? "INDICATOR_LINKED" : "INDICATOR_UNLINKED", text), ...item.events] };
  });
  saveLocalInvestigations(investigations);
}

const BACKUP_FORMAT = "vuln-radar-browser-backup";

export async function createBrowserBackup() {
  return {
    format: BACKUP_FORMAT,
    version: 1,
    exportedAt: new Date().toISOString(),
    feeds: readJson<Feed[]>(FEEDS_KEY, []),
    articles: await readStoredArticles(),
    statuses: readJson<Record<string, ArticleStatus>>(STATUS_KEY, {}),
    hidden: readJson<Record<string, number>>(HIDDEN_KEY, {}),
    keywords: getLocalKeywords(),
    intelligence: await getLocalIntelRecords(),
    investigations: getLocalInvestigations(),
  };
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function mergeById<T extends { id: string }>(current: T[], incoming: unknown, isValid: (value: unknown) => value is T): T[] {
  if (!Array.isArray(incoming)) return current;
  const merged = new Map(current.map((item) => [item.id, item]));
  for (const item of incoming) if (isValid(item)) merged.set(item.id, item);
  return [...merged.values()];
}

export async function importBrowserBackup(raw: unknown) {
  if (!isObject(raw) || raw.format !== BACKUP_FORMAT || raw.version !== 1) {
    throw new Error("This file is not a supported Vuln Radar browser backup.");
  }

  const isFeed = (value: unknown): value is Feed => isObject(value)
    && typeof value.id === "string" && typeof value.name === "string" && typeof value.url === "string";
  const isArticle = (value: unknown): value is Article => isObject(value)
    && typeof value.id === "string" && typeof value.title === "string" && typeof value.url === "string"
    && typeof value.source === "string" && typeof value.fetchedAt === "string";
  const isKeyword = (value: unknown): value is Keyword => isObject(value)
    && typeof value.id === "string" && typeof value.text === "string"
    && typeof value.colorClass === "string" && typeof value.isActive === "boolean";
  const isIntelRecord = (value: unknown): value is IntelRecord => isObject(value)
    && typeof value.id === "string" && typeof value.articleId === "string"
    && typeof value.articleTitle === "string" && typeof value.articleUrl === "string"
    && typeof value.source === "string" && typeof value.type === "string"
    && typeof value.value === "string" && typeof value.confidence === "number"
    && typeof value.note === "string" && typeof value.firstSeenAt === "string"
    && typeof value.updatedAt === "string"
    && (value.assessment === undefined || ["UNREVIEWED", "SUSPICIOUS", "MALICIOUS", "BENIGN"].includes(String(value.assessment)));
  const isInvestigation = (value: unknown): value is Investigation => isObject(value)
    && typeof value.id === "string" && typeof value.title === "string"
    && typeof value.description === "string" && ["OPEN", "IN_PROGRESS", "CLOSED"].includes(String(value.status))
    && Array.isArray(value.articleIds) && value.articleIds.every((id) => typeof id === "string")
    && Array.isArray(value.intelRecordIds) && value.intelRecordIds.every((id) => typeof id === "string")
    && Array.isArray(value.events) && value.events.every((event) => isObject(event) && typeof event.id === "string" && typeof event.text === "string" && typeof event.createdAt === "string")
    && typeof value.createdAt === "string" && typeof value.updatedAt === "string";

  const currentFeeds = getLocalFeeds();
  const currentArticles = await readStoredArticles();
  const currentKeywords = getLocalKeywords();
  const currentIntel = await getLocalIntelRecords();
  const currentInvestigations = getLocalInvestigations();
  const feeds = mergeById(currentFeeds, raw.feeds, isFeed);
  const articles = mergeById(currentArticles, raw.articles, isArticle)
    .sort((a, b) => new Date(b.publishedAt ?? b.fetchedAt).getTime() - new Date(a.publishedAt ?? a.fetchedAt).getTime())
    .slice(0, getLocalArticleLimit());
  const keywords = mergeById(currentKeywords, raw.keywords, isKeyword);
  const intelligence = mergeById(currentIntel, raw.intelligence, isIntelRecord)
    .map((record) => ({ ...record, assessment: record.assessment ?? "UNREVIEWED" }));
  const investigations = mergeById(currentInvestigations, raw.investigations, isInvestigation);
  const importedStatuses = isObject(raw.statuses) ? raw.statuses as Record<string, ArticleStatus> : {};
  const importedHidden = isObject(raw.hidden) ? raw.hidden as Record<string, number> : {};

  saveLocalFeeds(feeds);
  await saveLocalArticles(articles);
  writeJson(STATUS_KEY, { ...readStatuses(), ...importedStatuses });
  writeJson(HIDDEN_KEY, { ...readHidden(), ...importedHidden });
  saveLocalKeywords(keywords);
  await saveLocalIntelRecords(intelligence);
  saveLocalInvestigations(investigations);
  return { feeds: feeds.length, articles: articles.length, keywords: keywords.length, intelligence: intelligence.length, investigations: investigations.length };
}
