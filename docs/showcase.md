# Engineering showcase

[Live showcase](https://kerwinlarrobis.github.io/dark-archive-studio/) · [Download portable site](https://github.com/KerwinLarrobis/dark-archive-studio/releases/tag/showcase-v1)

The original Engineering exhibit retains the case selector, 18 passages and 35 numbered source records from Isdal v2, Tylenol v3 and Radium v1. CLIP scores, Florence observations, OCR snippets, source dimensions, layer events, timed words, recorded editorial decisions and music gain points are the original reviewed production snapshots. The time cursor advances on the original frame grid. It does not reconstruct a film.

## Public media availability

The Radium Girls source 11 is a cropped derivative of the circa-1922 U.S. Radium Corporation factory photograph identified as U.S. public domain in the [NIST catalogue](https://www.nist.gov/image/radium-girls-work) and [Wikimedia Commons record](https://commons.wikimedia.org/wiki/File:USRadiumGirls-Argonne.jpg). The displayed derivative is the exact approved study asset. SHA-256: `c5f54b08c8cca5caa9227aca0d5fbc4eb4a77550fce9102dcc646a9080316bea`.

The other 34 original photographs and all three finished exports remain unavailable while the rights of their constituent images and narration are unresolved. Their numbered slots preserve source positions and recorded measurements. Object and regional overlays on unavailable slots identify recorded coordinates independently of the unavailable pixels.

Original soundtracks: [Intervention (No Piano Melody)](https://www.scottbuckley.com.au/library/intervention/) and [Undertow](https://www.scottbuckley.com.au/library/undertow/), both by Scott Buckley under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The productions used edited excerpts, EQ, fades and adaptive gain. The recordings are excluded from the public exhibit.

## Portable site

The release ZIP contains the static site entry point and its bundled CSS, JavaScript and cleared image. The `gh-pages` branch also contains the same files.

1. Download and extract the ZIP into an `engineering/` folder in the personal website's static directory (for example, for deployment at `https://kerwinlarrobisjr.com/engineering/`).
2. Serve that folder using the site's ordinary web host. Open `engineering/index.html` or `engineering/` when index routing is supported.
3. Link to the directory from the portfolio, or embed its URL in an iframe sized to the page layout.

Assets resolve relative to the site entry point, so the exhibit also works below a project-specific URL. No backend, models, environment variables, external API keys or production files are needed. The HTML content security policy disables network connections and permits only local scripts, styles and media. Source links are normal user-initiated navigation.
