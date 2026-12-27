# Wave 6 — the business dossier · 2026-07-25

Three screen tests, and the first two exist because the third exposed a
axle defect that none of them would have caught alone.

| | |
|---|---|
| Stamp | `dc03a74` (axis) and `e340882` (edit record), tree cleaned in the files involved |
| Apparatus | `tests/probe-dossier-d20-d21.ts` |

## D24 — contactless business stops saying "nothing happened"

![dossier of a contactless lead](wave6-d24-lead-without-contact.png)

The dossier used the CONTACT timeline, indexed by `contact_id`. Business without
contact had no gateway at all, and the screen stated "Nothing happened
with this business still" for a lead with 111 registered activities.

Measured before repair: **14 of 55 contactless leads (25%)**, loading
**126 of 198 activities (64%)**. It wasn't a corner case.

The defect was not IN the part — the contact timeline is correct about the
contact. It was reused as a business dossier, which is another noun. And the
two faults read identically on the screen: **empty due to lack of AXIS has the same
appearance of emptiness due to lack of EVENT**.

| Target | Route | From the line itself | Orphans | From OTHER business |
|---|---|---|---|---|
| `fd24dd44` (111 activities, contactless) | 200 · 100 items | 100 | 0 | 0 |
| control (with contact) | 200 · 5 items | 5 | 0 | 0 |

Control is what supports the test: 100 items appearing would be compatible with
"the clause took too much of everything". The lead with contact returning 5 and **zero
other business** excludes this hypothesis. Without it, I would have proved that the door
opened — not that it opened in the right place.

## D20 — editing via the dossier registers, and does not close the Sheet

![edit entering the timeline without closing](wave6-d20-edit-without-close.png)

Whoever edits needs to SEE the record they just generated; closing would hide the evidence
precisely from those who produced it.

| Verification | Result |
|---|---|
| Sheet remains open | yes |
| The line enters marked "now" | yes |
| Typed text does NOT leak onto the | yes — reason names the field, never the value |
| Name ONLY the changed field | yes, **after repair** |
| Saving without changing anything does not register | yes — and the PATCH IS OUT (1 request, `updated_at` changed in the bank) |

The defect that this test found: I only changed the description and the timeline recorded it
*"Changes the title, description, value, expected closing date and
tags"*. The form sends the entire form with each save and the handler read
SHIPPING as AMENDMENT. Record that states what did not happen is worse than
no record: enters the audit, and whoever investigates "who changed the title?"
accuses the wrong person.

The last two lines of the table go together on purpose. "Not registered"
would pass exactly the same if the click had done nothing — the test would be correct at least
wrong reason and would prove the opposite of what he claims.

## D21 — action from another tab goes live

![activity from another tab entering the timeline](wave6-d21-other-tab-on-live.png)

`PATCH` fired from a second tab via the actual route the UI uses; the flap of
dossier **is not** reloaded. The line enters, marked, with the channel `subscribed`.
