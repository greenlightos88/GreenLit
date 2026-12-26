# Self-hosting plan

**Status:** a plan with a draft file, 2026-12-25. Not released and not tried end to end. GreenLit is closed-source for now, so this is for its own team. It keeps the door open to letting others host it later.

## What runs

| Part | Now | Self-hosted |
|---|---|---|
| Data and server functions | Convex cloud | Convex's own server in Docker, one volume |
| Pages | Any static host | The built `dist` folder behind any web server |
| Sign-in | Clerk | Clerk still works. Without it, any OpenID Connect service: `convex/auth.config.ts` accepts one, and the sign-in screen in `src/auth` would need a second version |
| AI | Own key, or a model on the writer's computer | The same, or one model for everyone on the server |

The draft is [self-hosting/compose.yaml](./self-hosting/compose.yaml). Every port listens on the machine itself only. Put a reverse proxy with HTTPS in front.

## Settings

| Setting | Where | Secret |
|---|---|---|
| `INSTANCE_SECRET`, `DATA_ORIGIN`, `SITE_ORIGIN`, `CONVEX_VERSION` | `.env` beside the compose file | The first |
| `CLERK_JWT_ISSUER_DOMAIN` | `convex env set` | No |
| `KEY_VAULT_KEYS`, needed for writers' own keys | `convex env set` | **Yes. Keep a copy apart from the database backup** |
| `AI_SERVER_URL`, `AI_SERVER_MODEL`, `AI_SERVER_KEY`, for one shared model | `convex env set` | The last |

`AI_SERVER_URL` is the only way the server will call a private address, and only the person running it can set it. For the draft's own model it is `http://model:11434/v1`.

## Moving and backing up

- `convex export` and `convex import` move everything between the cloud and a self-hosted server, so there is no lock-in on data.
- Back up the export and `KEY_VAULT_KEYS` separately. A backup with both lets whoever has it open writers' keys.
- The AI layer does not depend on any one company: every service except Anthropic uses the same request form, and answers are checked the same way.

## Before anyone else can host it

1. Try the draft end to end, including a restore.
2. A sign-in that does not need Clerk.
3. Written agreement from everyone who wrote code, and a licence. The repository has none, so nobody else has permission to use it today.
4. Check Convex's licence for that use. Its server is under the Functional Source License: running it for your own product is allowed, offering a competing database service is not. GPT-OSS and Gemma 4 are under Apache 2.0.
