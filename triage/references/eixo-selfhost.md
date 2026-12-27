# Self-host axis — the value translated into check

> Pull on pass 2 when the PR touches schema, env, dependency, infra or anything that declares
> success. This axis is **veto, not weighting**: a PR can be technically impeccable and fail
> here.

## The fact that generates all the rules

DeskcommCRM monetization is **not a subscription**. It is a self-host on VPS, with HostGator as a partner.
Whoever installs it on a VPS is the customer who pays — and he installs it alone, without anyone looking.

Two consequences that change what "good code" is here:

1. **The installer is the product**, not a prerequisite to it. Installation defect is abandonment, not
   ticket.
2. **The kit only applies `supabase/baseline.sql`.** Does not apply `supabase/migrations/`. This single fact
   already answers half of the questions below.

## The four questions

### 1. Does the schema change reach the client?

If the PR changes the schema and was **only** for `supabase/migrations/`, it doesn't arrive — not even during installation
new (which applies the baseline), nor in update (which re-applies the baseline). **Blocker.**

The baseline appendix must be **idempotent and self-healing**: `add column if not exists`,
`create ... if not exists`, `create or replace function`. And if the change adds constraint, the
existing data needs to be corrected **before** it — otherwise the `update.sh` of a clone with data
Dirty things break, and they break in someone's house.

### 2. Fresh install still working?

Env var new **required** without default breaks the first deploy. The question is not "does it work on my
machine" — is "works on a machine where no optional variables are filled".

Test with the **missing** optional envs. It's the real state of a first deploy, and it's where the
worst first impression defects. It's already happened: an email invitation that never went out because the
installer did not record the email provider key in `.env`.

### 3. Is the model still standing?

Reprove, with explanation and without drama:

- dependency on paid service **obligatory** for the installation to work;
- something that only works on Vercel (or any specific PaaS);
- feature that assumes multi-tenant SaaS hosted by us;
- significant increase in RAM/CPU requirement without justification — customer's VPS is small.

None of this is bad in itself. It is incompatible with **this** model, and the reason is explained in one sentence to the
contribuidor: *"here the one who pays the bill for the machine is the one who installs it"*.

### 4. Does the probe measure the user's path?

The **glitch-in-green**. Anything that declares success — `healthcheck`, script end message,
green connection ball on the screen — needs to measure the path the user uses, not an internal path
conveniente.

Real case: `Instalação concluída! Acesse: https://$DOMAIN` with the site unreachable from outside, because the
probe rotated inside the container. The installation "was" broken.

In a self-host product this is the most expensive class of defect, because there is no one monitoring it: the
The customer simply concludes that the product does not work, and leaves without opening an issue.

## How does this become text in the verdict

Don't treat the axis as bureaucracy. The contributor almost always doesn't know it exists — it's not in the
CONTRIBUTING in an actionable way. Explain **why** along with the request:

> "This also needs to go to `supabase/baseline.sql`. The reason is not bureaucracy: the kit that installs
> on a VPS it only applies the baseline, so as it stands your correction would not reach any
> self-host user — who is the one who pays for the project. I'll show you the format: <link para exemplo>."

And if the axis is not documented in the place it would look, **fix the documentation there
movement**. The pass 10 rule applies here in its entirety: you don't charge someone for a rule that hasn't been mentioned.
