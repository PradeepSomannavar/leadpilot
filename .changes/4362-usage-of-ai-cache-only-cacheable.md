---
impacto: nada_mudou
secao: corrigido
titulo: The cache hit rate on the AI Usage screen only counts cache-eligible calls
---

The screen used to divide cache reads by the input tokens from all calls in the
period. Calls with fewer than 1,024 input tokens are never cached (classifiers,
field checks, and short extractions), so they counted toward the denominator
but could never contribute to the numerator. This lowered the rate: in the
issue's example, it was 8.2% overall versus 50.0% for cache-eligible calls alone.

The rate now uses the same cutoff as the "cache hit de prompt abaixo do alvo"
alert (`lib/ai/cache-de-prompt.ts`): `fn_uso_de_ia` also returns
`chamadas_cacheaveis`, `input_tokens_cacheaveis` e `cache_read_tokens_cacheaveis`,
and the card uses those figures for the calculation. Cost, token, and latency
totals still cover all calls. Only the cache hit rate calculation changed.
