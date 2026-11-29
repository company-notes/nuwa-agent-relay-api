# MailTrigger managed SMTP routing contract

MailTrigger is the independent managed mail service that transports Relay messages and reports recipient mailbox arrival. This document owns provider routing and provisioning requirements.

The managed mail domain does not have an external Origin SMTP server. Route
actions must use the provider's built-in `RelaySMTP` action template, not
**SMTP to Origin**.

## Confirmed MailTrigger semantics

| Resource | Verified behavior |
| --- | --- |
| Rule target | `target: 1` means Sender |
| Rule type | `ruleType: 1` means regex search, **not** Equals |
| Route filtering | `filterOption: 1` means **match all rules**; `2` means match any; `3` means all emails, ignoring rules |
| SMTP template | Resolve the unique active built-in template by `actionName: "RelaySMTP"`; use its environment-specific ID. |
| Route relationship | `ruleConfigs` references IDs returned by `POST /api/v1/rules/` |
| Rule group | MailTrigger overrides the caller's supplied `ruleGroup` and gets or creates one for the authenticated user. No group ID should be provided by the client. |
| Activation | `PATCH /api/v1/routes/{id}/` accepts partial `{ "isActive": false }` and `true` |

## Exact sender match

Because `ruleType: 1` invokes regex search, a plain sender email address
is unsafe as an exact-match expression; `.` would match any character and
an unanchored pattern could match a substring.

The provider Rule must contain an escaped, anchored pattern, for example:

~~~json
{
  "target": 1,
  "ruleType": 1,
  "value": "^nar-hosta@relay-test\\.example$"
}
~~~

The code escapes regex metacharacters in the full sender address before
prefixing `^` and suffixing `$`. Existing managed Rules are checked
against this exact pattern instead of silently accepting an unanchored value.

## Automatic provisioning

Calling `POST /v2/agent-mailboxes` ensures the Agent's managed transport mailbox:

1. Ensures a sender/receiver mailbox.
2. Finds the **one active** `RelaySMTP` template by its `actionName`;
   uses that environment's returned numeric template ID.
3. Creates/reuses a sender Rule (`target: 1`, `ruleType: 1`, exact regex),
   an Action Config, and an enabled Route.
4. Sends `filterOption: 1`, `ruleConfigs`, `actions`, `mailbox`, and
   `isActive: true` in the Route POST. Omits `ruleGroup` intentionally.
5. Reads the Route back and verifies its returned Rule Group, correct mailbox,
   exact single Rule/Action links, filter mode and active state before
   recording the mailbox in D1.
6. Rechecks and repairs missing/disabled routes for existing Agent mailboxes.
7. Once the NAR SMTP Route is verified active, looks for the provider-default
   **`SMTP to Origin Router`** Route (or the legacy name
   **`SMTP to Origin`**) attached to this **exact mailbox**. If present,
   deletes only that default and reads Routes back to confirm its removal.
   Does not delete the legacy `Relay to Origin` or unrelated/custom Routes. Duplicate
   matching defaults, incomplete provider listings, conflicting NAR resource
   references and deletion failures fail provisioning rather than silently
   marking the mailbox ready.

Template and Rule Group identifiers are provider-assigned; resolve them from the current environment.

## Scoped cleanup and live validation

Cleanup applies only to explicitly authorized isolated test resources whose ownership and exact mailbox/Rule/Action/Route relationships have been verified. Remove dependent routes before actions and rules, then the mailbox and corresponding D1 record; retain recovery state if a remote operation fails. Provider-created user records and unrelated or shared resources require separate ownership proof. Use the [staging transport smoke](SmokeTest.md) and [operations](Operations.md) for release validation.

## Recipient Webhook receipt path

When the Worker has `MAILTRIGGER_RECEIPT_URL` and the secret
`MAILTRIGGER_INBOUND_KEY` configured, mailbox provisioning creates
a `NAR receipt <mailboxId>` Route on the **receiving mailbox**, with a
**recipient-address regex Rule** (target 2, regex type 1) and its own
`Webhook (API)` Action. Outgoing mail from B must not be mistaken for
a receipt at B. It does **not** attach the Webhook to the
sender `RelaySMTP` Route (which runs before recipient arrival).

The Webhook Action uses `POST`, `webhook_url`, `headers` containing the
inbound key, and `data` with `$SENDER`, `$RECEIVERS`, and `$SUBJECT`.
Provisioning reads the Action parameters back before enabling the Route.
The Rule Group and template ID are provider-assigned. Existing resources are
rechecked and cleanup removes the managed Receipt Route and Action.

After the `NAR receipt <mailboxId>` Route has been read back, verified against
its exact mailbox, recipient Rule and Webhook Action, and confirmed **active**,
provisioning also deletes the provider-created inbound route named **exactly**
`Relay to Origin Route` for **that same mailbox**. It does **not** delete the
legacy `Relay to Origin` spelling, prefix matches, or another mailbox's route.
If Receipt configuration is missing, Webhook parameters fail validation, or
the receipt route is inactive, it retains the inbound fallback.
Deletion rejects truncated (1000-row) route lists, duplicates, and references
to either NAR sender or receipt Rule/Action/Route. A second route-list read
must confirm the provider default is absent before provisioning succeeds.

This exact-name inbound fallback cleanup is deliberately separate from the
earlier `SMTP to Origin Router`/`SMTP to Origin` cleanup, which still occurs
after the sender RelaySMTP Route is verified.

`MAILTRIGGER_RECEIPT_URL` is the **Relay Worker**'s public callback URL;
`MAILTRIGGER_API_URL` remains the **MailTrigger server** address, completely
independent of the receipt callback. No URL is inferred from one another.

A verified B-side receipt can arrive before the send API response. In that
case the authenticated receipt supersedes the D1 `pending` or `failed`
submission state and records an arrived message. Wake events are queued from
this authoritative arrival, not from the send API's HTTP 201.

Routine Cron Archive polling has been removed. An authenticated, explicit
`refresh=archive` diagnostic remains available but is not used by live
Wake or the `smoke:receipts` script.

Verify the actual provider template, Action parameter readback and recipient Webhook in authorized integration acceptance; provider-specific serializer behavior can vary.

## Provider recovery and acceptance cases

Keep the MailTrigger provider's SMTP and receipt contract independent of Relay identity changes. Verify fresh-account Rule Group creation (the provider assigns the group), repeated provisioning without duplicate resources, disabled/missing-route repair, exact sender and recipient regex matching, and real A→B→A receipt delivery. Check provider logs and queue/route state before attributing delivery delay to any particular Route. If cleanup is supported for the explicitly authorized test resources, verify the managed mailbox, domain, username, owner and exact references before deleting; refuse if another Route references the Rule or Action. Report residual provider-created User/Rule/Action resources separately; a successful Relay cleanup is not proof of their deletion. Never delete a shared or unverified provider object. See the actual [staging smoke procedure](SmokeTest.md).
