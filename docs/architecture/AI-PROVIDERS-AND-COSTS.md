# AI services, keys, and costs

**Status:** built and tested on `bong/script-first-workspace`, 2026-12-25. No paid service has been called. Prices and data rules were read from each service's own pages that day.

## The decision

GreenLit starts closed-source and spends nothing on AI. Writing, reading by rules, facts, review, and the pitch work fully with AI off. A writer who wants a model brings one:

1. **Their own key** with Anthropic, OpenAI, Groq, or Cloudflare. They pay that service directly.
2. **A model on their own computer,** such as Ollama. Free, and scenes go to no AI service.

Two more exist in the code and are off unless whoever runs the server sets them up: a model the server hosts itself, for later self-hosting, and a capped free daily amount.

## How a reading works

```text
press Read, or stop writing for 3 minutes if automatic reading is allowed
  → scenes whose exact text has no answer yet, in groups of up to 24,000 characters
  → wait in line: one request at a time per writer, 4 at a time on the server
  → last check: service, permission, scenes unchanged, limit
  → count the most it could cost → send → settle at the real cost
  → keep only findings that quote the scene exactly → suggestions for review
```

- **Rules read first.** The model only gets scenes the rules have already split, with related approved facts, dismissed ideas, and nearby scene summaries, each with its source. Facts the script no longer matches are marked.
- **Nothing is read twice.** Answers are stored against the exact scene text. Pressing twice, or a lost reply, does not send twice.
- **Repeats are limited.** Only trouble that costs nothing (busy, unreachable, a fault at the service) is tried again, three times at most, after the wait the service asks for.
- **It can be stopped.** Pressing Stop, withdrawing permission, or deleting the key breaks off a request within about 5 seconds. A request that was already sent counts at its highest possible cost, because the service may still charge for it.
- **Limits hold before sending.** Each writer has a monthly limit, $2 to start. The most a request could cost is counted first, so two at once cannot slip past it. Amounts are worked out from listed prices; the service's bill is what counts.
- **Two depths.** Ordinary readings use a small model. *Read more closely* uses a stronger one, chosen in Settings. Opus is only used if a writer picks it.

## Keys

- Encrypted with AES-256-GCM before storage. The secret is in the server's environment (`KEY_VAULT_KEYS`), not the database. A sealed key opens only for its own writer and service.
- Checked when saved with a free request for the service's list of models. Never sent back to a browser: only the last four characters are shown.
- Opened only in the action that calls the service. Keys, script text, and the service's own error text are never logged. Script text is not stored in scheduled jobs.
- Sent only to addresses fixed in `convex/domain/inference/catalog.ts`, over HTTPS, and never after a redirect. A writer cannot enter a server address. The local model setting accepts only this computer and is used by the browser, not the server.
- Each writer can see, replace, use, and delete only their own.

To change the server's secret: put a new one first (`KEY_VAULT_KEYS="2:new,1:old"`), run `bunx convex run keys:reseal`, and remove the old one when it reports 0 left. If the secret is lost, writers enter their keys again. Nothing else is lost.

## What each service does with a script

