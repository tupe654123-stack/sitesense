import {
  Chat,
  FunctionCallingConfigMode,
  FunctionDeclaration,
  GenerateContentResponse,
  GoogleGenAI,
  Part,
  SendMessageParameters,
  Tool,
  Type,
} from "@google/genai";
import { Browser, chromium } from "playwright";
import { browserToolDeclarations, createToolExecutor } from "../tools/browser-tools";
import { AgentReport, Finding, PersonaId, Severity } from "../report/types";
import { pushProgress } from "../report/progress";

export const MODEL_NAME = "gemini-3.1-flash-lite";
const MAX_TURNS = 15;
const MAX_RATE_LIMIT_RETRIES = 5;

/**
 * הטיר החינמי של Gemini API מגביל בקשות לדקה (5-15 תלוי במודל). כשארבעה
 * סוכנים פותחים שיחה במקביל הם בקלות חוצים את המכסה הזו, ומקבלים 429
 * (RESOURCE_EXHAUSTED). גוגל מחזירה בהודעת השגיאה כמה שניות לחכות
 * (retryDelay) - אנחנו קוראים את זה ומנסים שוב, במקום להיכשל מיד.
 */
async function sendMessageWithRetry(chat: Chat, params: SendMessageParameters): Promise<GenerateContentResponse> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await chat.sendMessage(params);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const isTransient =
        message.includes("RESOURCE_EXHAUSTED") ||
        message.includes('"code":429') ||
        message.includes("UNAVAILABLE") ||
        message.includes('"code":503');
      if (!isTransient || attempt >= MAX_RATE_LIMIT_RETRIES) {
        throw err;
      }
      const retryDelayMatch = message.match(/"retryDelay":"(\d+(?:\.\d+)?)s"/);
      const waitSeconds = retryDelayMatch ? parseFloat(retryDelayMatch[1]) + 1 : 5 * (attempt + 1);
      await new Promise((resolve) => setTimeout(resolve, waitSeconds * 1000));
    }
  }
}

export interface PersonaConfig {
  id: PersonaId;
  label: string;
  systemInstruction: string;
}

export interface AgentRunOptions {
  persona: PersonaConfig;
  targetUrl: string;
  apiKey: string;
  screenshotDir: string;
  headless?: boolean;
}

/**
 * מתרגם קריאת כלי דפדפן בודדת להודעת "מה קורה עכשיו" בעברית, לצורך פיד
 * ההתקדמות החי בממשק. זה דיווח בלבד - לא משפיע על אף החלטה של הסוכן.
 */
function describeToolCall(name: string, args: unknown): string {
  const a = (args ?? {}) as Record<string, unknown>;
  switch (name) {
    case "navigate":
      return `מנווט אל ${a.url ?? ""}`;
    case "click":
      return `לוחץ על ${a.selector ?? ""}`;
    case "fill":
      return `ממלא שדה ${a.selector ?? ""}`;
    case "screenshot":
      return "מצלם מסך של הדף";
    case "get_text":
      return a.selector ? `בודק את הטקסט בתוך ${a.selector}` : "בודק את הטקסט בדף";
    default:
      return `מפעיל פעולה: ${name}`;
  }
}

/**
 * שני "כלי הפרוטוקול" של הסוכן - לא פעולות דפדפן, אלא הדרך שבה הסוכן
 * מדבר בחזרה איתנו: מדווח ממצא מובנה, ומכריז שסיים לבדוק.
 * הם מוגדרים כאן (ולא ב-browser-tools.ts) כי הם שייכים ללולאת הריצה
 * של הסוכן עצמו, לא לשכבת האינטראקציה עם הדף.
 */
const reportFindingDeclaration: FunctionDeclaration = {
  name: "report_finding",
  description:
    "דווח על בעיה או ממצא שזיהית באתר, בהתאם לאופי הבדיקה הספציפי שלך. קרא לפונקציה הזו בכל פעם שאתה מזהה בעיה, לא רק בסוף.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      severity: {
        type: Type.STRING,
        format: "enum",
        enum: ["critical", "high", "medium", "low", "info"],
        description: "חומרת הממצא",
      },
      category: {
        type: Type.STRING,
        description: "קטגוריה קצרה, למשל 'נגישות', 'ביצועים', 'UX', 'שגיאת טופס'",
      },
      description: {
        type: Type.STRING,
        description: "תיאור מדויק וקונקרטי של הבעיה, מה קרה ולמה זו בעיה",
      },
    },
    required: ["severity", "category", "description"],
  },
};

const finishTestingDeclaration: FunctionDeclaration = {
  name: "finish_testing",
  description: "קרא לפונקציה הזו כשסיימת לחקור את האתר ואין לך עוד מה לבדוק.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      summary: {
        type: Type.STRING,
        description: "סיכום קצר (2-4 משפטים) של הבדיקה שביצעת מנקודת המבט של האישיות שלך",
      },
    },
    required: ["summary"],
  },
};

