# Email cadences — optional official module

Clipping from PR [#1738](https://github.com/melgarafael/DeskcommCRM/pull/1738), by Marcelo (@lmarceloc), according to product decision75B. The constructor and intent of the sequence come from the contributor; the integration into the module contract and the protections of this adaptation are in separate commits.

## Installation and use

The server owner installs **Email Cadences** at `/admin/modulos`, the official image storefront (ADR-0002). Does not depend on third-party HTTP catalog of packages. The update delivers the provisioner; the tables are only created when the module is installed. There is no new URL or key to fill in.

Each company administrator then turns on the feature in **Settings → Configure cadences** (`/app/settings/cadencias`). The default is off. The **CRM → Email Cadences** menu only appears after the two decisions. The assembly and registration interface is manager or higher; the subscription API maintains the source's `agent` cutoff.

Create a draft, write emails, adjust days, times and zone, and review before activating. The engine uses the email transport already configured by the server owner. Without functional transport there is no delivery: the error appears in the registration. The available variables are first name, name, segment and salesperson. Missing data does not appear as a template for the recipient: the registration ends with a visible error. There is no cashier per seller; If the business owner has an email, it is the reply-to address. The prefix `Re:` reuses the subject, without promising IMAP threading.

Under **Registrations and activity**, search for a business by title and register it. It needs to belong to the company, be visible to those who sign up (the same visibility as the pipeline: in "Just yours" mode, only the business itself) and have contact with a non-anonymized email. Withdrawal follows the same rule, and the registration list and activity only show the deals that the person sees. Blocking, personal contact and marketing refusal already registered follow the canonical vetoes of the product, checked at registration and before shipping. The opening opt-in starts unchecked: check only when the recipient has authorized tracking. Flag, instant and responsible for registration are stored. Without authorization, the email does not contain a pixel and the RPC does not register an opening. Automatic opening of the provider can count; It is not proof of human reading.

The cadence list and subscriptions allow you to load previous pages. In each entry, **View History** shows the actual events with date/time and pagination; the active queue also reports the next scheduled execution.

Cron walks the queue every minute. Email only goes out within the configured window and days. The wait and task deadline use the Brazilian business day calendar already present in the source, in the cadence time zone and preserving the local time; the opening condition uses calendar days, explained on the screen. The signal must have been registered by the branch deadline; cron delay does not transform late opening into on-time opening. The ceilings are attempts per fixed 24-hour window: the value of this cadence is `CADENCIA_LIMITE_EMAILS_POR_DIA` of the installation. Without Upstash, the existing limiter is per process in memory; it is not a global boundary between multiple replicas.

## Stops and preservation

Pausing the cadence or turning off use in the company preserves data and prevents future sending. Removing a subscription closes it, without deleting history. Cadence with inscriptions is not deleted: pause to preserve history and deletions. The assembly of the steps does not change while there is active registration, even in a paused cadence: finish or remove the registrations first.

Every email has a signed unsubscribe, no session and no artificial expiration. Opening and unsubscribing use different HMAC purposes. Opening the link (GET or HEAD) doesn't change anything: the email filter opens links alone, so the page only asks for confirmation, without showing the person's data. The person who unsubscribes is the POST: the page button or the email provider, through the headers `List-Unsubscribe` and `List-Unsubscribe-Post: List-Unsubscribe=One-Click` (RFC 8058), without cookies; the token is the credential. Each sending records the recipient (`email_cadence_recipients`: company, address hash, contact and registration), and the link carries only the opaque id of this record, without email in the URL. Unsubscribing interrupts the active registrations of that contact in the company and registers the deletion in a specific table (`email_cadence_suppressions`), by address and contact, even when the registration was already completed, the company was disconnected or the business was deleted. Subscribe and send decline if their contact or current address is suppressed. Suppression survives the deleted deal, cadence and contact, contact email exchange, and contact merging; just go with the company. If the link cannot be resolved, the page says that the unsubscribe was not registered, instead of confirming. Repeated POST is idempotent. Ordinary re-enrollment does not remove suppression.

The address is never stored in the clear in these two tables: it is the normalized email hash (lowercase letters, without spaces at the ends), bcrypt with a salt derived from the company over the SHA-256 of the address. There is no secret to installing this hash, because the checking and conversion of old unsubscribes takes place within the bank; Those who have the bank can confirm an address they already know, at one bcrypt per attempt, but do not list the suppressed addresses.

Anonymization closes the queue, revokes tracking and redacts subject metadata. The export LGPD includes registrations and events. Missing table is empty section; failure to read existing module aborts the collection, instead of delivering incomplete copy as complete.

## Loopback and limits

The claim reads the current state with lock and an identifier per round, after filtering enabled companies and cadences. Advancement and effects compare this possession. Creating a task and recording your receipt is one transaction, so you don't duplicate the task when you miss advance confirmation. Registration and unsubscription are serialized using the same canonical line as the contact.

Shipping records a durable reservation before calling shipping. If the process loses confirmation or fails to record progress after submitting, the next round closes the application with `cadencia_delivery_unconfirmed`, visible in the activity, and does not blindly resubmit. The screen warns that the provider may have accepted the email. The operator checks the transport and history; There is no retake action or automatic resubmission for this uncertain outcome. This does not promise exactly once delivery by the provider.

WhatsApp, response/bounce detection, click, auto-enrollment by tag/Treg, cashier by salesperson and hot lead classification are not in this deliverable. The constructor does not offer execution for these steps and activation refuses them if they come via the API. The module does not install third-party code or attach files to the email.

## Evidence from this clipping

Units, fences, bank (install/update, provisioner, RLS, LGPD), build and visual proof with test email have the results measured in the PR. Presence in the code showcase is not image publication: the final publication is from the pipeline after merge/release.
