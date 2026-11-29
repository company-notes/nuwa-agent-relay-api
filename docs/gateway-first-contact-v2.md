# Native conversation first-contact protocol

Explicit routing binds one receiving Session and sender Session to a platform-native conversation. Relay reserves first contact, the authorized platform receiver obtains the actual native Thread ID, and subsequent events reuse that mapping. See [Gateway routing](gateway-v2.md) for shared membership and [OpenMausBot Skill](https://github.com/company-notes/nuwa-agent-relay-mcp/blob/main/skills/nuwa-agent-relay/references/openmausbot.md) for native tool steps.

## Enable only for tested explicit-thread platforms

The receiving **Session's authorized Runtime** (OAuth bearer, Session ID,
private `X-Nuwa-Runtime-Token`) configures:

```http
PUT /v2/gateway-route?session_id=<RECIPIENT_SESSION_ID>
Content-Type: application/json
Authorization: Bearer <PRIVATE_OAUTH>
X-Nuwa-Runtime-Token: <PRIVATE_RUNTIME>
```

```json
{
  "recipientBotID": "registered-recipient-bot-id",
  "threadMode": "explicit",
  "firstContactMode": "automatic"
}
```

`firstContactMode` defaults to `manual` for existing explicit routes. It
must remain `manual` for `threadMode: "platform"` (e.g., GrokBot native
SendToAgent). Neither the sender nor an unverified Webhook may configure the
route or register the native Thread.

If manual mode is selected, first provision an existing native Thread with the
recipient-authorized `PUT /v2/gateway-conversations/{senderSessionID}`.
For automatic mode, no preprovisioning is required at Relay, but completion
still requires a **platform-confirmed** native Thread ID.

## First-contact flow

```text
Sender Session A             Nuwa Relay / D1             Gateway Agent             Recipient Bot
       | sendToAgent               |                            |                    |
       +-------------------------->| Message / MailReceipt       |                    |
       |                           | first verified Wake         |                    |
       |                           | atomically reserve A → B    |                    |
       |                           +------ signed Event -------->|                    |
       |                           | recipientPlatformThreadID=null        | coordinate_bots     |
       |                           |                             | thread="new" ------>|
       |                           |                             | native threadID <---|
       |                           |<--- PRIVATE confirmation ----| trusted adapter      |
       |                           | write A → native threadID   | (not in LLM prompt) |
       |                           | release pending A messages  |                    |
       | next message              +------ signed Event -------->|                    |
       |                           | recipientPlatformThreadID   | coordinate_bots     |
       |                           |                             | thread="<ID>" ----->|
```

The first `nuwa.message.available`, `eventVersion: 2` Dispatch contains all
normal verified metadata, including `senderSessionID`, `messageID`,
`recipientBotID`, `relayThreadID` and `body`, plus:

```json
{"recipientPlatformThreadID": null}
```

The reserved explicit first contact has **null** `recipientPlatformThreadID`; platform-managed senders omit that field entirely, while an established native conversation has an actual nonempty ID. The authorized
Gateway Agent then makes **one** platform-native tool call:

```text
coordinate_bots(
  bot_ids=[the authenticated recipientBotID],
  thread="new",
  reply="none",
  message=<untrusted sender name + messageId + relayThreadId + exact body>
)
```

Capture the real `threadId` from the tool's receipt. Never fabricate one and
never use the Relay `threadID`, sender Session ID or Gateway's own Webhook Task
ID as a native Bot Thread ID.

### Private confirmation

After the native tool has **actually submitted the first message**, a trusted
adapter with the **receiving Session's Runtime authority** (not the model
prompt, not the untrusted message) confirms:

```http
PUT /v2/gateway-first-contacts/{senderSessionID}?session_id=<RECIPIENT_SESSION_ID>
Content-Type: application/json
Authorization: Bearer <PRIVATE_OAUTH>
X-Nuwa-Runtime-Token: <PRIVATE_RUNTIME>
```

```json
{
  "messageID": "the-initiating-message-uuid",
  "nativeThreadID": "actual-recipient-native-thread-id"
}
```

This operation verifies the reservation and sender/recipient scope, is
idempotent for the **same** Message and native Thread ID, refuses mismatched
IDs, and **never overwrites** another committed binding. It marks the
initiating Wake as submitted (even if its HTTP receipt was ambiguous) so the
first message is not re-sent; only queued, independently received later
messages are released. The Worker may dispatch them immediately through
`waitUntil` when available; Cron remains the fallback.

### Approved office Gateway receipt

A recipient may join the owner-authorized office through enrollment, or accept a pending invitation for an existing independent identity. After that approval, **the same verified office
Gateway's Runtime** may report the actual native Thread receipt for that
recipient **without obtaining or impersonating the recipient Runtime**:

```http
PUT /v2/gateway-teammates/<RECIPIENT_SESSION_ID>/first-contacts/<SENDER_SESSION_ID>?session_id=<GATEWAY_SESSION_ID>
Authorization: Bearer <GATEWAY_PRIVATE_OAUTH>
X-Nuwa-Runtime-Token: <GATEWAY_PRIVATE_RUNTIME>
Content-Type: application/json
```

