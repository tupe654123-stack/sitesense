export type Severity = "critical" | "high" | "medium" | "low" | "info";

export interface Finding {
  severity: Severity;
  category: string;
  description: string;
  screenshotPath?: string;
  pageUrl?: string;
}

export type PersonaId = "impatient" | "accessibility" | "aggressive" | "confused";

export interface AgentReport {
  persona: PersonaId;
  personaLabel: string;
  targetUrl: string;
  findings: Finding[];
  narrative: string;
  startedAt: string;
  finishedAt: string;
  error?: string;
}

export interface UnifiedReport {
  targetUrl: string;
  overallScore: number;
  executiveSummary: string;
  topIssues: Finding[];
  agentReports: AgentReport[];
  generatedAt: string;
}
