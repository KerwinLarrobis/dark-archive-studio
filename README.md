# Dark Archive Studio

**Local-first documentary production from a researched narrative and archival media.**

Studio transforms a structured brief and an unordered collection of photographs and clips into a narrated vertical documentary. The engineering challenge is to identify relevant visual evidence, allocate limited screen time, preserve photographic context, synchronize edits to speech, and validate the finished film on modest desktop hardware.

**[Live Engineering Showcase](https://kerwinlarrobis.github.io/dark-archive-studio/)** · [System architecture](#architecture) · [Setup and execution](#setup)

## Demonstration

![Original three-case Engineering exhibit](docs/engineering-preview.png)

- [Explore the live interactive showcase](https://kerwinlarrobis.github.io/dark-archive-studio/) with the original Isdal Woman, Tylenol Murders and Radium Girls case selector, production observations, rankings and recorded timeline.
- The exhibit displays the 35 original archival photographs and all three approved films alongside their recorded measurements, detection overlays, ranking and editorial decisions. The source materials appear in their technical-analysis context; see [showcase provenance and credits](docs/showcase.md).
- Explore the [fictional production brief](examples/station.brief.json) and its [authoring guide](docs/production-brief.md).
- The main source branch contains no production media library, private archives, model weights or personal configurations. The isolated showcase assets are distributed through the Pages branch and portable showcase package.

## Architecture

```mermaid
flowchart TD
    A[React: JSON brief and user media] --> B[Express / Zod validation]
    B --> C[Hash-addressed intake and job queue]
    C --> D[Python: CLIP / OpenCV / Windows OCR]
    D --> E[Node: Florence-2 / regional CLIP]
    E --> F[Source-aware constrained sequence planning]
    C --> G[Narration cache / authorized ElevenLabs]
    G --> H[Provider timestamps / Vosk alignment]
    H --> F
    F --> I[Timeline, camera paths and editorial review]
    H --> J[NumPy features / adaptive mix]
    I --> K[FFmpeg render]
    J --> K
    K --> L[Decode, coverage, timing and audio validation]
    L -->|Recoverable defect| I
    L -->|Verified export| M[MP4, captions and project records]
```

Model workers execute sequentially to limit memory use. Cached observations bind source bytes, model, implementation and runtime versions. The planner saves selected and rejected alternatives with their evidence.

## Implemented capabilities

| Area | Technology and implementation |
| --- | --- |
| Vision | Quantized CLIP ViT-B/32 ONNX embeddings, Florence-2-base-ft descriptions and mirrored-view object localization, regional similarity, Windows OCR, OpenCV and Pillow |
| Editorial planning | Weighted photo ranking, whole-story beam search, required-asset allocation, protected callbacks, exposure budgets and bounded recovery |
| Cinematography | Independent 2D photographic layers, eased paths, protected source regions, transitions and speech-timed graphics |
| Audio | Vosk acoustic alignment, exact narration caching, NumPy spectral and rhythmic features, passage selection, gain automation, EQ, crossfading and ducking |
| Delivery | FFmpeg H.264/AAC, ASS/SRT/WebVTT captions, full decode, duration checks, sampled source coverage and recoverable render retry |
| Application | React, TypeScript, Vite, Express, Zod, serialized asynchronous jobs, atomic file persistence and loopback security |

Studio uses pretrained local vision and speech recognition models. New narration uses the external ElevenLabs API only after authorization. Editing, digital signal processing and validation use conventional algorithms. The previous workspace retains optional discovery and external provider integrations.

## Setup

Use 64-bit Windows, Node.js 24.13.1, npm 11.8.0 and Python 3.13.9 on PATH.

```powershell
npm ci
npm run build
npm start
```

Visit http://127.0.0.1:4000. Studio starts with a fresh local data directory. Copy `.env.example` to `.env` if configuration is required. Use a distinct `DATA_DIR` and `PORT` for an independent installation.

For local visual inference and acoustic alignment:

```powershell
npm run studio:setup
```

Setup installs pinned Python packages and downloads the CLIP, Florence and Vosk models. Allow several GB of free space for dependencies, models and renders. Windows English OCR and the licensed installed fonts documented in [operations](docs/operations.md) are required for the production appearance.

Import a brief, attach rights-cleared photos or clips with source annotations, review coverage and the narration estimate, then generate. An uncached narration requires ElevenLabs credentials and explicit authorization. A missing soundtrack falls back to narration only.

### Standalone Engineering exhibit

```powershell
npm run build:showcase -w @dark-archive/web
```

Before building from a fresh clone, extract the three case media directories from the [Engineering showcase release](https://github.com/KerwinLarrobis/dark-archive-studio/releases/tag/showcase-v2) into `apps/web/public`. The build copies only the 41 hash-verified showcase media files. Serve the generated `artifacts/showcase-shell` directory using a static server and open `showcase.html`. This entry excludes the production API and its content security policy disables network connections. For another website, extract the portable release into a static directory and link to its `index.html`.

## Testing

```powershell
npm run typecheck:studio
npm run test:studio
```

The portable test suite exercises schema validation, geometry, source-aware selection, editorial recovery, acoustic signal processing, billing and cache guards, and API security. DSP tests require the Python environment.

The initial release passed the production build, Studio type checks, 117 TypeScript tests and four Python computer-vision tests. The standalone exhibit was checked in desktop and mobile-size browser viewports.

### Recorded results

| Measurement | Context |
| --- | --- |
| 44 / 43 / 43 ms | Three uncached two-view CLIP images, Node ONNX, four CPU threads on Core i5-8400 and 16 GB RAM. Inference only; 838 ms model load separately. |
| 11.17 / 11.06 s | Two fresh Florence CPU runs including load and integrity checks; peak process RSS about 1,966 MiB. |
| 1,371 decoded frames | Historical independent Generate run at 1080 × 1920, 30 fps; nine supplied photos, eight passages and 150.6 s fresh vision analysis; exact cached narration reused. |
| 0.96–7.23 s | Deterministic evaluation/recovery over six paired editorial cases; all ended with zero hard flags. Small reused sample. |

These recorded observations are hardware- and case-specific. Production media regression fixtures remain private.

## Limitations and licensing

Model predictions, OCR, embedding scores and sampled output checks can be wrong. Historical claims and identities require reliable sources and human review. The local application is designed for a single trusted user. The static exhibit is appropriate for public hosting.

Source is provided for portfolio review; a general source-code license has not yet been selected. Third-party components retain their own terms. See [third-party notices](THIRD_PARTY_NOTICES.md).
