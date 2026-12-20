import type { Article } from "../types/article";
import type { IntelRecord, IntelType } from "../types/intel";

export type IntelCandidate = { type: IntelType; value: string; canonicalValue: string };

function validDomain(value: string) {
  return value.length <= 253 && value.split(".").length >= 2 && value.split(".").every((label) =>
    label.length > 0 && label.length <= 63 && /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i.test(label)
  );
}

export function normalizeIntel(type: IntelType, rawValue: string): IntelCandidate {
  const input = rawValue.trim();
  let value = input;
  let canonicalValue = input;
  if (type === "CVE") {
    if (!/^CVE-\d{4}-\d{4,}$/i.test(input)) throw new Error("Invalid CVE identifier.");
    value = input.toUpperCase(); canonicalValue = value;
  } else if (type === "IPv4") {
    const octets = input.split(".");
    if (octets.length !== 4 || octets.some((part) => !/^\d{1,3}$/.test(part) || Number(part) > 255)) throw new Error("Invalid IPv4 address.");
    value = octets.map(Number).join("."); canonicalValue = value;
  } else if (type === "Domain") {
    value = input.toLowerCase().replace(/\.$/, "");
    if (!validDomain(value)) throw new Error("Invalid domain name.");
    canonicalValue = value;
  } else if (type === "URL") {
    let parsed: URL;
    try { parsed = new URL(input); } catch { throw new Error("Invalid URL."); }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") throw new Error("URL must use HTTP or HTTPS.");
    parsed.hostname = parsed.hostname.toLowerCase(); parsed.hash = "";
    value = parsed.toString(); canonicalValue = value;
  } else {
    const length = type === "MD5" ? 32 : type === "SHA-1" ? 40 : 64;
    if (!new RegExp(`^[a-f\\d]{${length}}$`, "i").test(input)) throw new Error(`Invalid ${type} fingerprint.`);
    value = input.toLowerCase(); canonicalValue = value;
  }
  return { type, value, canonicalValue };
}

