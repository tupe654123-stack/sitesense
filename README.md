# SiteSense — a swarm of AI QA testers

Paste a URL and SiteSense launches **four AI agents in parallel**, each with a different testing persona. Every agent browses the real site in its own Chromium window (via Playwright), reports the problems it actually runs into, and a final merge step turns the four reports into **one scored report plus a ready-to-paste "fix prompt"** for a coding agent.

> Hebrew README: [README.he.md](./README.he.md) · The agent prompts, spec and development log are in Hebrew (see [`submission/`](./submission)).

## The four personas

| Persona | What it looks for |
|---|---|
| **Impatient user** | Slow responses, too many clicks, unclear CTAs, long forms, anything that makes a user give up |
| **Accessibility tester** | Missing alt text, unlabeled form fields, heading structure, suspicious contrast, keyboard traps — cites the relevant WCAG rule |
| **Aggressive / edge-case tester** | Tries to break the site: empty, huge or special-character inputs (`<script>`, emoji, invalid emails), repeated clicks, skipped required fields, non-existent pages, and raw server errors leaking to the user. Instructed to avoid irreversible destructive actions |
| **Confused user** | Non-technical reader: jargon, unlabeled icons, unclear labels, flows with too many steps or no obvious way back |

Findings follow an output contract: each one must start from a concrete action the agent performed ("I clicked X, expected Y, got Z") instead of vague advice.

## How it works

```mermaid
flowchart TD
    U["User: CLI or web UI"] --> I["index.ts: runQaAgentSwarm(url)"]
    I --> O["orchestrator.ts<br/>Promise.allSettled + 3 s stagger"]
    O --> A1["Agent: impatient"]
    O --> A2["Agent: accessibility"]
    O --> A3["Agent: aggressive"]
    O --> A4["Agent: confused"]
    A1 & A2 & A3 & A4 <-->|"function-calling loop<br/>(max 15 turns)"| G["Gemini API"]
    A1 & A2 & A3 & A4 -->|"navigate / click / fill /<br/>screenshot / get_text"| P["Playwright Chromium"]
    P --> T["Target website"]
    A1 & A2 & A3 & A4 -->|"findings"| M["merger.ts<br/>deterministic score + Gemini summary"]
    M --> R["output/&lt;timestamp&gt;/<br/>unified-report.json<br/>fix-prompt-&lt;site&gt;.md<br/>screenshots/"]
```

1. **Orchestrator** starts the four agents concurrently. Their start is staggered by 3 seconds to stay under the free Gemini tier's rate limit, and `Promise.allSettled` ensures one crashed agent never takes down the others.
2. **Agent** (`base-agent.ts`) runs a Gemini function-calling loop. The model decides which browser tool to call; Playwright executes it; the result goes back to the model. Agents call `report_finding` as they go and `finish_testing` when done. Transient API errors are retried.
3. **Merger** computes a deterministic base score (starts at 100; critical −25, high −12, medium −5, low −2, info 0) and asks Gemini for an executive summary. The base score is the fallback if the summary call fails.
4. **Fix prompt** (`fix-prompt.ts`) converts the unified report into a Markdown prompt you can paste into a coding agent.

Architecture and sequence diagrams (SVG) are in [`submission/docs/`](./submission/docs).

## Tech stack

| Layer | Technology |
|---|---|
| Language / runtime | TypeScript, Node.js |
| Browser automation | Playwright (Chromium) |
| LLM | Gemini API via `@google/genai`, model `gemini-3.1-flash-lite` |
| Web UI / API | Express + a static page in `public/` |
| Concurrency | `Promise.allSettled` with staggered start |

## Getting started

**Prerequisites:** Node.js and a free Gemini API key from [aistudio.google.com/apikey](https://aistudio.google.com/apikey).

```bash
npm install
npx playwright install chromium
cp .env.example .env        # then put your key in .env
```

**Run from the command line**

```bash
npm start -- https://example.com
```

**Run the web UI**

```bash
npm run server              # http://localhost:3000  (set PORT to change)
```

Open the page, paste a URL, and watch the agents' progress live (the UI polls `GET /api/progress`; the run itself is `POST /api/run`).

Each run opens four visible Chromium windows (the browsers are launched with `headless: false`) and writes to `output/<timestamp>/`:

- `unified-report.json` — the full merged report
- `fix-prompt-<site>.md` — a fix prompt ready to paste into a coding agent
- `screenshots/` — screenshots the agents captured

## Project layout

```
index.ts                  entry point (runQaAgentSwarm + CLI)
server.ts                 Express server for the web UI
public/index.html         web UI
src/
  orchestrator.ts         runs all personas in parallel
  agents/
    base-agent.ts         Gemini function-calling loop + Playwright session
    personas.ts           system prompts for the four personas + shared output contract
  tools/
    browser-tools.ts      tools exposed to the agents (navigate, click, fill, screenshot, get_text)
  report/
    types.ts              Finding / AgentReport / UnifiedReport types
    merger.ts             merges reports, computes the score
    fix-prompt.ts         builds the paste-ready fix prompt
    progress.ts           live progress events for the UI
submission/               spec, development log and diagrams (Hebrew)
```

## Scope and limitations

- **In scope (MVP):** four fixed personas, public sites without login, one summary report per run.
- **Out of scope for now:** custom personas, sites that require authentication, CI/CD integration, dedicated mobile/responsive testing.
- Findings are generated by an LLM from what it observed. Treat them as leads to verify, not as verdicts.
- **Only test sites you own or have permission to test.** The aggressive persona fills in forms and clicks through flows on the target site.
