# Administrative monitoring

In Administration → Organizations → detail → Track organization, the person
choose edit or read only. The application opens the organization's data
chosen and maintains the real identity of the administrator. The banner offers the way out.
Organizations not yet configured also open in this shell; follow-up
does not complete onboarding and access to the wizard returns to the application with the banner.
The maximum period is one hour; expiration or revocation blocks continuation until
explicit output, which restores the previous organization and resets the screen data.

Access is temporary and linked to the Supabase session that initiated it. Does not create
membership, customer account or attendant eligibility. Another session of
the same person retains their context. The pre-existing rights of the platform in
other organizations continue to exist; this function does not confine the entire JWT.

Read-only takes precedence over a physical admin membership on the target. Fences
DML restrictors and RPC/handlers/actions guards prevent effects on the target;
the observer does not paralyze workers or other attendants. The interface follows the
modules already allowed to the viewer, without giving admin access to the configuration pages.
Opening inbox does not mark a message as read or send operational commands.

`platform_support_sessions` is the authority. The signed cookie references
session, but does not grant access on its own. `fn_support_context` matches actor,
claim `session_id`, existing Auth session, deadline, organization, current platform
and MFA. Effective mode is the most restrictive between the start and the current scope.
`auth_session_id` is a historical reference deliberately without FK: CASCADE
would erase the repeal marker; RESTRICT would prevent Auth from terminating sessions.
The start validates the reference under lock and each use reconfirms its existence.
No Auth schema tables are created by the product migration.

The promised audit is that of operations across the application surface, with
real actor and `support_session_id` in the metadata. There is no new SQL editor or
track promise of all raw DML. Enrichment checks the request actor or actor/session from the validated state OAuth;
cron without an authenticated user does not gain authorship from the observer.

Callbacks OAuth get `state` signed with actor/session, because JWT Strict
does not track cross-site returns. The writing reconfirms the support fence
before effect. Old non-session states follow unsupported basal flow
restricted; in case of readonly ambiguity in the target, they ask to restart the connection.
In the old state Nuvemshop not even an actor existed, so the conservative refusal reaches
the entire target during restricted support. New states from another session are
independent. Approval is not presumed based on the time elapsed.

Sources: migration0220, `lib/impersonate/support.ts`, `lib/auth/server.ts`,
`tests/invariants/suporte-temporario.test.ts`, `tests/invariants/suporte-auditoria.test.ts` and
`tests/e2e/suporte-temporario.spec.ts`. The effects fence has an inventory gate
at `tests/unit/suporte-cobertura-de-efeitos.test.ts`; the surface of definers
is checked in the catalog applied by the existing hardening gate.

Living system: entry by organization detail; output to context/cache;
accessible auditing in administration; deadline/revocation always has a next step
visible (exit). Treats human authority, without autonomous AI decision or follow-up.
Authorization failure leaves recoverable log/error instead of silent fallback.
