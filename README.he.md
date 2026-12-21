# SiteSense

בדיקת QA סינתטית מבוססת סוכני AI מרובי-אישיות.

**ריפו:** [github.com/tupe654123-stack/sitesense](https://github.com/tupe654123-stack/sitesense)

מדביקים כתובת URL, והמערכת מפעילה 4 סוכני AI במקביל - כל אחד עם "אישיות
בדיקה" שונה (חסר סבלנות, נגישות, תוקפני/קצוות, מבולבל). כל סוכן גולש
באתר בפועל דרך דפדפן אמיתי (Playwright), מזהה בעיות רלוונטיות לאופי שלו,
ומייצר דוח ממצאים. בסיום, שכבת איחוד מסכמת את כל הדוחות לדוח אחד עם ציון
כללי - כדי לתת למפתח משוב QA מהיר ורב-זוויתי לפני שחרור.

## חומרי הגשה

כל חומרי ההגשה (מסמך אפיון ודיאגרמות) נמצאים תחת
[`submission/`](./submission):

| קובץ | תיאור |
|---|---|
| [`submission/docs/SiteSense_Spec_v1.docx`](./submission/docs/SiteSense_Spec_v1.docx) | מסמך אפיון |
| [`submission/docs/system-diagram.svg`](./submission/docs/system-diagram.svg) | תרשים מערכת (ארכיטקטורה) |
| [`submission/docs/sequence-diagram.svg`](./submission/docs/sequence-diagram.svg) | תרשים רצף (זרימת ריצה) |

## ארכיטקטורה

![System diagram](./submission/docs/system-diagram.svg)

## זרימת ריצה

![Sequence diagram](./submission/docs/sequence-diagram.svg)

## מבנה הקוד

```
src/
  orchestrator.ts     - מקבל URL, מפעיל את 4 הסוכנים במקביל
  agents/
    base-agent.ts     - לולאת function-calling מול Gemini + Playwright
    personas.ts       - הגדרת ההנחיה של כל אחת מארבע האישיות
  tools/
    browser-tools.ts  - הכלים שהסוכן מקבל: navigate/click/fill/screenshot/get_text
  report/
    types.ts          - טיפוסי TypeScript לממצא, לדוח סוכן, ולדוח מאוחד
    merger.ts          - מאחד את דוחות הסוכנים לדוח אחד עם ציון כללי
    fix-prompt.ts      - בונה מהדוח המאוחד פרומט תיקון מוכן להדבקה לסוכן קוד
    progress.ts        - אירועי התקדמות חיים עבור הממשק
index.ts               - נקודת כניסה (CLI)
server.ts              - שרת Express לממשק הווב (`npm run server`, ברירת מחדל פורט 3000)
public/index.html      - ממשק הווב
```

## התקנה והרצה

### דרישות מקדימות

- Node.js
- מפתח Gemini API (חינמי) מ-[aistudio.google.com/apikey](https://aistudio.google.com/apikey)

### התקנה

```bash
npm install
npx playwright install chromium
```

צרו קובץ `.env` בשורש הפרויקט עם המפתח שלכם:

```
GEMINI_API_KEY=your_key_here
```

### הרצה

```bash
npm start -- https://example.com
```

הריצה מפעילה 4 חלונות Chromium גלויים (הדפדפנים נפתחים עם `headless: false`) במקביל, ושומרת:

- `output/<timestamp>/unified-report.json` - הדוח המאוחד המלא
- `output/<timestamp>/fix-prompt-<אתר>.md` - פרומט תיקון לאתר שנבדק, מוכן
  להדבקה לסוכן קוד (למשל `fix-prompt-saucedemo-com.md`)
- `output/<timestamp>/screenshots/` - צילומי המסך שהסוכנים תיעדו

## סטאק טכנולוגי

| רכיב | טכנולוגיה |
|---|---|
| שפת פיתוח | TypeScript / Node.js |
| אוטומציית דפדפן | Playwright |
| מנוע AI | Gemini API (`@google/genai`) |
| מודל | `gemini-3.1-flash-lite` |
| הרצה מקבילית | `Promise.allSettled` + stagger |

## גבולות גזרה (MVP)

**בתוך הסקופ:** ארבע אישיות קבועות מראש, אתרים ציבוריים ללא אימות, דוח
סיכום יחיד לאחר ריצה מלאה.

**מחוץ לסקופ (לגרסאות עתידיות):** אישיות מותאמות אישית, אתרים הדורשים
התחברות, אינטגרציה ב-CI/CD, בדיקת responsive/מובייל ייעודית.
