# Visual evidence of the extension bench

Captures from 14/Sep/2026, synthetic data only. Extracted from the final round of five Playwright journeys on Chromium and inspected by the main agent. These are proofs of the experimental interface; they do not show a marketplace or the extensions journey integrated into the CRM.

The browser started the three real tests, compared the displayed result with the backend and the persisted file, reloaded the screen and went through missing environment, lost connection and lost response after acceptance. The additional review checked process controls and request reconciliation. Results, limits and next steps in PROG-020 *(internal decision document)*.

## Three real results on screen

![Desktop console with the three tests completed](bancada-desktop.png)

The details are collected, the main result is readable and the limits of each test are visible. The top warning identifies the experimental range.

## Narrow screen

![Console on a narrow screen, with accessible buttons and results](bancada-mobile.png)

Inspection found no horizontal cropping, hidden buttons, or overlapping text in this capture. Keyboard navigation was exercised by the browser.

## Start accepted, response lost

![Uncertain confirmation warning after loss of start response](start-uncertain.png)

The capture shows the interval in which the backend has already accepted the request and the screen is still searching for the receipt. Previous results are still identified by the time of the round; the buttons are unavailable while the new request is reconciled. The test released the consultation and confirmed the arrival of the real result, the removal of the warning and the idempotent resend.
