# Relay API contributor guidance

Read [README.md](README.md) and the relevant domain contract before changes. Follow [shared coding principles](CODE_PRINCIPLES.md), [documentation standard](https://github.com/company-notes/agent-address/blob/main/docs/Documentation.md) and [testing principles](https://github.com/company-notes/agent-address/blob/main/docs/TestingPrinciples.md).

## Service boundaries

- TypeScript and runtime JSON use camelCase; preserve existing SQL columns and URL query contracts.
- Shared `Logger` reports operational failures with safe metadata; credentials, callback paths and message bodies stay private.
- Relay owns Message, Thread, Handoff, mail receipt, Wake and office routing. Agent Address owns identity and Runtime; MailTrigger owns mail transport. See the README's contract index.
- `test/RelayTestClient.ts` owns shared scenario setup, provider adapters and transport. Keep domain assertions in the relevant scenario file.

## Verification and rollout

[TESTING.md](TESTING.md) owns this project's acceptance and commands. [Operations](docs/Operations.md) owns production resources and release gates. Changes go through PR and verified CI; production rollout requires explicit authorization.

Read the actual linked shared standards before edits, including the documentation retention and Skill exceptions. Preserve safe error metadata: report caught operational failures via Logger, rethrow unless recovery or an observable failure state owns the exception, and keep formatting-only changes separate from public API/schema/secret changes.
