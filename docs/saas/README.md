# Your SaaS with DeskcommCRM

This is the path for those who want to **resell DeskcommCRM as their own product**: an installation
on your VPS, several client companies within it, each paying for a plan, with its own brand.
The MIT license allows you to host for third parties, resell and charge whatever you want, royalty-free.

Follow in order. Each step points to the guide that covers it.

| # | Step | Guide |
|---|---|---|
| 1 | Understanding the model: one facility, multiple companies | [below](#1-o-modelo) |
| 2 | Hire the VPS, install Coolify, the CRM and the bank | [`coolify.md`](coolify.md) |
| 3 | First day as owner: brand, registration, email | [below](#3-primeiro-dia-de-dono) |
| 4 | Create and deliver the first customer | [below](#4-o-primeiro-cliente) |
| 5 | Charge: plans, Stripe or Asaas, delay ruler | [`billing.md`](billing.md) |
| 6 | Contract and LGPD with the end customer | [`contract-and-lgpd.md`](contract-and-lgpd.md) |
| 7 | Day to day: cost per customer, update, backup | [below](#7-dia-a-dia) |

Class outlines for those teaching this path are at [`aulas/`](lessons/README.md).

Who uses an AI assistant (Claude Code, Codex, Cursor, OpenCode or Antigravity) within
a clone of this repository has the `deskcomm-saas` guide, which walks these steps through conversation.

## 1. The model

You are the **owner of the facility**, and each of your customers is a **company** within it, with a team,
AI agents, WhatsApp and first-party data. Data from one company does not appear for another, and
this is automatically tested with each code change: the test creates two companies and checks
that one does not read the other.

**New customer is a new company on your dashboard, not a new installation.** An installation
separated by client only pays when the client demands its own domain and brand on the
login, or when it cannot go down with the others.

| | An installation for everyone | One installation per customer |
|---|---|---|
| Server cost | A VPS | One VPS per customer |
| Brand on login screen | Yours | The customer's |
| If the server goes down | Everyone stops | Only that customer for |
| Update | All at once | One at a time |

## 2. The installation

Follow [`coolify.md`](coolify.md). It installs Coolify (the panel that publishes the site and takes care of
HTTPS padlock), the CRM and the database, all on the same VPS, and it was measured end-to-end,
including updating via the on-screen button. The VPS needs **8 GB of memory** for all three
together (the account is in the guide).

Without Coolify, the shortest path is [Deploy at HostGator](../deploy-hostgator/README.md).

## 3. Owner's first day

Everything on the owner's panel, at `https://SEU_DOMINIO/admin`:

- **Brand:** name, logo and color of your product. It's worth it at the time. Each client company can also
have her brand (Settings › Brand). The rule of where the mark appears is in
  [`../white-label.md`](../white-label.md).
- **Credentials:** the support email that the customer sees on the suspended account and
charge.
- **Email:** the sending server (SMTP). Click **Save** and then **Test Connection**:
the test uses what is already saved. When installing with the bank on the VPS, then run
`bash hostgator-setup-kit/update.sh` in the system folder: this is what takes the email to the
"forgot password" and registration confirmation.
- **Registration:** who can create an account alone. *Open* serves self-service product,
*with approval* lets you filter, and *by invitation only* serves those who sell and create each customer.
Anyone with a valid invitation can enter in any mode.
- **Two-step verification** for you, in Settings › Security: the owner sees everything
  as empresas.

## 4. The first customer

1. In the dashboard, **Tenants** › **New Tenant**.
2. Fill in the name of the company, the **Corporate name** (go to LGPD's documents) and the **email of the
responsible**, which is the owner on the client side.
Never use your email: the company becomes yours and no invitation will go out.
3. With charging turned on ([`billing.md`](billing.md)), choose the **Billing Plan**:
The company starts with a free trial for the days of the plan. Without a plan, she is **exempt**.
4. The invitation is valid for 24 hours. Without an email configured, use **Copy invitation** and send the link.
5. While the client does not accept, you are a provisional administrator and can get the company ready.
To set up agents, routers and follow-ups by niche, use the guide
[`deskcomm-new-customer`](../../.agents/skills/deskcomm-new-customer/SKILL.md).

**Deleting a company** is only possible after suspending it by hand (Tenants › company ›
Suspend tenant, then Delete tenant). The access email of those who are in a company changes
in Tenants › company › Members and access emails › Change email.

## 7. Day to day

**Cost per customer.** The biggest risk is AI. With the **customer key** (BYOK, registered in the
his company, in AI Agent › Credentials), he is the one who pays the AI, and if the balance runs out, only him
to. With the **installation key** (at `.env` on the server), you are the one who pays, and a zero balance
for all customers. Each company has a monthly budget in AI Agent › Usage and budget
(`/app/ai/usage`), which starts **without limit**. The **Usage** dashboard shows messages, conversations and cost by company and exports
planilha.

**Update and Backup:** "Update" and "Backup" sections of [`coolify.md`](coolify.md). THE
Backup is not scheduled by the installer. To schedule every day at 3am, run `crontab -e` on VPS and
add the line that `hostgator-setup-kit/backup.sh` himself suggests in the header:

```
0 3 * * * cd /root/deskcommcrm && bash hostgator-setup-kit/backup.sh
```

Running through the scheduler was not checked: the next day, check with
`ls -lt ~/deskcommcrm/backups | head` if a new file has appeared. And take the copy out of the
VPS.
