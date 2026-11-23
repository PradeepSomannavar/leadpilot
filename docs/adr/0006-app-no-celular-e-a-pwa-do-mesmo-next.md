# ADR-0006 — The Mobile App Is the PWA Installed from the Same Next.js App

- **Status:** accepted by the product owner on 2026-10-20, with decisions (a)…(e) in *Owner decisions*
- **Date:** 2026-10-20
- **Context measured at:** `b89b5a085` (tip of `origin/main` on 20/10/2026)
- **Document updated alongside this ADR:** [`docs/design-system/screen-flow/07-responsive-strategy.md`](../design-system/screen-flow/07-responsive-strategy.md) — the premise that "mobile is not a focus" no longer applies

---

## Context

Community members have asked for an app for agents: launch it from an icon, receive new-message
alerts with the browser closed, and reply from there. The question is not "do we have an app?" but
"what is missing to turn what already exists into an app?"

What already exists, verified at `b89b5a085` (the paths are the source of truth — recheck before citing):

| Component | Location | Status |
| --- | --- | --- |
| Installation-branded manifest | `app/manifest.ts` | `display: standalone`, `start_url: /app`, name from `marcaDaSaida()`; dynamic because the image is built without branding |
| Runtime app icon | `app/app-icon/[size]/route.ts` + `lib/branding/icone-do-app` | 192 and 512 px, rendered from the installation's branding |
| Notification service worker | `public/notify-sw.js`, registered by `lib/notifications/service_worker.ts` | notification tray, click to open the conversation, `push` event |
| Web Push | `lib/notifications/web_push.ts`, `lib/notifications/vapid.ts`, `app/api/v1/notifications/push/route.ts`, `lib/notifications/push_client.ts` | works when `VAPID_PUBLIC_KEY`/`VAPID_PRIVATE_KEY` are set in `.env`; the kit leaves the pair **empty** (`hostgator-setup-kit/install.sh`) and `update.sh` does not generate it |
| Notifications screen | `app/app/settings/notifications/page.tsx` | accurately reports whether push is available (`vapidPronto()`) |
| Mobile shell | `components/shell/BarraInferior.tsx` (tab bar), `components/shell/MobileSidebar.tsx`, `lib/ui/rodape-ocupado.tsx`, `viewportFit: "cover"` in `app/layout.tsx` | safe area and a 44 px minimum; measurements in `evidence/celular-quase-nativo-20261005/LEIA.md` |

In other words, the product is already almost an installable PWA. It needs a few finishing touches
(a VAPID key pair generated during installation, an iPhone icon, a complete manifest, and a guided
installation flow), plus screens that work on mobile but were not designed for touch.

Two platform constraints shape the solution space:

1. **Service workers and Web Push require a secure context (HTTPS).** An installation accessed over
   `http://IP` supports neither app installation nor push. This is a browser restriction, not ours.
2. **On iPhone, Web Push is available only for a site added to the home screen** (iOS 16.4+), and
   Safari requires every incoming push to display a notification.

## Decisions

### D1 — One PWA, served by the same Next.js app and `/app` routes

The installed app is the same product running in its own window. It shares the Docker image,
authentication, routes, and navigation registry (`lib/navigation/registry.ts`). A new screen
built for a laptop appears on mobile in the same deployment, and vice versa.

### D2 — No parallel mobile routes (`/m/*`)

The screen adapts to width and pointer type (`pointer-coarse`), as the shell already does.
There is no second set of pages to maintain in parallel.

### D3 — One hand-written service worker, with no generator

`public/notify-sw.js` remains the only service worker. No Serwist, `next-pwa`, or other plugin
that generates a service worker at build time.

### D4 — No customer-service data stored on the device

The service worker does not cache APIs, authenticated HTML, or media. Its only direct response
is a **neutral offline page** — no contact name or message text — when navigation fails because
there is no network connection. Non-navigation requests pass through.

### D5 — The app icon and name belong to the installation

The manifest and icon still come from `platform_branding` (via `marcaDaSaida()` and
`marcaDaInstalacao()`), never from `organizations.settings.branding`. See decision (d).

### D6 — The VAPID key pair is generated during installation and never replaced

The kit generates the pair during installation. `update.sh` generates it **only if it is empty**.
No script overwrites an existing pair: changing the key invalidates every installed device's
subscription, and each agent would have to turn notifications back on manually. Operators do not
edit `.env` to enable push (packaging doctrine, `docs/doctrine/packaging.md`).

## Rejected alternatives

