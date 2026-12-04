# The command palette (⌘K) returns to fit the screen

Screenshot (DoD 12) of quick search positioning fix.

## The defect, and where it came from

The palette touched the top of the window and came out cut. The cause was not in her:
was in the input animation of the overlays that this same line of work
added while promoting the showcase keyframes.

`@keyframes ds-modal-entra` terminava em `translate: -50% -50%` — o
displacement that centralizes a common dialogue. With `animation-fill-mode: both`, the
final value of an animation **remains valid after it ends**, and therefore
this went over the `translate-y-0` of the palette, which opened attached to the top with
`top-[10%]`. Result: she was pulled half a height above her own point of departure.
ancoragem.

Before this cycle the defect did not exist because the animation classes were
**dead** — `tailwindcss-animate` is not installed, and `animate-in` /
`slide-in-from-top-[48%]` didn't generate any CSS. Resurrecting them lit the
conflict that was latent.

## O conserto, nas duas pontas

1. The palette opens **centered**, and the excess height is divided between the two
   pontas. O teto do `DialogContent` (`max-h-[calc(100dvh-2rem)]`) resolve lista
long with internal scrolling.
2. The keyframes now read `--ds-modal-x` / `--ds-modal-y`, with `-50%` as
standard. Who anchors differently declares the variable and the animation follows —
instead of imposing one's own position and breaking into silence.

## Measured, not looked at

![The command palette open and centered in the window](evidence/paleta-de-comandos-20261006/paleta-centralizada.png)

`getBoundingClientRect()` in a 900px tall window:

```
topo: 115px · base: 785px · folga em cima: 115px · folga embaixo: 115px
```

Symmetrical — which is the definition of centered, and what the capture shows.
