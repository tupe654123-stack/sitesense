import { FunctionDeclaration, Tool, Type } from "@google/genai";
import { Page } from "playwright";
import * as path from "path";

/**
 * הגדרות הכלים בפורמט functionDeclarations של Gemini.
 * זהו החוזה שנשלח למודל - הוא רואה רק את השמות, התיאורים והפרמטרים,
 * ומחליט על סמך זה מתי ואיך לקרוא לכל פונקציה.
 */
const navigateDeclaration: FunctionDeclaration = {
  name: "navigate",
  description: "נווט לכתובת URL נתונה בדפדפן וחכה שהדף ייטען.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      url: {
        type: Type.STRING,
        description: "כתובת ה-URL המלאה לנווט אליה, כולל https://",
      },
    },
    required: ["url"],
  },
};

const clickDeclaration: FunctionDeclaration = {
  name: "click",
  description:
    "לחץ על אלמנט בדף לפי CSS selector. השתמש בזה כדי ללחוץ על כפתורים, קישורים, ואלמנטים אינטראקטיביים אחרים.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      selector: {
        type: Type.STRING,
        description: "CSS selector של האלמנט ללחיצה, למשל 'button#submit' או 'a.nav-link'",
      },
    },
    required: ["selector"],
  },
};

const fillDeclaration: FunctionDeclaration = {
  name: "fill",
  description: "מלא שדה טופס (input/textarea) בטקסט נתון, לפי CSS selector.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      selector: {
        type: Type.STRING,
        description: "CSS selector של שדה הקלט, למשל 'input[name=email]'",
      },
      text: {
        type: Type.STRING,
        description: "הטקסט להזין לתוך השדה",
      },
    },
    required: ["selector", "text"],
  },
};

const screenshotDeclaration: FunctionDeclaration = {
  name: "screenshot",
  description:
    "צלם צילום מסך של מצב הדף הנוכחי ושמור אותו לדיסק. השתמש בזה כדי לתעד ממצא ויזואלי.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      label: {
        type: Type.STRING,
        description: "שם קצר ותיאורי לצילום המסך, למשל 'broken-layout-mobile'",
      },
    },
    required: ["label"],
  },
};

const getTextDeclaration: FunctionDeclaration = {
  name: "get_text",
  description:
    "החזר את הטקסט הגלוי בדף, או בתוך אלמנט ספציפי אם ניתן selector. שימושי לבדיקת תוכן, שגיאות, או טקסט נגישות.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      selector: {
        type: Type.STRING,
        description: "CSS selector אופציונלי. אם לא סופק, יוחזר הטקסט של כל ה-body.",
      },
    },
    required: [],
  },
};

export const browserToolDeclarations: Tool = {
  functionDeclarations: [
    navigateDeclaration,
    clickDeclaration,
    fillDeclaration,
    screenshotDeclaration,
    getTextDeclaration,
  ],
};

export interface ToolExecutionResult {
  ok: boolean;
  data?: unknown;
  error?: string;
  screenshotPath?: string;
}

/**
 * בונה את מפת המימושים בפועל של הכלים, קשורים ל-Page ספציפי של Playwright.
 * כל פונקציה עוטפת try/catch משלה כדי שכישלון בפעולה בודדת (selector לא נמצא וכו')
 * יוחזר כתשובה מובנית למודל ולא יפיל את כל לולאת ה-function-calling.
 */
export function createToolExecutor(page: Page, screenshotDir: string, agentLabel: string) {
  let screenshotCounter = 0;

  const handlers: Record<string, (args: any) => Promise<ToolExecutionResult>> = {
    async navigate({ url }: { url: string }) {
      try {
        await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30000 });
        return { ok: true, data: { finalUrl: page.url() } };
      } catch (err) {
        return { ok: false, error: (err as Error).message };
      }
    },

    async click({ selector }: { selector: string }) {
      try {
        await page.locator(selector).first().click({ timeout: 5000 });
        return { ok: true, data: { clicked: selector } };
      } catch (err) {
        return { ok: false, error: (err as Error).message };
      }
    },

    async fill({ selector, text }: { selector: string; text: string }) {
      try {
        await page.locator(selector).first().fill(text, { timeout: 5000 });
        return { ok: true, data: { filled: selector } };
      } catch (err) {
        return { ok: false, error: (err as Error).message };
      }
    },

    async screenshot({ label }: { label?: string }) {
      try {
        screenshotCounter += 1;
        const safeLabel = (label ?? "shot").replace(/[^a-z0-9-_]/gi, "-");
        const fileName = `${agentLabel}-${screenshotCounter}-${safeLabel}.png`;
        const filePath = path.join(screenshotDir, fileName);
        await page.screenshot({ path: filePath });
        return { ok: true, data: { saved: fileName }, screenshotPath: filePath };
      } catch (err) {
        return { ok: false, error: (err as Error).message };
      }
    },

    async get_text({ selector }: { selector?: string }) {
      try {
        const target = selector ? page.locator(selector).first() : page.locator("body");
        const text = await target.innerText({ timeout: 5000 });
        return { ok: true, data: { text: text.slice(0, 4000) } };
      } catch (err) {
        return { ok: false, error: (err as Error).message };
      }
    },
  };

  return async function execute(name: string, args: unknown): Promise<ToolExecutionResult> {
    const handler = handlers[name];
    if (!handler) {
      return { ok: false, error: `Unknown tool: ${name}` };
    }
    return handler(args);
  };
}
