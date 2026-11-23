# components/

Shared React components.

- `ui/` — shadcn/ui primitives (install via `npx shadcn@latest add <component>`)
- `<Feature>/` — domain-specific components (e.g., `inbox/ConversationList.tsx`)

## Conventions

- Use Server Components by default; use `"use client"` only for state, event handlers, or browser APIs
- Type props; use `Readonly<{...}>` for props of pure components
- Do not fetch directly in a Server Component without configuring caching (`cache: "no-store"` or `revalidate`)
- Style with Tailwind and tokens from `app/globals.css`. No CSS-in-JS
