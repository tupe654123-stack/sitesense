import * as fs from "fs";
import { BaseAgent } from "./agents/base-agent";
import { PERSONAS } from "./agents/personas";
import { AgentReport } from "./report/types";

export interface OrchestratorOptions {
  targetUrl: string;
  apiKey: string;
  screenshotDir: string;
  headless?: boolean;
}

/**
 * מפעיל את כל ארבעת הסוכנים (האישיות) במקביל על אותו URL, ומחזיר את כל
 * הדוחות שלהם - כולל אלו שנכשלו (AgentReport עם error) - אחרי שכולם סיימו.
 *
 * שימוש ב-Promise.allSettled ולא ב-Promise.all הוא כפל-בטוח: גם אם
 * BaseAgent.run() כבר תופס פנימית כל שגיאה ומחזיר AgentReport תקין
 * (ולא זורק exception), allSettled מוסיף שכבת הגנה נוספת כך שגם קריסה
 * בלתי-צפויה שכן "בורחת" מ-run() לא תפיל את הסוכנים האחרים.
 */
export async function runOrchestrator(options: OrchestratorOptions): Promise<AgentReport[]> {
  fs.mkdirSync(options.screenshotDir, { recursive: true });

  const personaConfigs = Object.values(PERSONAS);

  /**
   * טיר חינמי של Gemini API מגביל בקשות-לדקה על בסיס משותף לכל הבקשות
   * שמגיעות באותה שנייה. פיזור נקודת ההתחלה של כל סוכן בכמה שניות (במקום
   * שכולם ישלחו את ההודעה הראשונה בו-זמנית) מפחית משמעותית התנגשויות ב-429,
   * מבלי לוותר על ריצה במקביל בפועל - כל סוכן עדיין רץ באופן עצמאי לאחר
   * שהתחיל.
   */
  const STAGGER_MS = 3000;

  const settled = await Promise.allSettled(
    personaConfigs.map(async (persona, index) => {
      await new Promise((resolve) => setTimeout(resolve, index * STAGGER_MS));
      const agent = new BaseAgent({
        persona,
        targetUrl: options.targetUrl,
        apiKey: options.apiKey,
        screenshotDir: options.screenshotDir,
        headless: options.headless,
      });
      return agent.run();
    })
  );

  return settled.map((result, index) => {
    const persona = personaConfigs[index];
    if (result.status === "fulfilled") {
      return result.value;
    }
    const now = new Date().toISOString();
    return {
      persona: persona.id,
      personaLabel: persona.label,
      targetUrl: options.targetUrl,
      findings: [],
      narrative: "",
      startedAt: now,
      finishedAt: now,
      error: result.reason instanceof Error ? result.reason.message : String(result.reason),
    };
  });
}