const agentProtocolTools: Tool = {
  functionDeclarations: [reportFindingDeclaration, finishTestingDeclaration],
};

/**
 * מחלקת הבסיס: פותחת דפדפן Playwright, מריצה לולאת שיחה עם Gemini שבה
 * המודל יכול לקרוא לכלי דפדפן (navigate/click/fill/screenshot/get_text)
 * ולכלי הדיווח (report_finding/finish_testing), עד שהוא מכריז שסיים
 * או שמגיעים למספר תורות מקסימלי.
 *
 * כל אישיות (persona) משתמשת באותה מחלקה בדיוק - ההבדל היחיד הוא
 * ה-systemInstruction שמוזרם אליה, מה שהופך את התוספת של אישיות חדשה
 * בעתיד לשינוי בקובץ personas.ts בלבד, בלי לגעת בלוגיקה כאן.
 */
export class BaseAgent {
  constructor(private readonly options: AgentRunOptions) {}

  async run(): Promise<AgentReport> {
    const { persona, targetUrl } = this.options;
    const startedAt = new Date().toISOString();
    const findings: Finding[] = [];
    let lastScreenshotPath: string | undefined;
    let browser: Browser | undefined;

    try {
      pushProgress({ persona: persona.id, personaLabel: persona.label, message: "מתחיל לבדוק את האתר" });

      browser = await chromium.launch({ headless: this.options.headless ?? true });
      const page = await browser.newPage();
      const executeTool = createToolExecutor(page, this.options.screenshotDir, persona.id);

      const genAI = new GoogleGenAI({ apiKey: this.options.apiKey });
      const chat = genAI.chats.create({
        model: MODEL_NAME,
        config: {
          systemInstruction: persona.systemInstruction,
          tools: [browserToolDeclarations, agentProtocolTools],
          toolConfig: {
            functionCallingConfig: { mode: FunctionCallingConfigMode.AUTO },
          },
        },
      });

      let apiResponse = await sendMessageWithRetry(chat, {
        message:
          `בדוק את האתר בכתובת ${targetUrl}. התחל בקריאה ל-navigate כדי לפתוח אותו, ` +
          `ואז חקור אותו בהתאם לאופי הבדיקה שלך. דווח על ממצאים תוך כדי הבדיקה עם ` +
          `report_finding, ובסיום קרא ל-finish_testing.`,
      });

      let finished = false;
      let turn = 0;

      while (turn < MAX_TURNS && !finished) {
        turn += 1;
        const calls = apiResponse.functionCalls;
        if (!calls || calls.length === 0) break;

        const responseParts: Part[] = [];

        for (const call of calls) {
          const callName = call.name ?? "";

          if (callName === "report_finding") {
            const args = call.args as unknown as {
              severity: Severity;
              category: string;
              description: string;
            };
            findings.push({
              severity: args.severity,
              category: args.category,
              description: args.description,
              pageUrl: page.url(),
              screenshotPath: lastScreenshotPath,
            });
            lastScreenshotPath = undefined;
            pushProgress({
              persona: persona.id,
              personaLabel: persona.label,
              message: `מדווח ממצא: ${args.description}`,
            });
            responseParts.push({ functionResponse: { name: callName, response: { ok: true } } });
            continue;
          }

          if (callName === "finish_testing") {
            finished = true;
            pushProgress({ persona: persona.id, personaLabel: persona.label, message: "מסיים את הבדיקה" });
            responseParts.push({ functionResponse: { name: callName, response: { ok: true } } });
            continue;
          }

          pushProgress({
            persona: persona.id,
            personaLabel: persona.label,
            message: describeToolCall(callName, call.args),
          });
          const result = await executeTool(callName, call.args);
          if (result.screenshotPath) {
            lastScreenshotPath = result.screenshotPath;
          }
          responseParts.push({
            functionResponse: { name: callName, response: result as unknown as Record<string, unknown> },
          });
        }

        if (finished) break;
        apiResponse = await sendMessageWithRetry(chat, { message: responseParts });
      }

      return {
        persona: persona.id,
        personaLabel: persona.label,
        targetUrl,
        findings,
        narrative: apiResponse.text ?? "",
        startedAt,
        finishedAt: new Date().toISOString(),
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      pushProgress({ persona: persona.id, personaLabel: persona.label, message: `נכשל: ${message}` });
      return {
        persona: persona.id,
        personaLabel: persona.label,
        targetUrl,
        findings,
        narrative: "",
        startedAt,
        finishedAt: new Date().toISOString(),
        error: message,
      };
    } finally {
      if (browser) {
        await browser.close();
      }
    }
  }
}
