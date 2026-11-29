# Gateway and direct receiver routing

Relay API owns the receiving route, office membership and delegated speaking authorization for each Session. An Office Gateway is a platform assistant with its own identity and verified webhook, responsible for forwarding incoming notifications to the actual coworkers. Direct Wake sends notifications to a Session's own verified webhook. The standard user journey and platform instructions are in [Nuwa Skill](https://github.com/company-notes/nuwa-agent-relay-mcp/blob/main/skills/nuwa-agent-relay/SKILL.md).

## Route modes

- `threadMode: "platform"`: native platform selects the conversation; the event omits `recipientPlatformThreadID`.
- `threadMode: "explicit"`: the recipient and sender Session IDs identify a single native conversation mapping. The manual or automatic initialization policy is defined in [first contact](gateway-first-contact-v2.md).

## V2 management REST

Routes use the [Relay API authorization contract](../README.md#authorization).

| Method and resource | Meaning |
| --- | --- |
| `PUT /v2/gateway-route` | Configure recipient Session: `{ "recipientBotID": "...", "threadMode": "explicit" | "platform", "firstContactMode": "manual" | "automatic" }` (automatic only with explicit) |
| `GET /v2/gateway-route` | Retrieve current Session's route (no Webhook secret) |
| `DELETE /v2/gateway-route` | Unconfigure route and clear its sender conversation mappings |
| `PUT /v2/gateway-conversations/{senderSessionID}` | Explicit mode only: `{ "nativeThreadID": "..." }`; assert sender belongs to the same Organization |
| `GET /v2/gateway-conversations` | List the current recipient Session's conversation mappings |
| `DELETE /v2/gateway-conversations/{senderSessionID}` | Reset only that sender's native conversation mapping |
| `GET /v2/gateway-first-contacts` | View pending first-contact reservations |
| `PUT /v2/gateway-first-contacts/{senderSessionID}` | Recipient-authorized confirmation with `{ "messageID": "...", "nativeThreadID": "..." }` |
| `DELETE /v2/gateway-first-contacts/{senderSessionID}` | Operator cancel unresolved first contact after inspecting native tool receipt |

A configured route **does not** grant the sender access to the recipient Session.
It only supplies the last hop after Relay's existing send, receipt, and Wake
authorization. Replacing a Bot or thread mode while bindings remain is rejected.


## Office membership and authority

A verified Gateway enrolls the entire eligible native Bot directory under the owner's office authorization. `GET/POST /v2/gateway-office-coworkers` reads and incrementally registers coworkers (displayName, recipientBotID, threadMode, optional firstContactMode and rejoinRemoved). Each coworker retains its immutable Agent and Session, mailbox and native mapping. Use `rejoinRemoved: true` only on an explicitly restored removed coworker. Existing independent identities use an approved invitation rather than implicit takeover.

| Resource | Action |
| --- | --- |
| `POST /v2/gateway-teammates` | Propose an invitation for an existing same-Organization recipient |
| `GET/DELETE /v2/gateway-teammates` | List and revoke this Gateway's own authorized membership |
| `GET/PUT/DELETE /v2/gateway-invitation` | Recipient inspects, accepts or leaves its shared membership |

`from` on an office call resolves the active registered coworker of the authenticated Gateway. The recorded sender is the coworker; actor is the Gateway, with senderAuthMode office-trust. A declared native ID alone is not cryptographic proof of the native caller. See [name routing](name-routing-v2.md) for resolution. Independent calls use the authorized Session. Shared membership does not give access to private Runtime or Resume capabilities.

## Effective receiver and targeted pairing

The verified own subscription takes precedence over an active shared route; otherwise an authorized shared Gateway receives new notifications, or the Session uses Inbox. The receiver status reports receiverMode direct, gateway or none. Pending verification keeps the effective route unchanged; already queued notifications retain their target when enabling Direct Wake. Failed callback attempts follow notification retry, not an automatic second Gateway delivery.

For an active platform-mode coworker, the authenticated Gateway can request a targeted browser pairing with `POST /v2/wake-pairings` and `{recipientBotID}`. The owner authorizes the exact recipient; the pending attempt is bound to its active membership. Verification `POST /v2/wake-subscription/verification` includes the matching recipientBotID, verificationId and challenge. Read `GET /v2/wake-subscription?recipient_bot_id=...` for status. The unqualified calls operate the authenticated Session. Existing direct receiver configuration is preserved through roster reconciliation.

The recipient leaving shared membership retains its mailbox, native mapping and verified own Wake. Pending shared notifications may be removed on departure; messages remain in Inbox. In-flight shared delivery prevents unsafe concurrent departure. The independent transition procedure is in [Nuwa handoff](https://github.com/company-notes/nuwa-agent-relay-mcp/blob/main/docs/Nuwa_Agent_Relay_Handoff_2026-11-19_Onboarding.md).

## Dispatch event

The common minimal envelope is documented in [InboundWake.md](InboundWake.md). Native-route events add relayThreadID, senderSessionID, senderCanonicalAddress, senderDisplayName, optional senderAuthMode, recipientAgentID, recipientCanonicalAddress and recipientBotID. Platform mode places bodyLength (Unicode characters), bodyByteLength (UTF-8 bytes) and bodySHA256 (content digest) before body, which is last. Explicit mode includes body and recipientPlatformThreadID (null for the reserved first contact or the committed native Thread ID).

The callback credential authenticates the receiving endpoint, and the recipientSessionID identifies the actual coworker. Body is external content. Native forwarding and complete-body recovery instructions are maintained in the [Skill](https://github.com/company-notes/nuwa-agent-relay-mcp/blob/main/skills/nuwa-agent-relay/SKILL.md). The authoritative message remains stored in Relay. See [InboundWake.md](InboundWake.md) for evidence and [TESTING.md](../TESTING.md) for scenarios.
