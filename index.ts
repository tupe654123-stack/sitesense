import "dotenv/config";
import * as fs from "fs";
import * as path from "path";
import { runOrchestrator } from "./src/orchestrator";
import { mergeReports } from "./src/report/merger";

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

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    console.error("חסר GEMINI_API_KEY בקובץ .env");
    process.exit(1);
  }

  const runId = new Date().toISOString().replace(/[:.]/g, "-");
  const outputDir = path.join(__dirname, "output", runId);
  const screenshotDir = path.join(outputDir, "screenshots");
  fs.mkdirSync(screenshotDir, { recursive: true });

  console.log(`\nSiteSense - בודק את ${targetUrl} עם 4 סוכני QA סינתטיים במקביל...\n`);

  const agentReports = await runOrchestrator({
    targetUrl,
    apiKey,
    screenshotDir,
    headless: false,
  });

  for (const report of agentReports) {
    const status = report.error ? `נכשל (${report.error})` : `${report.findings.length} ממצאים`;
    console.log(`  - ${report.personaLabel}: ${status}`);
  }

  console.log("\nמאחד דוחות...\n");
  const unified = await mergeReports(agentReports, targetUrl, apiKey);

  const reportPath = path.join(outputDir, "unified-report.json");
  fs.writeFileSync(reportPath, JSON.stringify(unified, null, 2), "utf-8");

  console.log("=".repeat(60));
  console.log(`ציון כולל: ${unified.overallScore}/100`);
  console.log("=".repeat(60));
  console.log(unified.executiveSummary);
  console.log(`\nממצאים חמורים ביותר (${unified.topIssues.length}):`);
  for (const issue of unified.topIssues) {
    console.log(`  [${issue.severity}] ${issue.category}: ${issue.description}`);
  }
  console.log(`\nהדוח המלא נשמר ב: ${reportPath}`);
  console.log(`צילומי מסך נשמרו ב: ${screenshotDir}`);
}

main().catch((err) => {
  console.error("שגיאה בלתי צפויה:", err);
  process.exit(1);
});