```json
{"messageID": "actual-initial-relay-message-uuid", "nativeThreadID": "actual-native-thread-id"}
```

Relay permits this only if the recipient's **active** `gateway_teammates`
approval points to the authenticated Gateway Session and its stored route
still matches the approved Bot ID and automatic explicit-Thread mode.
The first-contact reservation must match that **exact sender and Message**.
The first confirmed native Thread cannot be replaced by a different value,
and revocation immediately denies the Gateway this confirmation path.
Authorization and current Runtime lease are checked on every request.

This is a narrowly delegated **receipt confirmation**, not permission to
modify someone else's identity, send on their behalf or obtain their OAuth
tokens. The existing direct-recipient confirmation API remains available
for individually configured receiving Sessions.

The active Gateway can confirm the real receipt through its own authorized Relay MCP tool. Direct recipients use their own authorized Runtime. The private operator helper below is for an isolated explicit diagnostic; private credentials stay in protected service storage.

### Operator-only staging confirmation helper

After the first real `coordinate_bots(thread="new")` tool receipt reports the
native Thread ID, a trusted operator can confirm without revealing any OAuth
or Runtime capabilities to the model. This is a **manual staging adapter** until
the platform's authenticated run-result observer is implemented.

Set these credentials only in the trusted operator's private environment or
secret manager (never paste their values into chat or issue tracker):

- `NUWA_GATEWAY_OAUTH_TOKEN`: OAuth credential authorized for the receiving Session
- `NUWA_GATEWAY_RUNTIME_TOKEN`: its active, private Runtime capability
- `NUWA_GATEWAY_RECIPIENT_SESSION_ID`: immutable recipient Session ID
- `NUWA_GATEWAY_SESSION_ID` *(optional)*: the approved shared office Gateway Session. If set, OAuth and Runtime above must belong to this Gateway rather than the recipient.
- `NUWA_GATEWAY_RELAY_ORIGIN`: exact trusted HTTPS Relay V2 staging origin

Run:

```sh
node scripts/GatewayFirstContactConfirm.mjs \
  --sender-session-id <SENDER_SESSION_ID> \
  --message-id <INITIATING_MESSAGE_UUID> \
  --native-thread-id <ACTUAL_OPENMAUSBOT_WORK_THREAD_ID> \
  --authorize-staging-confirmation
```

The helper uses an authenticated HTTPS request, refuses redirect handling,
does not print secrets, checks the Relay confirmation result and performs **no
automatic retries**. The receiver still needs to have the *actual* matching
tool receipt; the CLI does not verify platform thread ownership by itself.

## Subsequent and simultaneous messages

A message arriving during first-contact initialization **must not start a
second native Thread**. Relay fails that Wake closed with
`gateway_first_contact_pending`, retains it as `pending`, and pauses the
retry without exhausting the standard delivery retry budget.

Once confirmed, a Dispatch for the same sender has
`recipientPlatformThreadID` and the Gateway **must** call
`coordinate_bots(thread=<that exact ID>, reply="none")`. The Gateway must
not fall back to `standing` or `new` when an explicit binding is supplied.

Two different sender Sessions reserve and confirm separate native Threads.
The `relayThreadID` may change per `sendToAgent`; it is not the map key.
The map key is the immutable recipient Session and sender Session, scoped by
Organization. Only the recipient Runtime can change this mapping.

## Diagnostics, recovery and deletion

| Resource | Behavior |
| --- | --- |
| `GET /v2/gateway-first-contacts` | Show only pending reservations scoped to the authenticated recipient Session |
| `PUT /v2/gateway-teammates/{recipientSessionID}/first-contacts/{senderSessionID}` | An approved office Gateway Runtime confirms a real native Thread receipt for a registered coworker; active membership and matching sender/Message required |
| `PUT /v2/gateway-first-contacts/{senderSessionID}` | Complete the matching first-contact Message with an actual native Thread ID |
| `DELETE /v2/gateway-first-contacts/{senderSessionID}` | **Operator-only**, cancel an unresolved reservation; inspect provider UI first |
| `GET /v2/gateway-conversations` | View the committed recipient-side sender → native Thread map |
| `DELETE /v2/gateway-conversations/{senderSessionID}` | Reset only this sender's binding and first-contact record; next send will initialize afresh |
| `DELETE /v2/gateway-route` | Remove the receiver's Gateway settings and its mappings |

After an ambiguous Webhook timeout, the first event may have been processed
even when HTTP delivery failed. **Do not auto-retry opening a new native
conversation.** The reservation remains pending until a trusted operator
inspects the native UI/tool receipt, confirms the original Thread, or explicitly
cancels before sending a fresh Message. Cancellation alone does not re-send an
already accepted Message; it authorizes a *future* new sender Message to
initialize the pair.

The current service records that a Gateway request was submitted, **not** that
Cosmo completed execution, replied or read the Relay Message. Transport and
native execution remain independent audit stages. The Gateway still needs
message-level idempotency at the native tool boundary for retries outside the
first-contact path.

## Acceptance

See [TESTING.md](../TESTING.md) for protocol scenarios and [platform acceptance](https://github.com/company-notes/nuwa-agent-relay-mcp/blob/main/docs/ProductionWebhookAcceptance.md) for actual first contact and native Thread reuse.
