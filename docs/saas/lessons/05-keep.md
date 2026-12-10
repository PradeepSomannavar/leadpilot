# Class 5 · Maintain: cost, update, backup and contract

**Delivery:** the student knows how much each client costs, updates the system without fear, has a backup
outside the VPS and a contract script to take to the lawyer.
**Reference guides:** [`../README.md`](../README.md), step 7; [`../coolify.md`](../coolify.md),
Update and Backup; [`../contract-and-lgpd.md`](../contract-and-lgpd.md).

## Cenas

1. **Who pays for IA:** customer key (BYOK) against installation key, and the monthly budget
of each company, which starts with no limit.
2. **The Usage panel:** cost per company and the exported spreadsheet.
3. **Update by button:** the "New version" footer, the "Update now" screen, the "Order
sent — waiting for the server to pick it up" (up to 5 minutes) and back, about 30 seconds
out of the air. Then the `307` in `/app`.
4. **Update via terminal**, for when the button is not at hand.
5. **What not to do in Coolify:** do not update the CRM through its panel and leave Unused volumes
and Unused networks in **Keep** cleaning.
6. **Backup:** run by hand, schedule, and take data and keys off the VPS via paths
   diferentes.
7. **Contract and LGPD:** controller and operator, the clauses, and the right way to talk about the ANPD.

## The error worth showing

Coolify cleaning with Unused volumes marked: show the screen and explain what it would delete,
**without** executing.

## Student task

A backup run by hand, the schedule checked the next day
(`ls -lt ~/deskcommcrm/backups | head`) and the completed cost per customer spreadsheet.