| Alternative | Why not |
| --- | --- |
| **Native app** (React Native, Expo, Swift/Kotlin) | A second codebase for a team that already maintains one. It also conflicts with white-labeling: a store binary has a fixed name and icon, while each installation has its own. That would require a build per reseller, the opposite of “one image serves every brand” |
| **Wrapper or TWA now** (Capacitor, Bubblewrap) | Only worthwhile for a store listing, which decision (e) excludes from the first release. It requires domain association per installation and a build per brand. This remains an option **after** F1 if store demand emerges: a TWA wraps the same PWA, so nothing is lost |
| **`/m/*` routes** | Two screen trees diverge as soon as only one gets a feature. This duplicates the navigation registry and its completeness test. The responsive shell already handles layout |
| **Service worker generator** (Serwist, `next-pwa`) | Their value is precaching and caching strategies, exactly what D4 forbids. This would leave a build-time dependency to generate a file that fits in a hundred human-readable lines |
| **Full offline mode** (send queue, on-device conversations) | Customer service depends on the server: WhatsApp sending follows a controlled cadence, and an on-device queue retrying when connectivity returns could send messages at the wrong time or twice. On-device contact data would also be personal data outside the installation's control. The neutral offline page covers the practical case (subway, elevator) |
| **Relaxing `SameSite` on the session cookie** | Doctrine requires `SameSite=Strict` (`CLAUDE.md`, *Stack canônica*), and the PWA needs nothing else because it opens on its own origin. If a flow seems to require a change, use an intermediate screen on the same origin instead of changing the cookie |

## Owner decisions (2026-10-20)

- **(a) Each company can configure lock-screen content.** The default is **the contact's name
  without the message text**. The company can choose to show more or less.
- **(b) Multiple companies on one device or a phone shared by multiple agents are deferred.**
  The first release assumes one agent per device.
- **(c) An installation at `http://IP`, without HTTPS, cannot install the app.** The screen
  states this clearly instead of offering a button that does not work.
- **(d) The app icon and name belong to the INSTALLATION**, not the organization (D5).
- **(e) No store listing (Play Store) in the first release.**

## Phases

| Phase | Name | Scope |
| --- | --- | --- |
| **F0** | Correct notifications | Existing notifications comply with decision (a); tapping a notification opens the right conversation; the notifications screen explains what is and is not available on that installation |
| **F1** | Install and notify | Kit-generated VAPID pair that is never rotated (D6); complete manifest (`id`, `description`, colors, `maskable` icon); iPhone icon (`apple-touch-icon`, not yet declared by `app/layout.tsx`); guided installation screen for each platform (Android, iPhone), with the warning from decision (c); a service worker that **always** shows a notification on push — today `public/notify-sw.js` skips it when a window is visible, but Safari requires a notification for every push; neutral offline page (D4) |
| **F2** | Customer service on mobile | Full-screen conversations; touch-friendly composer (virtual keyboard, attachments, audio); consistent back navigation between the list and conversation; iPhone audio recording and playback; retry for failed messages |
| **F3** | Pipeline and calendar | Move leads between stages without dragging (touch menu); “minhas tarefas”; contacts as cards |
| **F4** | Manager tools and polish | Manager screens on mobile; polish the remaining surfaces |

**F1 requires real-device verification.** CI has neither a VAPID pair nor a phone, so a passing
`e2e` check does not prove that the notification arrives. F1 requires versioned evidence in
`evidence/<data>-<entrega>/` from a **real Android device** and a **real iPhone** (with the app added
to the home screen), on a fresh HTTPS installation: follow the guided install, open the app from
the installation-branded icon, receive a notification with the app closed and the screen locked
showing the content required by decision (a), and tap it to open the conversation.

## Consequences

- **Mobile becomes a first-class interface for agents.** Complex configuration is still
  designed for large screens, but never blocked on mobile. Document 07 was revised alongside this ADR.
- **One codebase, one deployment.** New screens do not need a separate mobile version; they
  also need to be verified at phone widths.
- **F1 changes the kit.** Generating the VAPID pair in `install.sh` and `update.sh` falls under
  rule 15 of the *Definition of Done*: existing installations must receive the change without
  manual edits, and `pnpm test:shell` must run. The change is visible to operators, so it needs a
  fragment in `.changes/`.
- **Installations without HTTPS get neither the app nor push** — and the screen explains this
  rather than leaving operators to discover it by trial and error.
- **No store listing, no developer account per reseller.** A future store listing would use a
  wrapper (TWA) around this same PWA and require a new decision.
- **Out of scope until separately decided:** multiple companies per device (b), offline data,
  and a native app.
