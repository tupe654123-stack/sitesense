import "dotenv/config";
import * as fs from "fs";
import * as path from "path";
import { runOrchestrator } from "./src/orchestrator";
import { mergeReports } from "./src/report/merger";
import { UnifiedReport } from "./src/report/types";
import { resetProgress } from "./src/report/progress";
import { buildFixPrompt, fixPromptFileName } from "./src/report/fix-prompt";

export interface RunResult {
  unified: UnifiedReport;
  reportPath: string;
  /** קובץ ה-Markdown עם פרומט התיקון לאתר שנבדק, נוצר בסוף כל הרצה. */
  fixPromptPath: string;
  /** תוכן פרומט התיקון כמחרוזת - כדי שצרכנים (כמו server.ts) יוכלו להציג/להעביר אותו בלי לקרוא מהדיסק. */
  fixPrompt: string;
  screenshotDir: string;
}

/**
 * מריץ את כל השרשרת (אורקסטרטור + איחוד דוחות) בשביל URL נתון ושומר את
 * התוצאה לדיסק, בלי לגעת בפלט לקונסול - זה מאפשר לקרוא לפונקציה הזו גם
 * מ-CLI (main() למטה) וגם משרת HTTP (server.ts).
 */
export async function runQaAgentSwarm(targetUrl: string): Promise<RunResult> {
  new URL(targetUrl); // זורק אם ה-URL לא תקין

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error("חסר GEMINI_API_KEY בקובץ .env");
  }

  resetProgress();

  const runId = new Date().toISOString().replace(/[:.]/g, "-");
  const outputDir = path.join(__dirname, "output", runId);
  const screenshotDir = path.join(outputDir, "screenshots");
  fs.mkdirSync(screenshotDir, { recursive: true });

  const agentReports = await runOrchestrator({
    targetUrl,
    apiKey,
    screenshotDir,
    headless: false,
  });

  const unified = await mergeReports(agentReports, targetUrl, apiKey);

  const reportPath = path.join(outputDir, "unified-report.json");
  fs.writeFileSync(reportPath, JSON.stringify(unified, null, 2), "utf-8");

  const fixPrompt = buildFixPrompt(unified);
  const fixPromptPath = path.join(outputDir, fixPromptFileName(targetUrl));
  fs.writeFileSync(fixPromptPath, fixPrompt, "utf-8");

  return { unified, reportPath, fixPromptPath, fixPrompt, screenshotDir };
}

async function main() {
  const targetUrl = process.argv[2];

  if (!targetUrl) {
    console.error("שימוש: npm start -- <url>");
    console.error("דוגמה: npm start -- https://example.com");
    process.exit(1);
  }

  try {
    new URL(targetUrl);
  } catch {
    console.error(`כתובת URL לא תקינה: ${targetUrl}`);
    process.exit(1);
  }

  console.log(`\nSiteSense - בודק את ${targetUrl} עם 4 סוכני QA סינתטיים במקביל...\n`);

  const { unified, reportPath, fixPromptPath, screenshotDir } = await runQaAgentSwarm(targetUrl);

  for (const report of unified.agentReports) {
    const status = report.error ? `נכשל (${report.error})` : `${report.findings.length} ממצאים`;
    console.log(`  - ${report.personaLabel}: ${status}`);
  }

  console.log("=".repeat(60));
  console.log(`ציון כולל: ${unified.overallScore}/100`);
  console.log("=".repeat(60));
  console.log(unified.executiveSummary);
  console.log(`\nממצאים חמורים ביותר (${unified.topIssues.length}):`);
  for (const issue of unified.topIssues) {
    console.log(`  [${issue.severity}] ${issue.category}: ${issue.description}`);
  }
  console.log(`\nהדוח המלא נשמר ב: ${reportPath}`);
  console.log(`פרומט התיקון לאתר נשמר ב: ${fixPromptPath}`);
  console.log(`צילומי מסך נשמרו ב: ${screenshotDir}`);
}

if (require.main === module) {
  main().catch((err) => {
    console.error("שגיאה בלתי צפויה:", err);
    process.exit(1);
  });
}
