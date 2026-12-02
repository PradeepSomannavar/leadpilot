# AI spending limit now actually applies

> For those who operate a DeskcommCRM on their own VPS. Written in common Portuguese, without
> jargon. If you just want the short answer, it is: **you don't have to do anything.**

## What was wrong

The **Use of AI › Budget** screen has always let you write a monthly limit of
spent and said that the AI would stop when it reached it.

She didn't stop. The number you entered was stored in one place, and the number piece
system that decides whether AI can respond looked elsewhere — a field
that no screen edited. There was a bug every now and then: **no installation
was protected**, and the screen stated otherwise for everyone.

This version connects one end to the other.

## What changes for those who already use it

**Nothing, until you decide otherwise.** Protection is **off** in all
organizations — including those that already had a number written on the screen. The one
number is still there, visible, and simply worthless until someone chooses
he is worth it.

This is deliberate. The system sets this field to a default value, so "I
I chose $50" and "I never opened that screen" are indistinguishable to the database.
data. Turning on the limit for everyone at once would turn off whose WhatsApp
never asked for anything.

**The only exception:** if you had a limit configured within the server
(a technical field called `monthly_budget_cents`, which only those who worked on the bench at the
hand has), this limit **remains valid exactly as it was**. He was
transferred to the new place, with the same number. No one has gained an ability
lock that you didn't already have.

## ⚠️ The point that demands your attention: the value is in DOLLARS

The AI provider charges in dollars, and the system has always stored the number in dollars. A
screen was writing "R$".

Anyone who read **"R$50.00"** actually had a limit of **US$50.00** — about
five times bigger than I imagined.

**Nothing has changed in your spending or your limit.** The label has changed, which now says the
verdade: `US$`. We didn't convert the currency on purpose — converting would require the
system consult a quote every day, which is one more thing to break in a
server that is yours.

**Before turning on the automatic stop, look at the number.** If you wrote "50"
thinking in reais, what is there is five times that.

## And the expense that appears on the screen?

He was wrong too, and now he's right. The old counter added up **everything
since the day of installation** and it never reset — in an installation a few months old
usage, the card compared several months of spending against a *monthly* limit. Now the
number is that of the **current month**, and it is exactly the same number that decides whether the AI
to.

## How to turn on protection if you want

Under **AI Usage › Budget**, **Edit Limit** button. There are three steps, and they
go up one at a time:

1. **Just follow along** *(it's where you are)* — the AI never stops for expenses. Do you see the
number and decide what to do.
2. **Let me know** — when the expense exceeds the percentage you choose (80%
by default), we open a notice in the Notice Center. **AI continues
   respondendo normalmente.**
3. **Stop AI at limit** — AI stops responding when the month's expense arrives
in value.

You can't jump from the first straight to the third: the system refuses. The phase of
warning is there for you to see the expense get close before it stops your
atendimento.

And, when you set up the stop, **it only starts to take effect 72 hours later**. And the
time for the warning to reach you before any conversation stops. If you have
If you're in a hurry and know what you're doing, check **"Start now"** in the same
dialogue.

The minimum threshold to warn or stop is **$1.00 per month**. Below that is not
budget for a service — it is a typing error, and a typing error does not
can shut up your AI. If you just want to follow without any limits, the right option
It's **Just follow along**.

## What happens when AI stops

It doesn't disappear, and the customer on the other end doesn't keep talking to themselves.

Conversations that were being answered go to the **service queue
human**, and a warning appears in the Center explaining why. Someone on your team
need to answer — it is the cost of the stop, and it is written in the option itself
before you choose.

To return a conversation to automatic answering, use **"Return to automatic"** in the conversation header.

**Attention to this part:** increasing the limit (or turning off the stop) prevents stops
**news**. He **doesn't** return conversations that have already stopped on his own - each
turn the button, one by one.

## If something goes wrong in the middle of the night

There is an emergency key in the server's `.env` file:

```
AI_BUDGET_ENFORCEMENT=off
```

With it, and after restarting, **no limits to anything**, in any
organization, regardless of what is chosen on the screen. There is also a
middle ground, `AI_BUDGET_ENFORCEMENT=avisar`, which downgrades every stop to a warning.

The key only knows how to **loosen**: it never turns on a protection that no one chose. THE
default value is `on`, which just means *"respect what each organization
chose"* — and, as everyone is born with "Just follow along", `on` doesn't care at all.

When the key is loosening, the card on the screen **warns**, with the name of the variable.
A control that the server silently ignores is worse than no control at all.

## Smaller things that came out together

- **The "Action on reaching 100%" selector is gone.** It offered "Pause" and
"Disable" as if they were different futures. There were — nothing in the product
distinguished, and the choice had no effect.
- **Budget warnings now go off on their own** when spending returns to
below the limit, when you increase the ceiling or when the month turns. Before the
"limit reached" alert stayed on forever.
- **In admin panels**, the budget alert has stopped shouting
"critical" on a number other than that of the month; it now says the value is
accumulated and takes you directly to the customer's health screen, which shows the number
real.

## A limitation you deserve to know

The system only knows how to calculate the cost of some model families from Anthropic. Se
you have configured a template from another provider (by OpenRouter, for example), the
spending on it **does not enter the account** — and, if it is the main model, the limit
it may simply never fire.

When this happens, the card notifies you, on the screen itself, that the measurement is
incomplete and that the stop may not happen. While the price calculation is not
cover all models, **also monitor the expense on your provider's panel
IA**.

## Do you need to do something on the server?

No. Run `update.sh` as usual. No files need to be edited by hand, and
no new variables are mandatory — anyone who does not have `AI_BUDGET_ENFORCEMENT` in the
`.env` falls into the default, which is the behavior described here.
