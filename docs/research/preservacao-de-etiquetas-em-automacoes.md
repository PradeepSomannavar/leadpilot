# Label preservation in sequential rules

Adapted from public contribution https://github.com/jmpo/DeskcommCRM/pull/89. The context of an event is a shared photograph: sequential rules cannot rewrite their tags from that photograph.

The explicit target contact already reads the database. The default destination card starts reading the current labels with id and organization_id before the merge. Reading failure prevents writing; Missing line is skipped, with no non-existent change event. Upon success, the context receives the recorded result. Events keep caused_by_rule and only announce new tags.

Limite: this fix preserves sequential rules for the same event; does not make a read-modify-write atomic against two concurrent events. A separate atomic operation requires scope validation, locking, and event emission.

No changes to permissions, schema, channel or activation of automations. The tests cover rules with the same photo, contact target/card, absence/failure to read and event/idempotency. The version without the fix fails the preservation test.
