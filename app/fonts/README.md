# Version-controlled fonts

The `.woff2` files in this folder are loaded by `next/font/local` in `app/layout.tsx`
and `app/design/lib/fonts.ts`. They replace `next/font/google`, which downloaded
fonts from Google **during `next build`**. The CI build failed whenever the
download failed (`Can't resolve '@vercel/turbopack-next/internal/font/google/font'`).
With the font files in the repository, the build no longer needs network access for fonts.

These are **the files served by Google Fonts itself**, without any changes on our
part. The families, weights, axes, and character coverage are the same as the
files `next/font/google` downloaded.

| File | Family | Weights | Coverage | Source (fonts.gstatic.com) |
|---|---|---|---|---|
| `atkinson-hyperlegible-{400,700}-latin-latin-ext.woff2` | Atkinson Hyperlegible | 400, 700 | latin + latin-ext | `atkinsonhyperlegible/v12` |
| `ibm-plex-mono-{400,500}-latin-latin-ext.woff2` | IBM Plex Mono | 400, 500 | Latin + Latin Extended | `ibmplexmono/v20` |
| `bricolage-grotesque-200-800-latin.woff2` | Bricolage Grotesque | variable 200–800 | latin | `bricolagegrotesque/v9` |
| `plus-jakarta-sans-200-800-latin.woff2` | Plus Jakarta Sans | variable 200–800 | latin | `plusjakartasans/v12` |
| `fraunces-100-900-latin.woff2` | Fraunces | variable 100–900 + `opsz`, `SOFT`, `WONK` | latin | `fraunces/v38` |
| `manrope-200-800-latin.woff2` | Manrope | variable 200–800 | latin | `manrope/v20` |
| `source-serif-4-200-900-latin.woff2` | Source Serif 4 | variable 200–900 | latin | `sourceserif4/v14` |
| `ibm-plex-sans-300-700-latin.woff2` | IBM Plex Sans | variable, used at 300–700 | latin | `ibmplexsans/v23` |
| `jetbrains-mono-100-800-latin.woff2` | JetBrains Mono | variable 100–800 | latin | `jetbrainsmono/v24` |

## How to download the fonts again

The Latin-only fonts come from the CSS2 API, using the same User-Agent as
`next/font/google` (`node_modules/next/dist/compiled/@next/font/dist/google/fetch-resource.js`);
the `/* latin */` block in the response points to the file:

```bash
UA='Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/104.0.0.0 Safari/537.36'
curl -sA "$UA" 'https://fonts.googleapis.com/css2?family=Manrope:wght@200..800&display=swap'
```

The two Latin + Latin Extended families come in one file each per weight. When
given a User-Agent without `unicode-range` support, the old CSS API returns
a `woff2` containing both subsets (and without hinting, as with Chrome):

```bash
UA='Mozilla/5.0 (Macintosh; Intel Mac OS X 10.10; rv:40.0) Gecko/20100101 Firefox/40.0'
curl -sA "$UA" 'https://fonts.googleapis.com/css?family=Atkinson+Hyperlegible:400,700|IBM+Plex+Mono:400,500&subset=latin,latin-ext&display=swap'
```

## License

All families are distributed under the SIL Open Font License 1.1. See the
license text and copyright notices in [`OFL.txt`](OFL.txt).
