# Quick messages

The **Messages** button in the bottom right corner accompanies authenticated browsing.
Open the list, search for a contact and select a conversation to read and respond without
exit the screen. The enlarge icon opens the same conversation in the full Inbox; the pencil
takes you to Contacts to start a service through the existing flow.

Minimize keeps the conversation, attachments, and text in editing. Return to the list keeps a
draft text per conversation during this navigation. Reload the page or change
organization clears these local drafts. There is no additional persistence of
content in the browser. The counter shows unread conversations across the entire scope of
access, including outside the first page of results.

## Limits and recovery

- As APIs, RLS, sending, attachments, notes and history are the same as in Inbox.
- Support read-only, contact blocked/anonymized and conversation closed
  continuam impedindo envio. Janela fechada orienta a abrir o Inbox completo.
- Minimized conversation is not marked as read. The two visible conversations (Inbox
and dashboard) are recognized by notification control.
- Read failures show **Retry**; shipping failures use treatment
and restoring existing Composer text.
- An active call moves the button up to preserve call controls.

## Living System Checklist

1. Entrada: `useConversationsRealtime`, `useConversationCounts` e `useConversation`.
2. Output: `ChatThread`, `Composer` and link `/app/inbox/[id]`.
3. Registration: sending/note goes through existing `useSendMessage`/`useCreateNote` and APIs.
4. Visibility: shared history on the dashboard and in Inbox.
5. Port: `AppShell` mounts `FloatingInbox` on all authenticated screens.
6. Anti-death: global counter, realtime update and explicit retry; none
New campaign or autoresponder is created by opening the dashboard.
7. Configuration: existing permissions and channels; no new credential or env.
8. Continuity: the same AI/human and historical service; complete controls of
responsibility and return to AI remain available via the enlarge button.
9. Return: sending errors reach Composer; operator corrects/resends or expands
to resolve blockages. Open/Minimize does not make automatic decisions.
10. Mapa: `docs/architecture/mensagens-rapidas.architecture.json`.
