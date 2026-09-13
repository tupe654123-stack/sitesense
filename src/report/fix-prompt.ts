import * as path from "path";
import { AgentReport, Finding, Severity, UnifiedReport } from "./types";

/** סדר תצוגה של הממצאים בפרומט - מהחמור לפחות חמור. */
const SEVERITY_ORDER: Severity[] = ["critical", "high", "medium", "low", "info"];

const SEVERITY_LABEL: Record<Severity, string> = {
  critical: "קריטי",
  high: "גבוה",
  medium: "בינוני",
  low: "נמוך",
  info: "מידע",
};

/** ממצא יחיד יחד עם האישיות שגילתה אותו - נדרש כדי לתת הקשר בפרומט התיקון. */
interface AttributedFinding extends Finding {
  personaLabel: string;
}

/**
 * הופך URL לשם קובץ בטוח: "https://example.com/shop" -> "example-com-shop".
 * משמש כדי שהקובץ שנוצר בסוף הריצה יזוהה מיידית עם האתר שנבדק.
 */
export function slugifyUrl(targetUrl: string): string {
  let raw = targetUrl;

  try {
    const parsed = new URL(targetUrl);
    raw = `${parsed.hostname}${parsed.pathname}`;
  } catch {
    // URL לא תקין - נשענים על המחרוזת הגולמית, ה-slug עדיין יהיה בטוח לשם קובץ
  }

  const slug = raw
    .toLowerCase()
    .replace(/^www\./, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

  return slug || "site";
}

/** שם הקובץ שנכתב בסוף כל הרצה, למשל: fix-prompt-example-com.md */
export function fixPromptFileName(targetUrl: string): string {
  return `fix-prompt-${slugifyUrl(targetUrl)}.md`;
}

function collectAttributedFindings(agentReports: AgentReport[]): AttributedFinding[] {
  const findings = agentReports.flatMap((report) =>
    report.findings.map((finding) => ({ ...finding, personaLabel: report.personaLabel }))
  );

  return [...findings].sort(
    (a, b) => SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity)
  );
}

/** צילומי המסך נשמרים תמיד תחת <תיקיית הריצה>/screenshots/ - מציגים נתיב יחסי. */
function relativeScreenshot(screenshotPath: string): string {
  return path.posix.join("screenshots", path.basename(screenshotPath));
}

function renderFinding(finding: AttributedFinding, index: number): string {
  const lines = [
    `### ${index}. [${SEVERITY_LABEL[finding.severity]}] ${finding.category}`,
    "",
    finding.description,
    "",
    `- זוהה על ידי: ${finding.personaLabel}`,
  ];

  if (finding.pageUrl) {
    lines.push(`- עמוד: ${finding.pageUrl}`);
  }

  if (finding.screenshotPath) {
    lines.push(`- צילום מסך: ${relativeScreenshot(finding.screenshotPath)}`);
  }

  return lines.join("\n");
}

function renderFailedAgents(agentReports: AgentReport[]): string {
  const failed = agentReports.filter((report) => report.error);

  if (failed.length === 0) {
    return "";
  }

  const rows = failed.map((report) => `- ${report.personaLabel}: ${report.error}`).join("\n");

  return [
    "## סייג על שלמות הבדיקה",
    "",
    `${failed.length} מתוך ${agentReports.length} הסוכנים לא סיימו את הריצה, ולכן ייתכנו בעיות נוספות שלא נתפסו:`,
    "",
    rows,
    "",
  ].join("\n");
}

/**
 * בונה פרומט תיקון מוכן-להדבקה עבור סוכן קוד (Claude Code / Cursor וכו'),
 * מתוך הדוח המאוחד של הריצה. הבנייה דטרמיניסטית לחלוטין - בלי קריאה נוספת
 * למודל - כך שהקובץ נוצר בסוף כל הרצה גם אם ה-API לא זמין, והתוכן שלו
 * תמיד תואם בדיוק לממצאים שנשמרו ב-unified-report.json.
 */
export function buildFixPrompt(unified: UnifiedReport): string {
  const findings = collectAttributedFindings(unified.agentReports);

  const header = [
    `# פרומט תיקון - ${unified.targetUrl}`,
    "",
    `> נוצר אוטומטית על ידי SiteSense בתאריך ${unified.generatedAt}.`,
    "> הדביקו את הקובץ הזה לסוכן קוד שעובד על הריפו של האתר.",
    "",
    "---",
    "",
    "אתה מפתח Frontend בכיר שאחראי על האתר המתואר למטה. ארבעה סוכני QA סינתטיים",
    "גלשו באתר בפועל, כל אחד עם אופי בדיקה שונה (חסר סבלנות, נגישות, תוקפני/קצוות,",
    "מבולבל), והפיקו את רשימת הממצאים הבאה. המשימה שלך היא לתקן אותם בקוד.",
    "",
    "## הקשר הריצה",
    "",
    `- כתובת שנבדקה: ${unified.targetUrl}`,
    `- ציון כולל שהתקבל: ${unified.overallScore}/100`,
    `- מספר ממצאים: ${findings.length}`,
    "",
    "## סיכום מנהלים",
    "",
    unified.executiveSummary || "לא נוצר סיכום מנהלים לריצה זו.",
    "",
  ].join("\n");

  const findingsSection =
    findings.length > 0
      ? [
          "## ממצאים לתיקון (לפי סדר חומרה)",
          "",
          findings.map((finding, i) => renderFinding(finding, i + 1)).join("\n\n"),
          "",
        ].join("\n")
      : [
          "## ממצאים לתיקון",
          "",
          "לא נמצאו ממצאים בריצה זו - אין מה לתקן על סמך הדוח הנוכחי.",
          "",
        ].join("\n");

  const instructions = [
    "## מה מצופה ממך",
    "",
    "1. אתר בקוד את הרכיב או העמוד שאליו מתייחס כל ממצא לפי התיאור וכתובת העמוד.",
    "2. טפל בממצאים לפי סדר החומרה - קודם קריטי וגבוה, אחר כך בינוני ונמוך.",
    "3. תקן את שורש הבעיה ולא רק את הסימפטום הוויזואלי שתואר.",
    "4. אל תשנה התנהגות שלא קשורה לממצאים, ואל תמחק תכונות קיימות.",
    "5. אם ממצא אינו מדויק או אינו ניתן לשחזור בקוד - ציין זאת במפורש במקום לנחש תיקון.",
    "6. בסיום, סכם אילו ממצאים תוקנו, אילו נדחו ומדוע.",
    "",
  ].join("\n");

  return [header, findingsSection, renderFailedAgents(unified.agentReports), instructions]
    .filter(Boolean)
    .join("\n");
}
