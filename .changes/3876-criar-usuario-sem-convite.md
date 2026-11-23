---
impacto: capacidade_nova
secao: adicionado
titulo: Teams can create users with temporary passwords without email invitations
---

The Team screen now offers "Criar usuário com senha": enter a name, email, and
role. The account is ready and confirmed immediately, with a temporary password
that the system generates and displays only once, right after creation. No email
is sent, so this works on installations without SMTP.

The user signs in with the temporary password and must choose their own password
on first sign-in. Until then, they only see the password change screen, and the
server rejects their API requests.

For security, this option is only visible to the installation owner or to the
company administrator in a single-company installation. In a multi-company
installation, company administrators still use email invitations. Attempts are
also limited per company. Invitations work as before: invited users aren't
required to change their password. No action is required when updating.

Contributed by @webtecnica (#4120), based on issue #3876.
