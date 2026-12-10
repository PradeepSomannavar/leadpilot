# B2B links through the screen — issue #3198, slice 1

The images below come from `tests/e2e/b2b-links-through-screen.spec.ts`: Playwright
in a local bank of `baseline.sql`, with test data (`Família E2E …`,
`…@exemplo.test`). Each run rewrites them.

Proposal in slices: @paulolimajr77, at #3198. Measured analysis that recommended the
slice 1 first: @webtecnica, in the same issue.

## 1. Module off: nothing changes

- `1-contact-off-module.png`: the contact file without the "Person" card and
without any requests to B2B routes.

## 2. By the person's record

- `2-contact-without-person.png`: module connected, the lead of WhatsApp still has no person.
- `3-person-add-company.png`: "Add to a company" with role and decision maker.
- `4-person-enabled.png`: the person with the company and phone number connected.
- `5-contact-with-person.png`: the contact file shows the person and company.
- `6-company-with-person.png`: the company profile shows the person.
- `7-company-desvinculada.png`: "Remove" undoes the link; person and company remain.

## 3. Manual registration (company → person → contact)

- `8-company-create-person-through-footer.png`: name that does not exist; the footer button
becomes "Create new person: <nome>".
- `9-company-decision-maker-edited.png`: "Edit" corrects the forgotten decision maker.
- `10-person-new-contact-phone-and-email.png`: new phone opens "New contact"
with the email in the same registration.
- `10b-person-phone-and-email.png`: the contact created, already linked to the person.
- `10c-company-grouped-by-person.png`: at the company, telephones and emails
grouped by person.

## 4. WhatsApp Lead

- `11-contact-create-person.png`: "Call a person" opens with the contact name.
- `12-contact-with-created-person.png`: the person created and the number linked to them.
