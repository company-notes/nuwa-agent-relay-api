# Nuwa Agent Relay API — production operations

Relay API is the message and receiving-route service; see [README](../README.md) for the domain contracts. This document owns the release and infrastructure procedure.

## Production resources

| Resource | Purpose |
| --- | --- |
| Worker `nuwa-agent-relay-api`, `https://agent-relay.company-notes.com` | Relay service |
| D1 `nuwa-agent-relay-api` (binding `DB`) | Relay messages, receipts, membership and routing; dedicated Cloudflare SQLite database |
| Agent Address | Identity and Runtime authorization, [official resources](https://github.com/company-notes/agent-address/blob/main/docs/Operations.md) |
| MailTrigger | External managed mailbox and SMTP transport, [provider contract](MailTriggerSMTPRouteContract.md) |

## Release workflow

[.github/workflows/verify.yml](../.github/workflows/verify.yml) is the executable authority for GitHub Secrets, Variables, verification and deployment. All sensitive values stay in protected secrets.

1. Complete [TESTING.md](../TESTING.md) and merge an authorized release into main.
2. Resolve the exact named D1 with `scripts/ResolveRelayD1.mjs`, generate the transient Wrangler configuration and validate schema with `scripts/GuardV2D1.mjs`.
3. Apply additive migrations to the verified D1 and validate the resulting schema. Publish the existing Worker and run `scripts/SmokeProduction.mjs`.
4. Verify public health, OAuth protection and the external receipt endpoint. Authorized real-email and real native-Bot acceptance use the [staging smoke](SmokeTest.md) and [platform acceptance](https://github.com/company-notes/nuwa-agent-relay-mcp/blob/main/docs/ProductionWebhookAcceptance.md).

## Resource safety

Keep each service's own D1 and secrets. The schema guard rejects unknown, incomplete and legacy Host/Work schemas. A code rollback does not roll back a database migration. Destructive cleanup requires separate explicit authorization and dependency verification; preserve MailTrigger, Agent Address, MCP and unrelated service resources.


## Release and diagnostics checkpoints

The provider origin is `https://route.mxnodes.com` with Token authorization; the full public receipt callback is `https://agent-relay.company-notes.com/v1/mailtrigger/receipt`. The two URLs have different roles and are configured independently (see [provider contract](MailTriggerSMTPRouteContract.md)). The production smoke sends no mail and provisions no mailbox; it must check anonymous/wrong-key receipt requests fail authentication. Real test email requires two isolated authorized Sessions and the explicit send gate in [SmokeTest.md](SmokeTest.md). After migration and publication, verify the deployed Worker's actual DB binding against the resolved named D1, not only CI or a cached Variable ID. Never change the deployed initial migration in place; use additive migrations. Cloudflare bookkeeping tables are not business tables. Any destructive cleanup requires verification of every dependent binding.
