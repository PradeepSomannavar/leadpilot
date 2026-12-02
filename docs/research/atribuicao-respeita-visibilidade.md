# Attribution respects visibility

The define assignment resolves and locks the conversation by organization. Before UPDATE/RETURNING, it checks the same reading scope with the current person responsible for the line, preserving the lock and the assignment/event in the same transaction.

Owner and permitted queue continue to operate. Managers/administrators maintain a broad vision; visibility_mode=all retains explicit sharing. Conversation out of scope responds to zero lines, equal to non-existent conversation (migration 0685); the lost claim continues with zero lines. Worker service-role without auth.uid continues to operate as before. The existing signature and types do not change.

The route responds 404 (transfer) or 409 (take over), without publishing activity/audit/transfer completed notification. Since 0685, the reading of `event_log` also follows the visibility of the conversation for events linked to it — the event conversation is resolved by entity_id (conversation/conversation_note), by payload.conversation_id, or by ref_id of the Central notice; value without form of uuid does not restrict (follows the belonging to the organization), uuid that does not point to the organization's conversation is hidden from the attendant, and viewer/manager/admin/platform administrator read the entire organization; Recipient and channel permissions do not change.

Direct bank validation for own, own_and_unassigned and all modes, manager/admin, owner transfer, dispute and preservation of silence/audit/name. Test route for 404 and organization obtained from the session. It does not replace auditing all product routes or policies.
