---
impacto: capacidade_nova
secao: adicionado
titulo: New "Quando um negócio for alterado" automation with a condition for the changed field
---

Editing a deal previously triggered no automation. You couldn't set up rules such as "notify the assignee when the expected date changes" or "move to the next stage when the amount is filled in."

In Automations, the "Quando um negócio for alterado" trigger now fires when deal data is edited (stage changes still use the stage trigger). In the "Nome do campo alterado · foi alterado" condition, choose which field must have changed from a list that includes title, amount, expected close date, assignee, tags, custom fields, and other deal fields. Saving a deal without changes does not fire the automation, and neither do edits made by another automation, so a rule cannot keep triggering itself.

Edits made before the update do not trigger any rules.

Contributed by @webtecnica, based on issue #1749 (#4216).