function isLikelyIpv4(text: string, value: string, start: number, end: number) {
  const octets = value.split(".").map(Number);
  if (octets.length !== 4 || octets.some((octet) => octet < 0 || octet > 255)) return false;
  const before = text.slice(Math.max(0, start - 48), start);
  const after = text.slice(end, end + 24);
  const versionContext = /\b(?:versions?|ver\.?|releases?|builds?|firmware|software|kernels?|drivers?|plugins?|packages?|revisions?|rev\.?|updates?|patch(?:es)?)\s*(?:number\s*)?(?:[:=#-]\s*)?$/i.test(before)
    || /(?:^|[\s(])v\s*$/i.test(before)
    || /^\s*(?:version|release|build|firmware|software)\b/i.test(after);
  if (versionContext) return false;
  const [first, second] = octets;
  const wellKnown = ["8.8.8.8", "8.8.4.4", "1.1.1.1", "1.0.0.1"].includes(value);
  const reserved = first === 10 || first === 127 || first === 192 && second === 168
    || first === 172 && second >= 16 && second <= 31 || first === 169 && second === 254;
  if (wellKnown || reserved) return true;
  const versionLike = octets[0] <= 30 && octets.slice(1).every((octet) => octet <= 99);
  const networkContext = /\b(?:ip(?:v4)?|address|host|server|c2|dns|gateway|router|firewall|source|destination)\s*(?:address)?\s*[:=#-]?\s*$/i.test(before)
    || /^\s*(?:\(|\[)?\s*(?:ip|ipv4|address|host|server|c2|dns)\b/i.test(after);
  return !versionLike || networkContext;
}

const COMMON_FILE_EXTENSIONS = new Set(["php", "url", "tpl", "html", "htm", "js", "mjs", "cjs", "css", "xml", "json", "txt", "conf", "config", "ini", "log", "bak", "old", "tmp", "temp", "sql", "db", "md", "pdf", "png", "jpg", "jpeg", "gif", "svg", "ico", "woff", "woff2", "ttf", "map", "exe", "dll", "so", "bin", "py", "rb", "java", "class", "asp", "aspx", "jsp", "sh", "bat", "ps1", "yml", "yaml", "csv", "doc", "docx", "zip", "tar", "gz", "7z"]);

export function extractIntelCandidates(article: Article): IntelCandidate[] {
  const text = `${article.title}\n${article.summary ?? ""}\n${article.tags.join(" ")}`;
  const candidates = new Map<string, IntelCandidate>();
  const add = (type: IntelType, rawValue: string) => {
    try {
      const candidate = normalizeIntel(type, rawValue);
      candidates.set(`${type}:${candidate.canonicalValue}`, candidate);
    } catch { /* Ignore text that resembles, but is not, a valid indicator. */ }
  };
  for (const value of text.match(/\bCVE-\d{4}-\d{4,}\b/gi) ?? []) add("CVE", value);
  for (const match of text.matchAll(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g)) {
    const value = match[0]; const start = match.index ?? 0;
    if (isLikelyIpv4(text, value, start, start + value.length)) add("IPv4", value);
  }
  for (const value of text.match(/\b[a-f\d]{64}\b/gi) ?? []) add("SHA-256", value);
  for (const value of text.match(/\b[a-f\d]{40}\b/gi) ?? []) add("SHA-1", value);
  for (const value of text.match(/\b[a-f\d]{32}\b/gi) ?? []) add("MD5", value);
  let articleHost = "";
  try { articleHost = new URL(article.url).hostname.toLowerCase(); } catch { /* Article URLs are validated by the feed parser. */ }
  for (const match of text.match(/\bhttps?:\/\/[^\s<>"']+/gi) ?? []) {
    const cleaned = match.replace(/[),.;\]}]+$/g, "");
    try { if (new URL(cleaned).hostname.toLowerCase() !== articleHost) add("URL", cleaned); } catch { /* Ignore malformed URLs. */ }
  }
  for (const domain of text.match(/\b(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}\b/gi) ?? []) {
    const normalized = domain.toLowerCase().replace(/\.$/, "");
    const labels = normalized.split(".");
    const extension = labels[labels.length - 1] ?? "";
    if (normalized !== articleHost && !normalized.endsWith(".example.com") && !COMMON_FILE_EXTENSIONS.has(extension)) add("Domain", normalized);
  }
  return [...candidates.values()];
}

function newStixId(type: string) {
  const uuid = typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (char) => {
      const random = Math.random() * 16 | 0;
      return (char === "x" ? random : (random & 0x3 | 0x8)).toString(16);
    });
  return `${type}--${uuid}`;
}

function stixLiteral(value: string) {
  return value.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
}

function makeIndicatorPattern(record: IntelRecord) {
  const value = stixLiteral(record.value);
  if (record.type === "IPv4") return `[ipv4-addr:value = '${value}']`;
  if (record.type === "Domain") return `[domain-name:value = '${value}']`;
  if (record.type === "URL") return `[url:value = '${value}']`;
  const hashType = record.type === "SHA-256" ? "SHA-256" : record.type;
  return `[file:hashes.'${hashType}' = '${value}']`;
}

export function createStixBundle(records: IntelRecord[]) {
  const now = new Date().toISOString();
  const identityId = newStixId("identity");
  const objects: Record<string, unknown>[] = [{
    type: "identity", spec_version: "2.1", id: identityId, created: now, modified: now,
    name: "Vuln Radar local analyst", identity_class: "organization",
  }];
  const objectRefsByArticle = new Map<string, { articleTitle: string; articleUrl: string; source: string; refs: string[]; date: string; notes: string[] }>();
  const grouped = new Map<string, IntelRecord[]>();

  for (const record of records) {
    const key = `${record.type}:${record.value.trim().toLowerCase()}`;
    grouped.set(key, [...(grouped.get(key) ?? []), record]);
  }

  for (const sightings of grouped.values()) {
    const representative = sightings[0];
    const created = sightings.map((record) => record.firstSeenAt || now).sort()[0];
    const modificationDates = sightings.map((record) => record.updatedAt || created).sort();
    const modified = modificationDates[modificationDates.length - 1] ?? created;
    const assessments = new Set(sightings.map((record) => record.assessment ?? "UNREVIEWED"));
    const assessment = assessments.size === 1 ? [...assessments][0] : "UNREVIEWED";
    const notes = [...new Set(sightings.map((record) => record.note.trim()).filter(Boolean))];
    const externalReferences = [...new Map(sightings.map((record) => [`${record.source}:${record.articleUrl}`, { source_name: record.source, url: record.articleUrl }])).values()];
    let object: Record<string, unknown>;
    if (representative.type === "CVE") {
      object = {
        type: "vulnerability", spec_version: "2.1", id: newStixId("vulnerability"),
        created, modified, name: representative.value,
        created_by_ref: identityId,
        ...(notes.length ? { description: notes.join("\n") } : {}),
        external_references: [
          { source_name: "CVE Program", external_id: representative.value, url: `https://www.cve.org/CVERecord?id=${encodeURIComponent(representative.value)}` },
          ...externalReferences,
        ],
      };
    } else {
      object = {
        type: "indicator", spec_version: "2.1", id: newStixId("indicator"),
        created, modified, name: `${representative.type}: ${representative.value}`,
        indicator_types: [assessment === "MALICIOUS" ? "malicious-activity"
          : assessment === "SUSPICIOUS" ? "suspicious-activity"
            : assessment === "BENIGN" ? "benign" : "unknown"],
        pattern: makeIndicatorPattern(representative), pattern_type: "stix",
        valid_from: created,
        confidence: Math.max(0, Math.min(100, Math.round(sightings.reduce((total, record) => total + record.confidence, 0) / sightings.length))),
        created_by_ref: identityId, labels: ["cti", representative.type.toLowerCase()],
        ...(notes.length ? { description: notes.join("\n") } : {}),
        external_references: externalReferences,
      };
    }
    objects.push(object);
    for (const record of sightings) {
      const group = objectRefsByArticle.get(record.articleId) ?? {
        articleTitle: record.articleTitle, articleUrl: record.articleUrl, source: record.source,
        refs: [], date: record.firstSeenAt || now, notes: [],
      };
      group.refs.push(object.id as string);
      if (record.note) group.notes.push(record.note);
      if ((record.firstSeenAt || now) < group.date) group.date = record.firstSeenAt || now;
      objectRefsByArticle.set(record.articleId, group);
    }
  }

  for (const group of objectRefsByArticle.values()) {
    const published = Number.isNaN(new Date(group.date).getTime()) ? now : group.date;
    objects.push({
      type: "report", spec_version: "2.1", id: newStixId("report"),
      created: now, modified: now, created_by_ref: identityId,
      name: group.articleTitle, description: group.notes.length ? [...new Set(group.notes)].join("\n") : `Source article from ${group.source}`,
      published, report_types: ["threat-report"], object_refs: [...new Set(group.refs)],
      external_references: [{ source_name: group.source, url: group.articleUrl }],
    });
  }
  return { type: "bundle", id: newStixId("bundle"), objects };
}
