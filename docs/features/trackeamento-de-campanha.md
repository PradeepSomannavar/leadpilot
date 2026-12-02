# Campaign, set, ad and placement tracking

Those who operate traffic ask “where did this lead come from?” on four levels — campaign, set, advertisement and positioning — and the contact form responds on all four, when the origin crosses over to the CRM.

This document describes the entire design: the three sources of traffic that arrive at WhatsApp, what each needs, and how to configure it.

## The three sources, and what each one needs

| Source | How Origin Arrives | What the operator does |
|-------|---------------------|----------------------|
| **Conversion campaign for WhatsApp** | `referral` native in webhook (`ctwa_clid`, `source_id`) | nothing — it’s automatic |
| **Form on page** | POST directly to the webhook; `lib/webhooks/inbound.ts` accepts any key `utm_*` | put UTMs in the form fields |
| **Page with WhatsApp** button | only the TEXT of the message passes through | choose one of the two transport options below |

**Because the third source is different, and the reason is physical.** The link `wa.me` doesn't talk to the CRM: it opens the application on the person's device, and the server never sees that click. The only thing that arrives later is the text of the message — so the origin has to travel within it.

The two naive modes don't work, and this is measured, not supposed: `wa.me?utm_campaign=x` doesn't arrive (only `text` travels through the operating system, without cookie or referrer), and UTM written in loose text is ignored on purpose — the text belongs to the client, and accepting it would make anyone forge attribution.

## The two transports of the text

Both work, neither is depreciated, and the difference is who mounts the marker.

### `[ref:XXXXXX]` — the capture address (recommended)

The page button points to an address from the CRM itself instead of `wa.me`. The server stores the UTMs, generates a six-character code and redirects to WhatsApp with this code in the text:

```
Olá! Vim pelo site. [ref:K7M2P9]
```

Eleven characters in the message, and **no script on the page**. It's the same mechanism that the product already uses to capture `gclid` from Google Ads.

### `[dk1:<base64url>]` — the self-contained code

The page mounts the marker with UTMs inside it, in base64url. It doesn't need a server in the middle, and that's why it remains the solution for those who can't change the destination of the button — at the cost of around 200 visible characters in the lead message and a script on the page, because the marker has to be generated **per visitor**: two visitors coming from different campaigns cannot leave with the same marker, and a static link generates nothing.

The contract is at `lib/leads/origem-do-site.ts`.

## Why does the ref need to go through the server

The natural question is "why not leave the code ready within the link".

```
João  clica (Black Friday)  → precisa de um código, ligado a Black Friday
Maria clica (Dia das Mães)  → precisa de OUTRO código, ligado a Dia das Mães
```

A link is still text: it delivers the same value to everyone. For the code to be created on click, something has to execute at that moment — either a script on the page (the `[dk1:]`) or a redirection by the server (the `[ref:]`).

What does NOT need to be created per visitor are the UTMs: they can be fixed to the pasted URL, when each campaign has its own page or button.

## How to configure the capture address

1. In **Settings → Conversions**, section "Who arrived via the website", choose the number of WhatsApp and the text that the person will send. The text must maintain the code field.
2. Copy the address that the screen shows.
3. Paste it into the WhatsApp button on your page, instead of the `wa.me` link.
4. In the ad, put the URL macros in the parameters: `utm_campaign`, `utm_adset`, `utm_ad` and `utm_placement`.

**If the same page serves more than one campaign**, the button needs to pass on the parameters that the page received. A fixed `href` does not carry any UTM: the conversation enters, and without origin. The alternative is for the ad to point directly to the capture address, without a page in between.

## What the contact form shows

First one to exist wins, from left to right:

| Line on screen | Keys read, in order |
|-----------------|---------------------------------------------|
| Origin | `utm_source` → `ad_platform` → `source` |
| Campaign | `utm_campaign` → `campaign_name` |
| Set | `utm_adset` → `adset_name` |
| Announcement | `utm_ad` → `ad_name` → `ad_title` |
| Positioning | `utm_placement` |

Line with no value does not appear: a dash in five consecutive lines reads as a registration defect, not as "this contact did not come from an advertisement".

