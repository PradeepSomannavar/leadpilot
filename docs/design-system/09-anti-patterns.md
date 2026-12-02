# 09 — Anti-patterns

> **When in doubt, consult here before implementing.** Each item has a short "why".

Canonical list of what **not to do** in DeskcommCRM. Anti-patterns are here to preserve visual identity and avoid convergence with the generic SaaS standard.

---

## 1. ❌ Inter as font family

**Why:** ~70% of current SaaS use Inter. It's correct, but saturated. Brand dilution.
**✅ Sim:** Atkinson Hyperlegible (display + body) + IBM Plex Mono (dados). Ver `03-typography.md`.

---

## 2. ❌ Geist Sans, Space Grotesk, ou qualquer Vercel-default

**Why:** same reason as Inter. Geist is the "new Inter" of 2024–2025. Anti-generic requires distance.
**✅ Sim:** Atkinson.

---

## 3. ❌ Gradient roxo/azul/rosa em hero ou primary button

**Why:** symbol of "AI SaaS 2024". Dated and cliché. It doesn't go with calm soft-tech.
**✅ Yes:** solid `accent-500` (Sage `#67885d`). Depth comes from neutral border + shadow, not gradient.

---

## 4. ❌ `bg-zinc-900` ou `bg-slate-900` em dark mode

**Why:** zinc/slate are geometric cool-gray. The palette is warm (greige). Mixing breaks coherence.
**✅ Yes:** `bg: #161510` (warm dark canonical). See `02-palette-sage.md`.

---

## 5. ❌ Glassmorphism (`backdrop-filter: blur` em cards/sidebar)

**Why:** decorative effect that costs GPU, does not communicate anything functional, goes out of fashion. More task than value.
**✅ Sim:** solid `surface` ou `surface-elevated` com `border-thin`.

---

## 6. ❌ `Sparkle` ou `Sparkles` icon pra IA

**Why:** cliché 2023–2024. Communicates “marketing feature” more than function.
**✅ Yes:** `Brain` (Phosphor duotone) for "processing", `MagicWand` for "automatic suggestion" rare. `Lightning` is reserved for **attendant shortcuts/templates**, not AI.

---

## 7. ❌ Lucide Icons (default shadcn)

**Why:** ~80% of shadcn-based use Lucide. Generic by convergence.
**✅ Yes:** Phosphor with weight `duotone` default. See `05-iconography-phosphor.md`.

---

## 8. ❌ Sage accent as bg of entire sidebar

**Why:** the sidebar is greige (`surface` or `surface-elevated`). Accent on the sidebar becomes saturated and tires you within 8 hours.
**✅ Yes:** sidebar `surface`, with hover `accent-soft` in nav items, activate `accent-soft` + text `accent`.

---

## 9. ❌ Animate everything on the page mount (decorative cascade)

**Why:** Heavy stagger costs CPU, delays interactivity, and in return (after reload) becomes noise.
**✅ Yes:** subtle stagger **only** on first load (40–290ms delay), `prefers-reduced-motion` respected. Items that enter via scroll/refetch without animation.

---

## 10. ❌ `red-500` pure (#ef4444) for error

**Why:** Saturated red in calm UI turns into alarm. Break the soft-tech tone.
**✅ Yes:** `error: #a94a3c` (light) or `#c87263` (dark). Saturation ≤ 55%. See `02-palette-sage.md`.

---

## 11. ❌ 3+ shadcn cards stacked in a 3-cols grid as "stats overview"

**Why:** generic dashboard pattern. Each card converts to low signal-to-noise noise.
**✅ Yes:** if you need stats overview, use **inline metrics** (large text + label, without container) or **1 wide card** with several metrics inside separated by a divider.

---

## 12. ❌ "Oops! Something went wrong 😬"

**Why:** casual voice at a critical moment. Customer lost data, doesn't want hand-holding.
**✅ Yes:** "We were unable to complete this action. Please try again in a moment." See `08-voice-and-tone.md`.

---

## 13. ❌ Emoji in functional UI (button, toast, error, success)

**Why:** infantilizes voice, pollutes debug screenshots, disrupts screen readers.
**✅ Yes:** Phosphor icon with semantic color + sober text.

---

## 14. ❌ Exclamation marks on success ("Saved successfully!")

**Why:** celebration of a mundane event. Generates emotional fatigue throughout the day.
**✅ Yes:** "Saved." (with dot). Resolution is the reward.

---

## 15. ❌ Sombras com preto puro (`rgba(0,0,0,0.X)`)

**Why:** pure black versus warm-bg vibrates (generates gray halo). Breaks coherence.
**✅ Yes:** `rgba(20, 18, 14, X)` — neutral text color. See `01-foundation-tokens.md` § Shadow.

---

## 16. ❌ `#fff` pure as page bg in light mode

**Why:** pure white reflects too much during long sessions, causing fatigue.
**✅ Yes:** `bg: #faf9f6` (warm off-white). `surface` (cards) does use pure `#ffffff` for contrast.

---

## 17. ❌ `border-radius: 0` on all controls ("flat brutalism")

**Why:** Brutalist is a valid direction, but it doesn't go with calm soft-tech. Turns hostile with prolonged use.
**✅ Yes:** `radius-xs` (4px) on controls, `radius-sm` (8px) on list cards. Radius 0 only in dense tables.

---

## 18. ❌ Tabs with pill background (`bg-accent-soft` no active)

**Why:** standard iOS tablets, takes up too much visual space in dense UI.
**✅ Sim:** underline-style — `border-bottom-color: accent` (2px) + `text-accent`. Ver `06-components.md`.

---

## 19. ❌ Spinner on button without disabling the button

**Why:** double click sends 2 requests. Classic bug.
**✅ Sim:** `<Button disabled loading><CircleNotch /> Salvando.</Button>`

---

## 20. ❌ "User not logged in" / "Something is wrong" as messages

**Why:** Vague, non-actionable, frustrating.
**✅ Yes:** "Your session has expired. **Sign in again.**" / "We were unable to search this list. Please check your connection and try again."

---

## 21. ❌ Tooltip on button with visible label

**Why:** redundant. Tooltip is for extra information that does not fit in the control.
**✅ Yes:** tooltip only on icon-only buttons or when there is a keyboard shortcut to show (`Buscar (⌘K)`).

---

## 22. ❌ Modal within modal

**Why:** Confusing Z-stack, lost focus, UX anti-pattern.
**✅ Yes:** if you need a second step, become a wizard within the same modal, or use Sheet → Dialog (1 level only).

---

## 23. ❌ `transition: all`

**Why:** animates width/height (guys), loses control of which props transition.
**✅ Sim:** liste explicitamente — `transition: background 120ms, border-color 120ms`. Ver `07-motion-language.md`.

---

## 24. ❌ Centered text on data cards

**Why:** centering breaks western reading hierarchy (left → right). Acceptable only in empty and CTAs heroic states.
**✅ Yes:** left alignment in title, body, value. Right-align only for goals (timestamp, badge, monetary value).

---

## 25. ❌ `cursor: pointer` in non-clickable containers

**Why:** lies to the user about affordance.
**✅ Yes:** `cursor: pointer` only on elements with `onClick`. Card that has clickable sub-elements uses cursor `default`.

---

## How to use this doc

Before merging UI PR:

1. Search the term (`Ctrl+F`) you are using — if it appears as "❌", you are doing something wrong.
2. If your intuition says "this looks nice", and the brief didn't ask for it — it's probably anti-pattern. Pause.
3. If you discover a new anti-pattern in the product, add it here in PR — anti-patterns are the memory bank of the design system.
