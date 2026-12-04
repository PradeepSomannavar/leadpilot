# bootstrap ACL before baseline

Harness improvement rescued from PR #3542, by @webtecnica. Issue #887 has already had
its fix published in 1.92. This additional proof does not change product SQL or
forces end tables to retain broad permissions.

The prelude reproduces the legacy ALL profile observed in the Supabase images used
in measurement. Projects that adopt explicit permissions continue with their own
policy: the test profile allows you to check whether a product REVOKE works
against an actually existing concession, do not restore that concession in the product.

Before applying the baseline, the proper function, table and sequence probes
record nine combinations of family and role in `test_db.acl_do_bootstrap`.
Each line keeps the observed major, the profile, the direct and effective privileges
and pre-product capture/removal testimonials. Only the receipt remains
in the molds; synthetic objects are removed before install.

The invariant queries the catalog, demands the entire array and rejects empty receipts,
incomplete, from another major/profile or without testimonials. The table profile has
seven privileges noPG15 and also includes MAINTAIN noPG17. Sequence records
SELECT/UPDATE/USAGE; function registers EXECUTE. New receipt table is closed
to the API roles, without changing the shared ACL of the test schema.

The final state of the product is only confirmed in its own contracts: denial
of UPDATE/DELETE/TRUNCATE in audit and TRUNCATE of idempotency_keys per role.
A legitimate final REVOKE on another table, executed and undone in transaction,
does not invalidate the previous bootstrap proof.

## Directed measurement

In candidate `de50432bfcde`, before further composition with main:

| Major | RED: a direct grant removed | GREEN normal | Ignored |
| --- | --- | --- | --- |
| PG15 |18 failures and 7 approved controls |3 files, 35 approved tests |0 |
| PG17 |18 failures and 7 approved controls |3 files, 35 approved tests |0 |

The prediction was recorded before the bench. RED removed only the real line
granting functions to authenticated in the prelude, without neutralizing probes.
Direct was empty and effective continued EXECUTE, measured in the two majors. To the
old probes and install/update passed; the new consumer disapproved due to the origin
missing line. Each GREEN used the normal, intact copy in a new container.

A literal contiguous section of the harness itself was executed, cut
mechanically from the creation of the mold to the end of the UPDATE, in a container previously
limited. Vitest, configuration and setupFile were the originals, with a worker and
Docker Remote SSH. Installation and reapplication were strict, with one and two molds
applications; REVOKE and rollback control passed both majors.

This workbench did not run the entire script, the kit check, or all
invariants. Didn't measure a project Supabase in the cloud or run typegen,
typecheck or build. The complete gates continue to be those of the CI. The composition
later with main preserves exactly the four measured code files and
receives baseline, migrations and types from main without its own changes.
