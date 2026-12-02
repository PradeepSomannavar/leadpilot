# Directory submissions

Open source software directories are the plan's most underrated **GEO** lever: research measured that **85.7% of the citations an LLM makes about a brand point to domains it does not control**, and these directories are among the most cited when someone asks "what is the best open source alternative to X".

Don't expect direct traffic — there is no public study that quantifies visits from awesome-lists. The payoff is being citable by third parties.

---

## 1. awesome-selfhosted ⏳ locked until 11/27/2026

**308.6 thousand stars.** It is the most important directory in the category.

⚠️ **Do not submit yet.** The PR template literally requires:

> *"Any software project you are adding was first released more than 4 months ago."*

The repository was created on **04/28/2026**. v1.0.0 was released on **07/27/2026**.

**Valid for 11/27/2026, not 08/28.** The rule says *released*, not *created*, and it is the release that the reviewer can check without leaving the page: the Releases tab shows a single entry, and in August it will still say "1 month ago". Rejection there is not private — it stays in the PR thread, indexed, in the domain with 308 thousand stars, read exactly by the audience we want. Waiting four months costs less than that.

There's no way to speed it up honestly: the "first release" is a fixed date in the past. Cutting new releases now doesn't move the first one.

**The vacancy is worth the wait.** The `Customer Relationship Management (CRM)` tag currently has **two** projects — `django-crm` and `espocrm` —, and **none** with WhatsApp (checked on 07/28/2026). It's not a crowded shelf where we would turn over just one more item.

**How it works:** the submission **doesn't** go in the README. It goes as a YAML file in [`awesome-selfhosted-data`](https://github.com/awesome-selfhosted/awesome-selfhosted-data), in `software/deskcommcrm.yml`, one item per PR, filename in kebab-case.

**Input ready:** `docs/growth/awesome-selfhosted-deskcommcrm.yml`. Just copy the content below the comments. The tag and platform names were checked on 7/28/2026 against the `name:` field of each file in their repository — **not** against the file name, which is different (`customer-relationship-management-crm.yml` declares `Customer Relationship Management (CRM)`). Referencing by file name is the most common rejection.

Two fields that the file **doesn't** take: `stargazers_count` and `commit_history` are injected by a bot after the merge.

> `depends_3rdparty: true` is correct and deliberate: the agent relies on an external LLM provider. Declaring this is a requirement of the directory and, in our case, it is also consistent with the project's stance — omitting it would be the type of half-truth that the repo doctrine does not allow.

**Their PR Checklist** (all need to be true on the day): one item per PR · actively maintained project · working installation instructions · no duplicates in open or closed issues/PRs · optional fields and comments removed.

---

## 2. opensourcealternative.to 🟡 cost decision

**Web form.** Fields: email, alternative website, name, repository, proprietary software website, owner name.

Criteria: be open source · be an alternative to proprietary software · actively maintained · self-hosted. **We fulfill all four.**

**The decision is one of cost:**

| | |
|---|---|
| **US$29** | review in 48 hours |
| **Free** | queue of 6+ months |

**I recommend paying.** Six months of queuing is too long for a campaign, and this is one of the domains that appears on the first page when searching for "best open source CRM" — in other words, it's citation material for LLM, which is exactly what we're buying. $29 is the cheapest item in the entire plan.

**How to complete** — submit once per competitor, starting with the one with the highest search volume:

| Proprietary software | Website |
|---|---|
| Kommo | kommo.com |
| Intercom | intercom.com |
| Octadesk | octadesk.com |

Alternative name: `DeskcommCRM` · Repository: `https://github.com/melgarafael/DeskcommCRM`

---

## 3. AlternativeTo 🟢 you can go now

Requires website account. No cost, no age lock.

- **Name:** DeskcommCRM
- **Category:** CRM / Customer Support
- **License:** Open Source (MIT)
- **Platforms:** Self-Hosted, Web, Docker
- **Alternative to:** Kommo, Intercom, Octadesk, HubSpot, Zendesk
- **Description:** *Open-source AI sales OS for WhatsApp. AI agents answer, qualify and move deals inside a CRM you host yourself. Multi-tenant with row-level security, LGPD by design, MIT-licensed with no paid tier.*

---

## 4. LibHunt 🟢 you can go now

Automatically indexes from GitHub and accepts submissions. No cost.

**Submission path:** there is no separate "add project" in evidence. The documented path is to open an already listed project that is similar, click on **Suggest alternative** and send the URL of our repository. There is also a form at `libhunt.com/site/project_submit`.

⚠️ **Calibrated expectation:** their ranking is driven by mentions and repository activity, not listing. Being there, alone, moves little. It's a cheap item to make, not a lever.

⚠️ LibHunt's category sites (including `selfhosted.libhunt.com`) mirror *awesome* lists. **Not confirmed** if the self-hosted one is generated from `awesome-selfhosted` — the site returns 403 for automation and the poll did not close. If so, we'll get in there for free along with the November PR, and submitting now is redundant. Check manually before spending the effort.

The repository's topics are already saturated (20 out of 20 used), which is the source they read.

---

## 5. Evaluated and discarded

Registered for no one to revisit:

| Directory | Why |
|---|---|
| [`btw-so/open-source-alternatives`](https://github.com/btw-so/open-source-alternatives) | **Abandoned.** 8.6k stars attract, but the last merge was in **November 2024** and there are **37 PRs open** with no response since then. The CRM section has a single entry. PR there is work that no one reads. |
| `awesome-crm` | **Does not exist** with relevant weight. The largest that bears this name has 6 stars. |

---

## What NOT to do

- **Do not pay for stars or encourage stars with gifts.** It violates GitHub's Acceptable Use Policy, and the measurement is brutal: **90.42% of repositories with a fake stars campaign were deleted** by GitHub, against 5.03% of baseline. The positive effect lasts less than two months and then becomes passive.
- **No coordinated seeding on Reddit.** AI moderation detects the pattern, the FTC treats undisclosed endorsements as a deceptive practice, and — worst of all — threads reporting astroturfing rank for brand search and **persist in AI responses**. The backfire also becomes a permanent citation.
- **Do not chase GitHub Trending like meta.** The criteria were never published. The "30 to 40 stars in 1-2 hours" threshold that the medium repeats comes from **a 2017 blog post about a single repository**.

---

*Last updated: July 28, 2026 — awesome-selfhosted dates checked against template and releases; `btw-so/open-source-alternatives` measured and discarded.*
