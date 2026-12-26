# Operations

## Local data and secrets

The default data directory is `data/` below the checkout. Set `DATA_DIR` to an independent local path if needed. Keep real keys and configuration in the ignored `.env` file. The server binds to IPv4 loopback, checks Host and Origin and restricts media access. Use separate ports and data directories when running two installations.

Set the ElevenLabs API key and selected voice identity in `.env` if generating new narration. An exact script, voice, model and settings match can reuse cached narration. New synthesis requires a current quote and authorization. A pending reservation after an ambiguous failure must be reconciled with provider billing before manual recovery.

## Media and soundtracks

Supply media whose rights permit your intended use. Annotate reliable source context and capture dates. Keep media, model weights, generated exports and caches in the local data directory.

The optional default soundtrack is described by the hash-pinned catalog in `assets/studio/music/approved.json`. Obtain the recording independently from the credited source, review its license, and place the exact bytes in the configured remote audio cache under the catalog's relative path. The system checks its hash and writes attribution. Missing or mismatched bytes yield a narration-only export.

For local audition previews, optionally set `STUDIO_PREVIEW_PROJECTS` to up to two comma-separated IDs of completed local projects containing narration and timeline files. Previews reuse existing narration.

## Fonts and models

Install licensed Baskerville Old Face, Franklin Gothic Demi Cond, Segoe UI Semilight and Segoe UI Semibold from an existing licensed Windows/Office installation. The font provenance files record the approved family names and measurement identities. Proprietary font binaries are excluded.

`npm run studio:setup` creates a local Python environment, installs pinned requirements and downloads model files. CLIP and Florence repositories are revision-pinned; Florence setup checks Git/LFS identities. Optional `STUDIO_PYTHON` selects an existing compatible Python environment. The application requires Windows English OCR for text observations.

## Public deployment

Deploy only the standalone showcase build to a static host or GitHub Pages. A future film demonstration requires per-asset rights evidence and credits for every photograph, recording, narration and typeface. Keep the production backend and media library private.
