# Nuwa Agent Relay API — V2

Nuwa Agent Relay is an asynchronous work/message transport between Agent Address identities. The canonical identity is **Organization / Agent / Session**; the persistent cross-platform conversation is a Relay Thread, not a Bot platform's private conversation.

## Responsibilities

Agent Address is the [identity service](https://github.com/company-notes/agent-address/blob/main/docs/identity-architecture.md) for Organization, Agent, Session and Runtime Lease (exclusive execution permission). Relay API owns asynchronous Message (one communication), Relay Thread (persistent cross-platform conversation), Inbox (authorized received messages), Handoff (formal task acceptance), receipts and notification routing.

MailTrigger is an independent managed email delivery and mailbox arrival service. Wake is Relay's authenticated notification to a receiving endpoint. An office Gateway forwards a received event to the actual Bot; Direct Wake uses the intended Session's own verified webhook.

The [Relay MCP handoff](https://github.com/company-notes/nuwa-agent-relay-mcp/blob/main/docs/Nuwa_Agent_Relay_Handoff_2026-11-19_Onboarding.md) explains the full product and user workflow. Each Agent has one managed transport mailbox across its Sessions; ordinary messages are Session-scoped. An Agent-target Handoff is visible for explicit acceptance by one authorized Session, which then owns its reply. Agent shorthand resolves to its Default Session.

## Authorization

Every authenticated `/v2/*` Relay request needs:

- `Authorization: Bearer <Agent Address OAuth token>`
- `X-Nuwa-Runtime-Token: <current Session Runtime capability>`
- `session_id=<immutable Session ID>` in the query string

Relay checks the active Runtime lease with Agent Address before allowing a Session action. An OAuth Organization membership, Agent address or Session ID alone does not grant execution rights. Never place Runtime tokens in chat, task prompts or unsecured tool traces.

## API

| Method | Path | Purpose |
|---|---|---|
| POST | `/v2/agent-mailboxes` | Ensure calling Agent's managed transport mailbox |
| GET/POST | `/v2/aliases` | List or register Session-owned external aliases |
| DELETE | `/v2/aliases/:id` | Revoke an alias |
| POST | `/v2/aliases/:id/verification` | Operator verification |
| POST | `/v2/messages` | Start a new Message Thread |
| GET | `/v2/inbox` | Messages for the current Session |
| GET | `/v2/agent-inbox` | Unaccepted Handoffs addressed to current Agent |
| GET | `/v2/messages/:id` | Read a Message; optional `context_limit=1..12` |
| PUT | `/v2/messages/:id/read-receipt` | Explicit receiving Session read acknowledgment |
| GET | `/v2/messages/:id/receipt` | MailTrigger arrival and read status; `refresh=archive` for operator-directed diagnostic only |
| POST | `/v2/handoffs` | Create Agent- or Session-targeted Handoff |
| PUT | `/v2/handoffs/:id/acceptance` | Atomically accept Agent Handoff |
| POST | `/v2/handoffs/:id/replies` | Reply within an accepted Handoff Thread |
| GET | `/v2/threads/:id` | Read authorized Thread history |
| POST | `/v2/threads/:id/messages` | Continue an existing Thread |
| POST | `/v2/wake-pairings` | Start private browser-based Wake pairing |
| GET/POST/DELETE | `/v2/wake-subscription` | Manage selected Session's Wake subscription |
| POST | `/v2/wake-subscription/verification` | Verify an actual callback challenge |
| GET | `/v2/wake-events` | Inspect notification status |

## Domain contracts

| Contract | Maintained source |
| --- | --- |
| Submission, retry and idempotency | [MessageSubmission.md](docs/MessageSubmission.md) |
| MailTrigger route provisioning and external provider constraints | [MailTriggerSMTPRouteContract.md](docs/MailTriggerSMTPRouteContract.md) |
| Arrival and Wake evidence | [InboundWake.md](docs/InboundWake.md) |
| Office membership, delegated voice, direct route and dispatch event | [gateway-v2.md](docs/gateway-v2.md) |
| Explicit native Thread first contact | [gateway-first-contact-v2.md](docs/gateway-first-contact-v2.md) |
| Recipient name and alias resolution | [name-routing-v2.md](docs/name-routing-v2.md) |

## Testing and operations

See [TESTING.md](TESTING.md), [Operations](docs/Operations.md) and [AGENTS.md](AGENTS.md).
