import { FunctionCallingConfigMode, FunctionDeclaration, GoogleGenAI, Type, Tool } from "@google/genai";
import { AgentReport, Finding, UnifiedReport } from "./types";

const MERGER_MODEL_NAME = "gemini-3.1-flash-lite";

const severityWeight: Record<Finding["severity"], number> = {
  critical: 25,
  high: 12,
  medium: 5,
  low: 2,
  info: 0,
};

/**
 * ציון בסיסי דטרמיניסטי (0-100), לפני שהמודל מסכם - מתחילים מ-100 ומורידים
 * נקודות לפי חומרת כל ממצא. זה נשאר יציב ובר-חזרה גם אם הסיכום המילולי
 * של המודל משתנה בין ריצות, ומשמש רציף (fallback) אם קריאת ה-Gemini
 * לסיכום נכשלת.
 */
function computeBaseScore(allFindings: Finding[]): number {
  const penalty = allFindings.reduce((sum, f) => sum + severityWeight[f.severity], 0);
  return Math.max(0, Math.min(100, 100 - penalty));
}

const summarizeDeclaration: FunctionDeclaration = {
  name: "submit_unified_summary",
  description: "הגש את הסיכום המאוחד הסופי של כל דוחות הבדיקה.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      overallScore: {
        type: Type.INTEGER,
        description: "ציון כולל 0-100 לאיכות ה-UX/QA של האתר, לוקח בחשבון את חומרת ומספר הממצאים",
      },
      executiveSummary: {
        type: Type.STRING,
        description: "סיכום מנהלים של 3-5 משפטים על מצב האתר, בעברית",
      },
    },
    required: ["overallScore", "executiveSummary"],
  },
};

const summarizerTool: Tool = { functionDeclarations: [summarizeDeclaration] };

/**
 * מקבל את דוחות כל הסוכנים, ומייצר UnifiedReport אחד: ציון כולל, סיכום
 * מנהלים, ורשימת "הממצאים החמורים ביותר" ממוינת. קריאה נוספת ל-Gemini
 * מנוסחת את הסיכום המילולי; הציון עצמו משולב מהערכת המודל וממשקל
 * דטרמיניסטי כדי שלא "יקפוץ" סתם בין ריצות.
 */
export async function mergeReports(
  agentReports: AgentReport[],
  targetUrl: string,
  apiKey: string
): Promise<UnifiedReport> {
  const allFindings = agentReports.flatMap((r) => r.findings);
  const baseScore = computeBaseScore(allFindings);

  const topIssues = [...allFindings]
    .sort((a, b) => severityWeight[b.severity] - severityWeight[a.severity])
    .slice(0, 10);

  const fallback: UnifiedReport = {
    targetUrl,
    overallScore: baseScore,
    executiveSummary: buildFallbackSummary(agentReports, allFindings.length),
    topIssues,
    agentReports,
    generatedAt: new Date().toISOString(),
  };

  try {
    const genAI = new GoogleGenAI({ apiKey });
    const prompt = buildMergerPrompt(agentReports, baseScore);

    const result = await genAI.models.generateContent({
      model: MERGER_MODEL_NAME,
      contents: prompt,
      config: {
        tools: [summarizerTool],
        toolConfig: { functionCallingConfig: { mode: FunctionCallingConfigMode.ANY } },
      },
    });

    const call = result.functionCalls?.[0];

    if (!call || call.name !== "submit_unified_summary") {
      return fallback;
    }

    const args = call.args as unknown as { overallScore: number; executiveSummary: string };
    const blendedScore = Math.round((args.overallScore + baseScore) / 2);

    return {
      targetUrl,
      overallScore: Math.max(0, Math.min(100, blendedScore)),
      executiveSummary: args.executiveSummary,
      topIssues,
      agentReports,
      generatedAt: new Date().toISOString(),
    };
  } catch {
    return fallback;
  }
}

function buildMergerPrompt(agentReports: AgentReport[], baseScore: number): string {
  const sections = agentReports.map((r) => {
    const status = r.error ? `נכשל: ${r.error}` : "הושלם בהצלחה";
    const findingsText = r.findings
      .map((f) => `- [${f.severity}] (${f.category}) ${f.description}`)
      .join("\n") || "לא נמצאו ממצאים";
    return `### ${r.personaLabel} (${status})\nסיכום הסוכן: ${r.narrative || "אין"}\nממצאים:\n${findingsText}`;
  });

  return (
    "אתה מומחה QA שמסכם דוחות בדיקה סינתטית מארבעה סוכני AI שבדקו את אותו אתר, " +
    "כל אחד עם אישיות בדיקה שונה. הנה הדוחות שלהם:\n\n" +
    sections.join("\n\n") +
    `\n\nציון בסיסי שחושב אוטומטית לפי חומרת הממצאים: ${baseScore}/100. ` +
    "קרא ל-submit_unified_summary עם ציון כולל (0-100, יכול להיות קרוב לציון הבסיסי אך " +
    "לא חייב להיות זהה לו אם יש שיקולים נוספים) וסיכום מנהלים בעברית."
  );
}

function buildFallbackSummary(agentReports: AgentReport[], findingsCount: number): string {
  const failed = agentReports.filter((r) => r.error).length;
  const failedNote = failed > 0 ? ` (${failed} מתוך ${agentReports.length} סוכנים נכשלו בריצה)` : "";
  return `נאספו ${findingsCount} ממצאים מ-${agentReports.length} סוכני בדיקה${failedNote}. ` +
    "לא ניתן היה לייצר סיכום מילולי מפורט (שגיאה בקריאה ל-Gemini) - עיין בדוחות המפורטים למטה.";
}
