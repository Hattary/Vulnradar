export type IntelType = "CVE" | "IPv4" | "Domain" | "URL" | "MD5" | "SHA-1" | "SHA-256";
export type IntelAssessment = "UNREVIEWED" | "SUSPICIOUS" | "MALICIOUS" | "BENIGN";
export type IntelBackfillStatus = "NOT_STARTED" | "RUNNING" | "PAUSED" | "COMPLETED" | "FAILED";

export type IntelRecord = {
  id: string;
  articleId: string;
  articleTitle: string;
  articleUrl: string;
  source: string;
  type: IntelType;
  value: string;
  indicatorId?: string;
  canonicalValue?: string;
  autoExtracted?: boolean;
  confidence: number;
  assessment: IntelAssessment;
  note: string;
  firstSeenAt: string;
  updatedAt: string;
};

export type IntelRecordInput = Pick<IntelRecord, "type" | "value" | "confidence" | "note"> & { assessment?: IntelAssessment };

export type IntelBackfillRun = {
  status: IntelBackfillStatus;
  startedAt: string | null;
  updatedAt: string;
  completedAt: string | null;
  totalArticles: number;
  processedArticles: number;
  createdIndicators: number;
  createdSightings: number;
  removedSightings: number;
  lastArticleId: string | null;
  errorMessage: string | null;
};