When the origin was **deduced by the time of the click** (see below), the Origin line gets the warning *"Probable: deduced by the time of the click. The message arrived without the link code."* — key `origem_inferida_por: "horario"` in `source_metadata`.

## When the customer erases the code

**It is a company option, and is OFF at the factory** (decision document 259). Turn on **Settings → Conversions → Trackable links**, in the key *"Deduce the origin of the site by the time of the click"* (`organizations.settings.conversions.site_origin_by_click_time`; absent = off). When turned off, the Origin remains only what has proof, and the ingestion does not even consult the clicks.

The code travels in the text, and the customer can delete it when editing the message. With the option turned on, for the **traceable link**, the ingestion then tries the time: **new** contact (first incoming message), **without** any origin (neither advertisement nor website), and a **unowned** traceable link click in the last 10 minutes (`JANELA_DO_CLIQUE_MINUTOS`) to the **same number** that received the message → the contact receives the origin of that click, marked as deduction.

- **It's a guess, not proof.** Whoever clicks and gives up, or the old customer who uses the button (his message is not the first, so the click remains without an owner), leaves an orphan click; the next new contact on the same number, within the window, inherits that campaign without ever having seen the site.
- With more than one candidate click, the most recent one counts, but only the UTMs on which everyone agrees: "it came from the website" is certain, "from which campaign" is only without a doubt.
- **The code defeats the deduction.** The deduction only records the `contact_id` in the click and leaves `matched_at` null; whoever arrives later with the `[ref:]` of that click still consumes it.
- **When the code proves another owner, the deduction is undone.** The `casarClickRef` reads who had reserved the click and calls `desfazerOrigemDeduzida`: the guess contact returns to the `source` from before (`origem_inferida_source_anterior`), loses the origin keys and the UTMs, and the card that copied the origin loses the `source`, the metadata and the "Site" tag. What already came out because of the hunch (webhook of the card that was created) will not come back.
- **Out of purpose:** the Google Ads click (the `gclid` becomes a conversion, and conversion is not determined by guesswork) and the capture address without a traceable link.
- By the way, the common case — no pending clicks — costs one query per message without code; The key is read within 30 seconds per organization.

## Declared limits

- **The origin is only valid for the FIRST message from the contact, and does not overwrite the first ring.** Testing with a number that is already an old contact does not print anything — it seems like a defect, it is the rule working. Whoever arrived from a paid ad first keeps the paid ad; whoever arrived at the site first maintains the site.
- This rule describes the **role displayed in the contact**. The [LeadSubmitted per click CTWA received](feature-a-leadsubmitted-ctwa.md) maintains a separate ledger: a new valid `ctwa_clid` can generate another conversion without changing the first tap or creating another card.
- **A ref is only consumed once.** The same text forwarded does not become the attribution of whoever received it.
- **Positioning does not exist in click-to-WhatsApp.** The platform only exposes *placement* in aggregated insights breakdown, never per individual click.
- **Capture failure never turns into an error screen.** Every bad path from the capture address returns WhatsApp — without the code, if applicable. Ad clicks are money spent: losing attribution is acceptable, losing leads is not.
- **Client text is untrusted input.** The list of accepted keys is closed (`CHAVES_DE_UTM`), with a cap per value; what is not a campaign key does not cross, by construction.

## Where does this live in the code

| Ask | Archive |
|------|---------|
| Contract `[dk1:]` and the list of keys | `lib/leads/origem-do-site.ts` |
| Short code mechanism (generator, pattern) | `lib/plataformas-de-anuncio/captura-de-clique.ts` |
| Par ref↔UTM (consumo) | `lib/plataformas-de-anuncio/meta/captura-de-clique.ts` |
| Par token↔gclid (Google Ads) | `lib/plataformas-de-anuncio/google/captura-de-clique.ts` |
| UTM capture address | `app/api/v1/anuncios/meta/[org]/route.ts` |
| gclid capture address | `app/api/v1/anuncios/google/[org]/route.ts` |
| Consumption at intake | `lib/channels/pos-entrada.ts` (`guardarOrigemDaPagina`) |
| Deduction for click time | `lib/leads/origem-por-horario.ts` |
| Screen | `app/app/settings/conversoes/` |
