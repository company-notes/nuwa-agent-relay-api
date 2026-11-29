# Testing Relay API

Follow [shared testing principles](https://github.com/company-notes/agent-address/blob/main/docs/TestingPrinciples.md). Exercise the real Worker HTTP and isolated D1. External Agent Address and MailTrigger may be substituted at their boundary; keep evidence of real deployed transport and native Bot execution separate.

## Commands

```sh
npm ci
npm run check
npm run test:core
npm test
npm run test:smoke
npm run audit:check
```

Use `test/RelayTestClient.ts` for shared transport and identities.

## Domain scenarios

- Message submission, idempotent retry, mailbox arrival race, original Thread reply, explicit read receipt and unauthorized access.
- Agent-level Handoff acceptance by exactly one Session; aliases and deterministic recipient resolution within the Organization.
- Authenticated Wake pairing, callback challenge, minimal and full event forms, retry and uncertain external submission.
- Office-wide enrollment, incremental reconciliation, explicit removal/rejoin, registered speaking identity, first-contact reservation and native Thread reuse.
- Targeted Direct Wake: reject unauthorized recipient and incorrect challenge, preserve the prior route until verified, preserve previously queued notifications, direct delivery for new arrivals and unaffected other coworkers.
- Office replies with redundant native-work `autonomous` flags succeed for enrolled speakers, including Direct Wake; invalid speakers and inbound Message IDs remain rejected, and independent owner-policy authorization and revocation remain enforced.
- D1 guard, additive migrations, production smoke and management browser journey.

See [staging transport smoke](docs/SmokeTest.md) for authorized real email and [platform acceptance](https://github.com/company-notes/nuwa-agent-relay-mcp/blob/main/docs/ProductionWebhookAcceptance.md) for true Bot receipt/reply. [Operations](docs/Operations.md) owns release procedures.