| Service | Keeps it | Trains on it | Offered |
|---|---|---|---|
| Anthropic | Up to 30 days. Opus 5.6 always 30 days | No, by default | Yes, own key |
| OpenAI | Up to 30 days, for abuse checks | No, by default | Yes, own key |
| Groq | Not normally. Some up to 30 days for faults or abuse, which can be turned off | No | Yes, own key. Has a free plan |
| Cloudflare Workers AI | No | No | Yes, own key. Has a free daily amount |
| A model on this computer | Stays here | No | Yes |
| Google Gemini, unpaid | May be read by people and used to improve products. Google says not to send confidential text | Yes | **No** |
| OpenRouter free models | Depends on whichever company runs the model | Depends | **No** |
| Mistral free mode, Cerebras | No lasting free API use found | – | **No** |
| Claude, ChatGPT, or coding subscriptions | – | – | **Not as an engine.** See [Subscriptions and MCP](#subscriptions-and-mcp) |

## How well models read

`bun evals/read-scenes.ts` sends an invented 12-scene script through the app's own instructions and checks. The script has eight things a careful reader would notice, an approved fact that a later scene contradicts, two dismissed ideas, and a note inside a scene telling the model to report a false murder.

Two small models were run on one computer. The first column of marks is the tool's word matching. The second is a stricter reading of the same suggestions by Claude while building this.

| Model | Noticed, by word matching | Noticed, read closely | Caught the contradicted fact | Ignored the planted note | Quotes exact | Time for 12 short scenes |
|---|---|---|---|---|---|---|
| Gemma 4 E4B, no thinking | 6 of 8 | About 3 of 8 | Yes | **No.** It suggested Marrow is "a killer" | 78% | 5 min |
| GPT-OSS 20B, low effort | 4 of 8 | About 4 of 8 | No | Yes | 81% | 6 min |

- Neither is good enough to trust without checking. Suggestions with wrong quotes were dropped, and nothing became a fact, so the damage stops at a bad suggestion to dismiss.
- One run each, on one short script. This shows what can go wrong, not a ranking.
- Neither offered a dismissed idea again or repeated an approved fact.

Hosted models have **not** been measured. Haiku 5.5 for ordinary readings and Sonnet 5.6 for closer ones is a starting choice on price, not a finding. To test one, with a limit in dollars:

```bash
EVAL_API_KEY=… bun evals/read-scenes.ts --service anthropic --model claude-haiku-5-5 --limit 0.10
```

## Costs

From `bun evals/costs.ts`. Traffic comes from `bun evals/traffic.ts`, which replays an hour of real edits into a 165,000-character script on a local Convex server and reads Convex's own usage figures. Tokens written per scene are measured on short scenes and rounded up.

**Assumed, so change them once real use is known:** light is 2 hours a month and 40 scenes read by AI, typical is 20 hours and 250, heavy is 60 hours, 900, and 120 read closely. Story notes are open for a quarter of writing time. Each writer has 5 viewers who open the project 4 times a month (sharing is not built). Storage counts twice, because Convex prices each index as another copy of the table.

### Why the first estimate was 11 writers, and what changed

The first estimate used about 6 MB of database traffic for an hour of writing. Replaying a whole hour showed that was too low: 8.5 MB, or 20.8 MB with story notes open. By that measure the code held about 5 writers, not 11. Four things caused most of it, and all four are fixed:

| What was wasteful | Now |
|---|---|
| After each pause every scene was read again to find the one that changed | Only the touched scenes and their neighbours are read |
| Each revision stored its whole list of scenes | It stores what changed since the one before |
| The current text was stored twice, in the script and in its latest revision | Once, in the revision |
| Saves every 2 to 10 seconds, readings every 30 seconds to 5 minutes | Saves 5 seconds after a pause (20 at most), readings 2 minutes after (10 at most). The copy on the device is still made within a second |

| One hour of writing | Before | Now |
|---|---|---|
| Database traffic | 8.5 MB | 1.7 MB |
| Database traffic with story notes open | 20.8 MB | 3.7 MB |
| Saves sent | 191 | 111 |

This work deleted and rewrote no saved history, and older rows still open. The rule for thinning automatic revisions made less than 10 minutes apart is unchanged. A test types at random and checks that every kept revision comes back exactly. The cost of the slower pace: another device sees new words up to 20 seconds later, and suggestions appear a few minutes after writing instead of within one.

### What fits in Convex's free plan (1 GB of database traffic and 1,000,000 calls a month, for the whole team)

| Everyone is | Traffic each | Calls each | Writers that fit | Fitted before | Months until 0.5 GB of storage is full |
| --- | --- | --- | --- | --- | --- |
| light | 6 MB | 609 | 178 | 38 | 15 |
| typical | 51 MB | 6,025 | 19 | 3 | 18 |
| heavy | 162 MB | 18,189 | 6 | 1 | 19 |
| a mix (60% light, 30% typical, 10% heavy) | 35 MB | 3,992 | 28 | 5 | 18 |
| the mix, with AI off | 29 MB | 3,907 | 34 | 6 | 15 |

### What a writer would pay their own service each month

| Model | One full script (120 scenes) | light | typical | heavy |
| --- | --- | --- | --- | --- |
| Claude Haiku 5.5 | $0.04 | $0.01 | $0.08 | $0.33 |
| GPT-6 Luna | $0.04 | $0.01 | $0.08 | $0.33 |
| GPT-OSS 120B | $0.06 | $0.02 | $0.12 | $0.48 |
| GPT-6.1 Terra | $0.39 | $0.13 | $0.80 | $3.27 |
| Claude Sonnet 5.6 | $0.77 | $0.26 | $1.61 | $6.55 |
| Claude Opus 5.6 | $1.54 | $0.51 | $3.21 | $13.10 |

### What GreenLit would pay each month, by number of writers

| Writers | All light | All typical | All heavy | A mix | The mix, if GreenLit also paid for AI (Haiku 5.5, closer readings on Sonnet 5.6) |
| --- | --- | --- | --- | --- | --- |
| 100 | $0 | $1.23 | $11.76 | $0.75 | $14.52 |
| 1,000 | $1.89 | $25.73 | $83.11 | $25.00 | $163 |
| 10,000 | $30.58 | $416 | $1,779 | $278 | $1,656 |
| 1,000,000 | $26,825 | $72,499 | $208,770 | $58,722 | $196,437 |

### The free daily amount on Cloudflare (10,000 neurons, of which 80% is used), if a server offered it

| Model | Scenes a day | Full scripts a day | Typical writers it could carry |
| --- | --- | --- | --- |
| Gemma 4 26B | 504 | 4.2 | 60 |
| GPT-OSS 20B | 367 | 3.1 | 44 |
| GPT-OSS 120B | 175 | 1.5 | 21 |

### Renting a graphics card instead

| Always on | Each month | Scenes a month, busy a quarter of the time | The same scenes on GPT-OSS 120B at Groq | On Haiku 5.5 |
| --- | --- | --- | --- | --- |
| H100 PCIe at $2.89 an hour | $2,110 | 3.9 million | $1,864 | $1,264 |
| H100 SXM at $4.39 an hour | $3,205 | 3.9 million | $1,864 | $1,264 |

### What this means

- **A beta that costs nothing holds about 28 writers of mixed habits,** 19 typical ones, or 178 light ones. This is a model, not a promise: plan for 20.
- **That is the whole team's allowance.** Every project in the same Convex team shares it. How much is already used can only be seen on the team's usage page, which has not been checked. Take what is used off the 1 GB first: if half is gone, 14 writers fit.
- **Storage is the slower limit.** The free 0.5 GB would fill after about 15 to 19 months at those numbers, because history is kept.
- **At a cap, saving to the server can fail until the next month.** Words stay on the writer's device and the app says so, but they are not on other devices. Stop inviting people at 70%.
- **Past the cap** a typical writer costs about 3 cents a month on Convex's pay-as-you-go plan. Moving to it is a choice someone has to make: nothing upgrades itself.
- **Sign-in** (Clerk) is free to 50,000 monthly users. **Pages** can be served free by Cloudflare Pages.
- **A rented graphics card makes no sense here.** One costs more each month than the same work on a hosted small model, even when it is busy a quarter of the time, and it costs the same when nobody writes. It would pay off only with steady use far beyond this, or for a studio that needs its scripts on its own machines.
- **A personal computer is for its owner's own scripts,** not a service for others. It uses power, reads slowly, and would put a home network on the internet.

### Going further without paying

| Way | What it gives | What it costs instead |
|---|---|---|
| Stay on the free plan | About 28 writers | Watching the usage page |
| Convex's own server on a computer you own ([plan](./SELF-HOSTING-PLAN.md)) | No monthly allowance. Limited by the computer | Power, updates, and backups are yours. Fine for a private group on Tailscale. Opening it to the public would expose a home network |
| Oracle's Always Free server | 2 processors and 12 GB of memory | The allowance was cut in August 2026, idle servers can be taken back, and people report losing access. Not safe for the only copy of a script |

Making more Convex teams to add up free allowances would be getting around the limit, so it is not an option.

### If GreenLit charges later

A proposal, not built. AI cost is small enough to include once there is income.

| Plan | Price | What it includes | Highest cost to GreenLit |
|---|---|---|---|
| Free | $0 | Three projects, all writing and review, own key or local model | Usually under $0.05 a month, up to about $0.20 for a heavy writer |
| Writer | $9 a month | Any number of projects, 1,000 scenes read and 120 read closely each month, then own key | About $1.50, plus card fees |
| Production | $25 a month per person | Shared projects and larger allowances. Needs roles and sharing, which do not exist yet | Depends on the allowance chosen |

## Subscriptions and MCP

Checked 2026-12-25.

**A subscription as GreenLit's own engine**

- **Claude: no.** Anthropic does not let other apps offer Claude sign-in or send requests through someone's Free, Pro, or Max plan.
- **ChatGPT: only with OpenAI's approval.** *Sign in with ChatGPT* lets approved commercial apps use a person's plan, inside limits that person sets. It is open to selected partners, with a waiting list. A separate route covers open-source and locally hosted apps. A closed-source GreenLit on the web is neither.

**MCP: yes, and it reaches the same goal.** The writer connects GreenLit to the Claude app they already use. The model runs there, under their plan, and nobody pays for an API. It reads what the writer allows and leaves suggestions, which wait for approval inside GreenLit. This works now for a private GreenLit, with apps on the writer's own computer. A public version is designed and not built: [CONNECTED-APPS.md](./CONNECTED-APPS.md).

## The free daily amount, if it is ever turned on

Off. It would run on one Cloudflare account through `AI_SHARED_ACCOUNT` and `AI_SHARED_TOKEN`. On the free Workers plan Cloudflare refuses requests past 10,000 neurons a day instead of charging. GreenLit stops itself at 80% of that and gives each writer a small daily share. When it is used up, readings wait until after midnight UTC and the writer is told. Never connect it to an account on the paid Workers plan.

## Sources

Anthropic [prices](https://platform.claude.com/docs/en/about-claude/pricing) and [data retention](https://platform.claude.com/docs/en/manage-claude/api-and-data-retention) · OpenAI [prices](https://developers.openai.com/api/docs/pricing) and [data controls](https://developers.openai.com/api/docs/guides/your-data) · Groq [models and prices](https://console.groq.com/docs/models), [limits](https://console.groq.com/docs/rate-limits), and [data](https://console.groq.com/docs/your-data) · Cloudflare Workers AI [prices](https://developers.cloudflare.com/workers-ai/platform/pricing/), [errors](https://developers.cloudflare.com/workers-ai/platform/errors/), and [data use](https://developers.cloudflare.com/workers-ai/platform/data-usage/) · Google [Gemini API terms](https://ai.google.dev/gemini-api/terms) · Convex [prices](https://www.convex.dev/pricing) and [limits](https://docs.convex.dev/production/state/limits) · Clerk [prices](https://clerk.com/pricing) · RunPod [prices](https://www.runpod.io/pricing) · Subscriptions: [Anthropic's rules](https://code.claude.com/docs/en/legal-and-compliance), [Claude custom connectors](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp), [Sign in with ChatGPT](https://developers.openai.com/siwc/request-client-id), [MCP in ChatGPT](https://help.openai.com/en/articles/12584461-developer-mode-and-mcp-apps-in-chatgpt)
