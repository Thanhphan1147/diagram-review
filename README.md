# diagram-review

A review surface for static, rendered diagrams. A diagram is a JSON model of
boxes and text; it renders read-only on a canvas, and every element — a box, a
text box, a container or a parent — is a stable thing a reviewer can point at.
Versions are immutable snapshots registered by an agent outside this app.

**Live demo:** http://192.168.1.14:3090 — seeded with two sample diagrams
(`review-loop`, `annotation-record`); see [Demo data](#demo-data).

The UI is a **Svelte 5** single-page app (runes, no SvelteKit) built with
**Vite**, styled with plain CSS from the tokens in `src/app.css` (framed-sheet
app style: a tinted L-frame around a white sheet); the server is Express 5 with
no other runtime dependencies.

## What exists today (steps 1–2)

- **Diagram list.** Every diagram with its latest version, element count, note
  count and update time; a sidebar lists diagrams on every screen.
- **Static viewer.** The model is rendered read-only: boxes (optionally
  labelled), text boxes that wrap at their width, and nested children
  positioned relative to their parent box. Zoom controls (in / out / Fit) fit
  the scene to the canvas well; below 60% the well scrolls instead of shrinking
  text into illegibility.
- **Element selection.** The canvas stays static — no drag, no in-browser text
  editing — but every element is selectable: click/tap any box, text box,
  container or parent (or Tab to it and press Enter). Clicking the already
  selected element moves selection up to its parent. The selection panel shows
  the element's ancestor breadcrumb (jump to any parent in one click) and the
  notes written on that element. An element with notes carries a small count
  badge on the canvas. On wide screens the panel is a rail beside the canvas;
  below 980px it opens as a bottom sheet for the selected element.
- **Notes.** Selecting an element shows its existing annotations and an
  **Add annotation** button; notes can be edited and deleted from the panel
  (delete asks for confirmation). One note type, bound to one element of one
  version. Notes on an older version are read-only — the panel shows them but
  hides add/edit/delete and the API refuses writes with `409 version_not_head`.
- **Versions.** A version strip on the viewer and a History sheet; an older
  version opens read-only with a banner and a link back to head.
- **Add diagram.** Paste or pick a JSON model file from the dialog; the first
  version is created from it.
- **Build stamp.** `v<version> · <commit>` shows in the sidebar foot on wide
  screens and at the end of the page on phones.

The ready flag / agent-registered versions / rollback and the Hermes review
agent come in later steps.

## Model v1

A version snapshot is `{ "elements": [ ... ] }`.

| Field | Required | Notes |
| --- | --- | --- |
| `id` | yes | Stable across versions; 1–64 chars of letters, digits, `.`, `_`, `-`; unique |
| `kind` | yes | `box` or `text` |
| `x`, `y` | yes | Coordinates; for a child, relative to the parent box's top-left |
| `width` | yes | > 0 |
| `height` | box: yes, text: optional | > 0; a `text` element without one is measured from its text |
| `text` | box: optional, text: required | Up to 2000 chars; a box with children draws its label top-left, a leaf box centres it |
| `tone` | no | `neutral` (default), `accent`, `muted`, `warn` |
| `parentId` | no | Another element's id; the parent must be a `box`; no cycles; max depth 8 |

Limits: 500 elements per version, coordinates within ±100000, ids unique. The
validator rejects unknown fields so a typo in an authored version fails loudly
instead of silently dropping an element.

Annotations are `{ id, versionId, elementId, comment, createdAt, updatedAt }`:
one note type, bound to an element of an immutable version — no text ranges.
Ids are `a1`, `a2`, … and are never reused. Writes are only accepted on the
head version; notes on older versions are read-only.

## API

- `GET /api/health` → `{ ok, diagrams }`
- `GET /api/diagrams` → `{ diagrams: [{ slug, title, head, versionCount, elementCount, annotationCount, updatedAt }] }`
- `POST /api/diagrams` `{ title, model: { elements }, slug?, note? }` → `201 { diagram }` | `400 invalid_model` / `invalid_title` / `invalid_slug` | `409 slug_taken`
- `GET /api/diagrams/:slug` → `{ diagram }` with its versions
- `GET /api/diagrams/:slug/content?version=vN|head` → `{ slug, title, version, model }` | `404 diagram_not_found` / `version_not_found`
- `GET /api/diagrams/:slug/versions` → `{ slug, title, versions }` (newest first)
- `GET /api/diagrams/:slug/annotations?version=vN|head` → `{ slug, version, isHead, annotations: [...] }` (oldest first)
- `POST /api/diagrams/:slug/annotations` `{ elementId, comment, versionId? }` → `201 { annotation }` | `400 invalid_element` / `invalid_comment` / `invalid_request` | `409 version_not_head`
- `PATCH /api/diagrams/:slug/annotations/:id` `{ comment }` → `{ annotation }` | `404 annotation_not_found` | `409 version_not_head`
- `DELETE /api/diagrams/:slug/annotations/:id` → `{ deleted, versionId, elementId }` | `404 annotation_not_found` | `409 version_not_head`

Errors are `{ "error": { "code", "message" } }`. Bodies up to 2 MB; a bad JSON
body is `400 invalid_json`, an oversized one `413 payload_too_large`. Counts
(`annotationCount`) on the list, the diagram meta and each version are computed
from the version's notes.

## Stack and layout

```
index.html            Vite entry
vite.config.js        svelte plugin, __APP_VERSION__ / __APP_COMMIT__ defines, /api dev proxy -> :3090
server/config.js      PORT, HOST, SAMPLES_DIR, DATA_DIR, dist
server/model.js       validateModel(): strict model validation + canonical form
server/store.js       per-slug file store: meta.json, versions/vN.json, annotations.json, events.json
server/api.js         /api routes + error mapping
server/index.js       createApp(), static cache headers, SPA fallback
samples/              demo models seeded into an empty store (review-loop, annotation-record)
src/App.svelte        shell (sidebar, topbar, sheet), routing loader, <dialog> sheets, toast
src/lib/DiagramList.svelte, DiagramView.svelte, DiagramScene.svelte,
src/lib/SelectionPanel.svelte, AddDiagramSheet.svelte, HistorySheet.svelte
src/lib/layout.js     pure layout math (absolute positions from parent offsets, bounds)
src/lib/api.js, router.js, state.svelte.js, format.js, icons.js
public/fonts/         self-hosted IBM Plex Sans / Mono woff2
test/                 model, store, api, static (cache headers), layout
docker/               nginx config (plain reverse proxy for now)
```

## Develop and test

```bash
npm install
npm run dev:server     # Express on :3090 (API + built dist)
npm run dev            # Vite on :5173 with HMR, proxies /api to :3090
npm run build
npm test               # node --test test/*.test.js (needs no build)
npm start              # build, then serve on :3090
```

`DATA_DIR` (default `./data`) holds the store; `SAMPLES_DIR` (default
`./samples`) holds seed models. On startup the store loads existing diagrams
and seeds any sample whose slug is not present yet — it never overwrites an
existing diagram.

## Demo data

`docker compose -p diagram-review-demo up -d --build` (with `COMMIT_SHA=<sha>`
and `DATA_VOLUME=<demo>/data`) serves the two committed samples on
http://192.168.1.14:3090:

- **Review loop** (`samples/review-loop.json`) — seven elements, one nested
  group and a text note.
- **Annotation record** (`samples/annotation-record.json`) — nested boxes
  showing the annotation shape and that any element can be annotated.

Add or replace samples in `samples/`; the seeded state lives in
`~/personal/diagram-review-demo/data`.

## Roadmap

1. **Scaffold + model + store + read-only viewer** (done)
2. **Element annotations** — select any element (leaf, text, container or
   parent) to see its notes and add one; ancestor breadcrumb; edit/delete;
   older versions read-only (this step)
3. **Hand-off** — Ready flag, agent-registered versions (`baseId` → 409),
   rollback with a reason, rejection record.
4. **Hermes review agent** — monitor script + cron job that reads ready
   diagrams and annotations, revises the model keeping element ids, registers
   the next version.
5. **Polish** — nginx gzip + micro-cache, optional tone styling, QA.

Stop the demo with `docker compose -p diagram-review-demo down`.
