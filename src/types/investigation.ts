export type InvestigationStatus = "OPEN" | "IN_PROGRESS" | "CLOSED";
export type InvestigationEventType = "CREATED" | "NOTE" | "STATUS" | "ARTICLE_LINKED" | "ARTICLE_UNLINKED" | "INDICATOR_LINKED" | "INDICATOR_UNLINKED";

export type InvestigationEvent = {
  id: string;
  type: InvestigationEventType;
  text: string;
  createdAt: string;
};

export type Investigation = {
  id: string;
  title: string;
  description: string;
  status: InvestigationStatus;
  articleIds: string[];
  intelRecordIds: string[];
  events: InvestigationEvent[];
  createdAt: string;
  updatedAt: string;
};
