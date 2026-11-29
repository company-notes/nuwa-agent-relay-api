# Mailbox arrival and Wake

MailTrigger is the independent SMTP/mailbox provider described in [MailTrigger routing contract](MailTriggerSMTPRouteContract.md). Wake is an authenticated event sent to a verified recipient endpoint after Relay confirms mailbox arrival.

## Delivery milestones

1. Relay commits the Message via [durable submission](MessageSubmission.md); MailTrigger accepts the SMTP request.
2. The recipient mailbox's configured Webhook Action posts to the fixed external callback `POST /v1/mailtrigger/receipt`. Relay authenticates `X-Relay-Inbound-Key`, checks the `[NAR:UUID]` subject marker and matches both Agent mailboxes in D1. The authenticated arrival records `received_at`, even when it precedes the SMTP response.
3. Relay queues Wake for the Session's effective route as defined in [Gateway routing](gateway-v2.md). An unaccepted Agent-target Handoff may notify the Default Session; acceptance belongs to one eligible Session.
4. A Wake HTTP success confirms the endpoint accepted the notification. The native receiving Bot and the original Thread reply are separate evidence.
5. The authorized receiving Session explicitly acknowledges reading via `PUT /v2/messages/:id/read-receipt`.

The receipt webhook body uses `{"from":"$SENDER","receiver":"$RECEIVERS","subject":"$SUBJECT"}`. Its stable /v1 path is an external provider contract. Relay records and retries notifications without routine Archive polling; an authorized explicit `GET /v2/messages/:id/receipt?refresh=archive` is a rate-limited diagnostic.

## Pairing and events

The protected browser pairing flow stores the callback credential privately, creates a pending challenge, and activates a subscription only after matching proof. [Gateway routing](gateway-v2.md) defines targeted coworker pairing and full event fields. Independent clients with no native route receive the minimal event: `event: "nuwa.message.available"`, `eventVersion: 2`, `messageID`, and `recipientSessionID`. Use the authorized Session to retrieve the stored message.

The user-facing procedure and real Bot acceptance belong to [Nuwa Skill](https://github.com/company-notes/nuwa-agent-relay-mcp/blob/main/skills/nuwa-agent-relay/SKILL.md) and [platform acceptance](https://github.com/company-notes/nuwa-agent-relay-mcp/blob/main/docs/ProductionWebhookAcceptance.md). The test suite is described in [TESTING.md](../TESTING.md).

## Receiver authentication and retry contract

`WakeTarget.send` signs the exact serialized UTF-8 request body using HMAC-SHA-256 (a keyed message authentication code) and sends `X-Nuwa-Wake-Signature: sha256=<hex>`. The configured receiver uses its supported authentication mode: HMAC, Bearer, or a private capability URL. A Bearer receiver also receives its configured Authorization header. The endpoint must actually authenticate the HTTP request before accepting the event; merely sending an HMAC header does not mean a third-party platform has verified it. An HMAC receiver validates the original body bytes, before decoding or acting. The receiver checks event version and target Session, then uses its authorized Relay access to retrieve a reference-only message.

Every callback is HTTPS and revalidated on delivery; redirects are not followed. Only 2xx confirms callback acceptance. The Worker claims a pending event with a fenced lease, retries failures with bounded backoff and a six-attempt budget, and records the result without exposing callback credentials or bodies. Waiting for an explicit first-contact binding is a distinct pending state and does not consume that failure budget. A timeout may mean that a receiver already acted; the last hop must retain its own deduplication evidence where supported and must not claim exactly-once execution from the HTTP result. The ordinary cron resumes pending delivery rather than polling MailTrigger Archive.

The authoritative mailbox mapping is Relay D1 `agent_mailboxes`, one per Agent across its Sessions. Unaccepted Agent-target Handoffs appear in `GET /v2/agent-inbox`; only an eligible Session that atomically accepts one can reply. A Handoff without an accepted recipient Session has a reference-only Wake, even when the default receiver has a native route.
