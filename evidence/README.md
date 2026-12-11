# evidence/ — visual evidence of CRM Vivo

Each wave has its index: `wave-0.md`, `wave-1.md`, `wave-2.md`. The PNGs are proof;
the `.md` say what each one proves, against which commit, and what turned red.

## The two types of evidence — and why the distinction is not bureaucracy

| | **REPRODUCABLE** | **HISTORY** |
|---|---|---|
| How to regenerate | run the script again | **can't do it** |
| Why | the code that produces it is still there | the code that produced that state **no longer exists** |
| Overwrite | harmless | **destroys the only copy**, leaving no trace of what was there |
| Example | `wave-2-board-after.png` | `wave-0-board-before.png` |

The **"before" of a wave becomes history the moment the wave is committed.** From
From there, that PNG is the only witness to a state that no one can rebuild anymore —
nor with `git checkout`, because the board depends on data, build and a live server
naquele momento.

Treating historical evidence as script output is **category error**: script produces
disposable artifact; Historical record is immutable in nature.

## Protection

`tests/qa-helpers.ts` maintains the list `EVIDENCIA_HISTORICA`. Before recording, the
`guardaEvidencia()` **refuses to overwrite** one of these files — and says **which** file and
**why**:

```
[evidencia] RECUSADO sobrescrever "wave-0-board-before.png": é evidência HISTÓRICA — o
código que produziu aquele estado não existe mais, então este PNG é a única cópia e não
pode ser regenerado.
Se você realmente quer perder o "antes", rode com FORCE=1.
```

**Silently** refusing would be the same silent failure this entire delivery exists
to hunt. Refusal shouts, names the file and offers conscious exit (`FORCE=1`).

Reproducible evidence continues to overwrite without friction — the guard only applies to the list.

## How evidence is born

All PNG here came from browsing **as user**: login via screen (with MFA when the role
requires), clicks to destination, zero direct URL navigation, and zero API assertion
treated as evidence. The capturers:

| Script | What it produces |
|---|---|
| `tests/capture-wave-0.ts` | board baseline (**historical**) |
| `tests/capture-wave-1.ts` | the 4 scenarios of owner-agent + ax + avatar parity |
| `tests/capture-wave-1-bulk.ts` | mass assignment on agent owner lead |
| `tests/capture-wave-2.ts` | constant height gate, element budget, ax |
| `tests/compose-before-after.ts` | the before/after side by side (scenario 8) |

`tests/capture-wave-2.ts` has two modes that audit the **instrument itself**:

- `DEMO=1` — prints the failure message without a browser, to review the **format** of the
report before you need it;
- `SELFCHECK=1` — inflates a card via CSS and **requires** the gate to fail. Gate that only went
visa passing is a stamp, not a gate.
