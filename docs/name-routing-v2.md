# Relay V2: deterministic routing from coworker display names

## Normal conversation

A human says "請找大熊說話" inside their ordinary AI assistant.
The assistant invokes **one** existing MCP call:

```json
{ "tool": "sendToAgent", "arguments": { "to": "大熊", "message": "你好！密語是星河。" } }
```

The MCP forwards one authorized `POST /v2/messages` request unchanged.
Relay checks the authenticated caller's own Runtime/Session, then resolves
"大熊" by an **exact normalized match** to the authoritative Agent Address
directory **within the caller's Organization**. The directory includes each
Agent's registered display name, handle, default Session ID and handle; Relay reads a **short-lived authorization-scoped directory snapshot** to determine the destination. A cold name call performs one Agent Address directory read; warm calls reuse the snapshot.
It writes the message with the resolved immutable Agent ID and Session ID.

One MCP send invokes the Relay resolution and submission path; the model uses the supplied name directly.

## Path separation and failure policy

| Input | Relay behavior |
| --- | --- |
| `organization/agent[/session]` | Existing canonical address resolution, no name-directory read |
| Display name such as `大熊` | One authorized Agent directory read and exact displayName/handle match |
| Existing Relay Thread reply | Stored sender/recipient Session IDs, no name resolution |
| Verified external alias object or email | Existing verified alias lookup, unchanged |
| Unknown name | HTTP 404 `recipient_name_not_found`; do not send |
| Same name on multiple Agents | HTTP 409 `recipient_name_ambiguous`; do not select a first result |
| No default Session | HTTP 409 `recipient_name_not_ready`; do not send |
| Invalid directory response | HTTP 502 `address_response_invalid`; fail closed |

An Agent Address displayName matches its *native platform* Bot name only if
that colleague has registered that real name. This change does not magically
discover all unregistered GrokBot/OpenMausBot Bots or cross Organization
boundaries. Native Bot ID mapping and recipient consent remain separate
Gateway onboarding responsibilities, not per-message LLM decisions.

## Office enrollment and removal

Use the same authorized directory for invitation and name resolution. For destructive name-based removal, resolve a fresh snapshot and reject ambiguous matches. Exact native Bot ID is the preferred trusted enrollment key. Membership, invitations and route authorization are defined in [Gateway routing](gateway-v2.md); native forwarding belongs to the official Skill.

## Performance and future measurement

- A new name-based call may add one Agent Address directory request **inside Relay** on a cold cache miss, not another user/model-facing MCP turn.
- Canonical-address calls and Relay Thread replies add **zero** name-directory
  requests.
- A bounded **15-second per-Worker in-memory cache** stores at most 128 validated directory snapshots. Keys include the verified Organization, Agent Address origin and a SHA-256 fingerprint of the caller's OAuth bearer; no raw token or cross-grant directory cache sharing. Concurrent misses share one in-flight read; failures are never cached. Worker restarts naturally clear the cache. The normal OAuth/Session/Runtime verification still runs for **every send**, even on hits.
- A rename, deletion or Default Session change may take up to 15 seconds to appear in a warm snapshot. Do not extend the TTL without explicit consistency tests; use authoritative resolution for sensitive operations where such staleness is unacceptable. No new D1 tables or persistent cache resources are required.
- Measure per-stage time at the API, mailbox receipt, Wake callback, native
  Bot start and reply. Do not claim end-to-end latency is solved solely by
  reducing MCP tool calls.


A new message resolves its target on the backend in the same authorized operation; it does not need an intermediate model directory lookup or model-generated address slug. Native Bot discovery uses the provider's trusted directory; Relay does not infer a native Bot ID from arbitrary text. Ordinary Gateway delivery does not perform name resolution. The concrete invitation/removal request fields are in [Gateway routing](gateway-v2.md).
