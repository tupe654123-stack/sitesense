import "dotenv/config";
import express from "express";
import * as path from "path";
import { runQaAgentSwarm } from "./index";
import { getProgress } from "./src/report/progress";

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

app.get("/api/progress", (_req, res) => {
  res.json({ events: getProgress() });
});

app.post("/api/run", async (req, res) => {
  const { url } = req.body ?? {};

  if (typeof url !== "string" || !url.trim()) {
    res.status(400).json({ error: "חסר url בגוף הבקשה" });
    return;
  }

  try {
    new URL(url);
  } catch {
    res.status(400).json({ error: `כתובת URL לא תקינה: ${url}` });
    return;
  }

  try {
    const { unified, fixPromptPath, fixPrompt } = await runQaAgentSwarm(url);
    // נתיב יחסי לשורש הפרויקט, כדי לא לחשוף את מבנה קבצי השרת לדפדפן
    res.json({
      ...unified,
      fixPromptPath: path.relative(__dirname, fixPromptPath),
      fixPrompt,
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

const PORT = process.env.PORT ? Number(process.env.PORT) : 3000;
app.listen(PORT, () => {
  console.log(`SiteSense server מאזין בכתובת http://localhost:${PORT}`);
});
