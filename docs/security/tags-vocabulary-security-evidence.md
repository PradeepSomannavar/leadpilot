# Security evidence — paginated tag vocabulary

Scope: supplement to PR #2855, revised 2026-10-14. Destination: core; pagination/search serves the shared vocabulary without a paid dependency or new configuration. Exclusively fictitious data. This is focused regression evidence, not scanner/SARIF results or a global audit.

## Surface and threats

- `hooks/contacts/useContactTagVocabulary.ts` and `hooks/inbox/useConversationTags.ts`: separate cache by organization/search; prevent the search from injecting additional parameters; propagate refusal from the server.
- Suggestions and management routes: organization comes from the authorized session, not the query. Management maintains the gate manager and existing MFA policy; suggestions keep viewer. RPC uses session client.
- `fn_vocabulario_de_tags_pagina`: SECURITY INVOKER, RLS in effect, explicit grants without anon execution; limited pagination. Search is literal text, not dynamic SQL or wildcard.

## Reproducible runs

```sh
pnpm exec vitest run --project produto tests/unit/tags-vocabulary.security.test.ts tests/unit/tags-search-api.test.ts tests/unit/tags-paginadas-schema.test.ts
pnpm test:db tests/invariants/tags-paginadas.test.ts
pnpm typecheck
pnpm exec eslint tests/unit/tags-vocabulary.security.test.ts
```

Review results: 20 unit tests passed; five database invariants passed with baseline install + update in disposable PostgreSQL 15; typecheck and lint of the new file passed.

The refusal `permission denied for function fn_vocabulario_de_tags_pagina` in the suite log is the expected anon negative test, not installation failure.

| Threat | Proof and limit |
| --- | --- |
| Cache shared between organizations | Testing both hooks captures real options from useQuery and compares keys from different tenants; It is not a session switching test in the browser. |
| Search injects organization_id | Hooks use encodeURIComponent; test calls queryFn and checks URL/signal. Routes receive malicious query and use session org. Authentication is mocked in the unitary suite. |
| Access without authorization | Testing all three routes returns 403 without RPC. Bank uses real authenticated identity and other organization: items empty, total zero; anon does not execute. |
| Abusive search/paging | Schema refuses huge search; bank limits size and corrects negative offset; % is literal. |
| Failure appears as empty list | API returns 500 for invalid bank/contract; both hooks propagate rejection. |

## Controle negativo

Temporarily removed `encodeURIComponent` from contacts hook only: parameter injection test failed. Archive restored and suite green again. The negative change is not included in the commit.

## Review and limits

No secrets, dependencies, public endpoints without authentication, workflows or external integration were added. There were no functional changes to this add-on: testing and documentation only. It is not end-to-end proof of proxy/cookie/MFA, scanning of dependencies/secrets or approval of all routes. Bot evaluation and mandatory repository checks remain subject to maintainer screening; Recording this evidence does not guarantee automatic approval.
