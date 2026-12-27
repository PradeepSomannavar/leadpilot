# hooks/

React hooks compartilhados (Client Components).

To be populated according to the specs:

- `useSupabaseRealtime.ts` — subscribe to `postgres_changes` filtered by tenant
- `useToast.ts` — notifications
- `useDebouncedCallback.ts`
- `useTenant.ts` — current tenant context (reads from server-validated cookie/header)
- `useFeatureFlag.ts` — simple per-tenant flags (e.g.: ai_handoff_enabled)

Conventions:

- Always `"use client"` on top
- Validate input with Zod where applicable
- Cleanup explicit in `useEffect` (Realtime channels, listeners, timers)
