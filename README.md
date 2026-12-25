# diagram-review

A review surface for static, rendered diagrams. A diagram is a JSON model of
boxes and text; it renders read-only on a canvas, and every element — a box, a
text box, a container or a parent — is a stable thing a reviewer can point at.
Versions are immutable snapshots registered by an agent outside this app.

**Live demo:** http://192.168.1.14:3090 — seeded with sample diagrams
(`branching-flow`, `review-loop`, `annotation-record`); see [Demo data](#demo-data).

The UI is a **Svelte 5** single-page app (runes, no SvelteKit) built with
**Vite**, styled with plain CSS from the tokens in `src/app.css` (framed-sheet
app style: a tinted L-frame around a white sheet); the server is Express 5 with
no other runtime dependencies.

## What exists today (steps 1–5)

- **Diagram list.** Every diagram with its latest version, element count, note
  count and update time; a sidebar lists diagrams on every screen.
- **Static viewer.** The model is rendered read-only: boxes (optionally
  labelled), text boxes that wrap at their width, and nested children
  positioned relative to their parent box. Wrapping is word-aware and measured
  the same way the browser wraps: when a row wraps to more lines than the model
  left room for, the rows below it are pushed down (keeping their original gap)
  and the parent box grows to hold them, so a long line never overlaps the next
  row or spills out of its box. Zoom controls (in / out / Fit) fit
  the scene to the canvas well; below 60% the well scrolls instead of shrinking
  text into illegibility.
- **Links and auto arrangement.** A model may carry `links` (`{ from, to,
  label? }` between top-level boxes). Links are drawn as directed orthogonal
  lines with an arrowhead and an optional label chip; the linked blocks are
  **arranged automatically, left to right** in layers derived from the links
  (stored `x`/`y` of top-level boxes are ignored while links exist). Each layer
  is ordered to reduce edge crossings, and every long or backward link is
  routed through a clear corridor around the blocks or a lane in a column gap,
  so a link never runs across a block. Links never overlap each other either:
  links leaving or entering the same side of a box get their own port on a
  shared grid (exits and entries sit on different residue classes), every
  vertical lane in a gap has its own x, and every corridor its own y. Children
  keep their offsets inside their parent (pushed down where a wrapped row needs
  the room); captions (top-level text) sit under
  the graph; unlinked boxes get a trailing column. A link is selectable — click
  it (or Tab to it and press Enter) to open its notes in the panel; links
  touching the selected element highlight in the accent and a link with notes
  carries a count badge. A model without links renders at its explicit
  coordinates exactly as before.
- **Element selection.** The canvas stays static — no drag, no in-browser text
  editing — but every element is selectable: click/tap any box, text box,
  container or parent (or Tab to it and press Enter). Clicking the already
  selected element moves selection up to its parent. The selection panel shows
  the element's ancestor breadcrumb (jump to any parent in one click) and the
  notes written on that element. An element with notes carries a small count
  badge on the canvas. On wide screens the panel is a rail beside the canvas;
  below 980px it opens under the canvas in normal flow (it never covers the
  diagram) and scrolls into view when an element or link is selected.
- **Notes.** Selecting an element **or a link** shows its existing annotations
  and an **Add annotation** button; notes can be edited and deleted from the
  panel (delete asks for confirmation). One note type, bound to one element or
  one link of one version; a link with notes carries a count badge on the line.
  Notes on an older version are read-only — the panel shows them but hides
  add/edit/delete and the API refuses writes with `409 version_not_head`.
  Adding any note (element or link) clears the ready flag on the head.
- **Versions.** A version strip on the viewer and a History sheet; an older
  version opens read-only with a banner and a link back to head.
- **Ready for review.** On the head version a **Ready for review** button marks
  it as waiting for the agent to pick up; while marked, a positive pill, a
  **Not ready** button and the time show, and the list row shows a Ready pill.
  Marking and un-marking are head-only and idempotent. Adding a new note, a new
  version, a rollback or another registration clears the ready flag (editing or
  deleting an existing note does not).
- **Agent versions.** `POST /api/diagrams/:slug/versions` registers the next
  version on top of `baseId` (must be the head, or `409 version_conflict`),
  keeping element ids, storing a short note and clearing the ready flag. An
  identical model or an invalid one is `422 cannot_register`; nothing is
  written on any refusal. Version numbers are never reused.
- **Roll back with a reason.** History lists every version newest first; on a
  non-head row **Roll back** opens a sheet showing what is rejected and what
  becomes current, with a required reason. Rolling back moves the head pointer —
  nothing is deleted: the rejected version keeps its snapshot and its notes
  (read-only as before), and the next version continues numbering after it.
- **Activity and rejections.** History shows an Activity list of rollbacks
  (from → to, reason, by reviewer, date); `GET /api/diagrams/:slug/rejections`
  returns the last five, newest first, for the next agent run to read.
- **Delete flows.** History can delete a non-head version (with its notes; the
  head is refused with `422 cannot_delete_head`) and delete the whole diagram
  behind an inline confirmation.
- **Tags.** Diagrams carry free-form lowercase tags (1–32 chars of letters,
  digits, `.`, `_`, `-`; at most 12 per diagram) stored as mutable metadata on
  `meta.json` — tags are not versioned. The viewer has a tag row (add a tag,
  remove a tag with ×); the list shows each diagram's tags as chips and a tag
  filter above the list (pick one tag or several — every selected tag must be
  on the diagram; the chosen tags also live in the URL, e.g. `/?tag=flow`).
  Agents do the same over the API: `GET /api/diagrams?tag=flow&tag=agent`,
  `POST/PUT/DELETE /api/diagrams/:slug/tags`, `GET /api/tags` for the tag index
  with counts, and `POST /api/diagrams` accepts `tags` on creation.
- **Add diagram.** Paste or pick a JSON model file from the dialog; the first
  version is created from it.
- **Build stamp.** `v<version> · <commit>` shows in the sidebar foot on wide
  screens and at the end of the page on phones.

The Hermes review agent (step 6) comes next; until it exists, an operator or
`curl` plays the agent's part — the round-trip is below.

## Model v1

A version snapshot is `{ "elements": [ ... ], "links": [ ... ] }`; `links` is
optional and defaults to `[]`.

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

A link is `{ "from": "<box id>", "to": "<box id>", "label"?: string }`:

| Field | Required | Notes |
| --- | --- | --- |
| `from`, `to` | yes | Ids of two different **top-level boxes** (no `parentId`); one link per ordered pair |
| `label` | no | Trimmed text up to 80 chars; drawn on a chip beside the link |

Limits: 500 elements and 200 links per version, coordinates within ±100000, ids
unique. The validator rejects unknown fields so a typo in an authored version
fails loudly instead of silently dropping an element.

**Auto arrangement.** When a model has at least one link, the renderer ignores
the stored `x`/`y` of its top-level boxes and lays them out itself: layers from
the link graph (cycles are broken by laying one edge of the loop right-to-left),
layers ordered by barycentre sweeps plus adjacent swaps to minimise crossings,
then orthogonal routing — short links bend inside the gap between their
columns, long or backward links go around the block band through their own
corridor lane, and parallel lanes in a gap are kept apart. The result is
deterministic and never runs a link across a non-endpoint block. Widths and
heights still come from the model; a link that fails validation is rejected at
write time, not ignored.

Annotations are `{ id, versionId, elementId | linkId, comment, createdAt,
updatedAt }`: one note type, bound to exactly one element **or** one link of an
immutable version — no text ranges. `linkId` is `"<from>-><to>"` for a link in
that version's model (e.g. `"draft->review"`). Ids are `a1`, `a2`, … shared by
both kinds and never reused. Writes are only accepted on the head version;
notes on older versions are read-only. Counts (`annotationCount`) include both
kinds.

A version is `{ id, createdAt, note, elementCount, annotationCount, baseId,
isHead }` — `baseId` is the version an agent revision was generated from
(`null` for v1). The diagram meta carries `head`, `ready`, `readyAt` and the
version list; rollback events are `{ id: "e1", type: "rollback", at, from,
fromNote, to, reason, by }`, stored oldest first.

## API

- `GET /api/health` → `{ ok, diagrams }`
- `GET /api/diagrams?tag=flow&tag=agent` → `{ diagrams: [{ slug, title, head, ready, versionCount, elementCount, annotationCount, updatedAt, tags }] }`; `tag` is optional and repeatable — every given tag must be on the diagram (AND), unknown tags simply match nothing; an invalid tag is `400 invalid_tag`
- `POST /api/diagrams` `{ title, model: { elements }, slug?, note?, tags? }` → `201 { diagram }` | `400 invalid_model` / `invalid_title` / `invalid_slug` / `invalid_tags` / `invalid_tag` / `too_many_tags` | `409 slug_taken`
- `GET /api/diagrams/:slug` → `{ diagram }` with its versions and `tags`
- `GET /api/tags` → `{ tags: [{ tag, count }] }` — every tag in use with the number of diagrams carrying it, most used first
- `PUT /api/diagrams/:slug/tags` `{ tags: [...] }` → `{ diagram }` (replaces the whole set, normalized and deduped) | `400 invalid_tags` / `invalid_tag` / `too_many_tags` / `invalid_request` | `404 diagram_not_found`
- `POST /api/diagrams/:slug/tags` `{ tag }` → `201 { diagram }` when added, `200 { diagram }` when the diagram already had it (idempotent) | `400 invalid_tag` / `too_many_tags` / `invalid_request`
- `DELETE /api/diagrams/:slug/tags/:tag` → `{ diagram }` | `404 tag_not_found` | `400 invalid_tag`
- `GET /api/diagrams/:slug/content?version=vN|head` → `{ slug, title, version, model, ready, readyAt }` (ready only on the head) | `404 diagram_not_found` / `version_not_found`
- `GET /api/diagrams/:slug/versions` → `{ slug, title, versions }` (newest first)
- `GET /api/diagrams/:slug/annotations?version=vN|head` → `{ slug, version, isHead, annotations: [...] }` (oldest first)
- `POST /api/diagrams/:slug/annotations` `{ elementId | linkId, comment, versionId? }` → `201 { annotation }` (exactly one of `elementId`/`linkId`; clears the ready flag on the head) | `400 invalid_element` / `invalid_link` / `invalid_comment` / `invalid_request` | `409 version_not_head`
- `PATCH /api/diagrams/:slug/annotations/:id` `{ comment }` → `{ annotation }` | `404 annotation_not_found` | `409 version_not_head`
- `DELETE /api/diagrams/:slug/annotations/:id` → `{ deleted, versionId, elementId }` | `404 annotation_not_found` | `409 version_not_head`
- `GET /api/diagrams/:slug/ready` → `{ slug, ready, readyAt, headVersionId, annotationCount }` with `Cache-Control: no-store` and an `ETag`; a matching `If-None-Match` answers `304`. This is the poll an agent makes.
- `POST /api/diagrams/:slug/ready` `{ versionId? }` → the ready shape | `409 version_conflict` (not the head) | `404 version_not_found` | `400 invalid_version` / `invalid_request`
- `DELETE /api/diagrams/:slug/ready` → the ready shape with `ready: false` (idempotent) | `404 diagram_not_found`
- `POST /api/diagrams/:slug/versions` `{ baseId, model, note? }` → `201 { version, diagram }` + `Location …/content?version=vN` | `409 version_conflict` (stale base; the message names the head) | `422 cannot_register` (invalid or identical model) | `400 invalid_version` / `invalid_model` / `invalid_note` / `invalid_request`
- `POST /api/diagrams/:slug/rollbacks` `{ versionId?, toVersionId, reason }` → `201 { event, diagram }` + `Location …/content?version=<to>` | `409 version_conflict` (stale `versionId`) | `404 version_not_found` | `422 cannot_rollback` (target is already head) / `invalid_reason` (too long) | `400 invalid_rollback` / `invalid_reason` / `invalid_request`
- `GET /api/diagrams/:slug/events` → `{ slug, events }` oldest first
- `GET /api/diagrams/:slug/rejections` → `{ slug, rejections }` newest first, last five: `{ id, at, rejectedVersionId, rejectedNote, restoredVersionId, reason }`
- `DELETE /api/diagrams/:slug/versions/:versionId` → `{ deleted, versionId, notesRemoved, diagram }` | `422 cannot_delete_head` | `404 version_not_found`
- `DELETE /api/diagrams/:slug` → `{ deleted }` | `404 diagram_not_found`

Errors are `{ "error": { "code", "message" } }`. Bodies up to 2 MB; a bad JSON
body is `400 invalid_json`, an oversized one `413 payload_too_large`. Counts
(`annotationCount`) on the list, the diagram meta and each version are computed
from the version's notes.

## Hand-off round-trip (curl)

The product never calls a model. An agent outside the app polls `/ready`, reads
the head model and notes, and registers a revision on top of the head; the
reviewer keeps it, or rolls back with a reason the next run reads.

```bash
BASE=http://192.168.1.17:3090  # or http://localhost:3090
SLUG=review-loop

# 1. What is waiting? (tiny body, ETag — send If-None-Match to get a 304)
curl -s $BASE/api/diagrams/$SLUG/ready

# 2. Reviewer marks the head ready (from the UI, or:)
curl -s -X POST $BASE/api/diagrams/$SLUG/ready -H 'Content-Type: application/json' -d '{"versionId":"v2"}'
# ... and takes it back out of the queue (or add a note — that clears it too):
curl -s -X DELETE $BASE/api/diagrams/$SLUG/ready

# 3. Agent reads the head model and its notes
HEAD=$(curl -s $BASE/api/diagrams/$SLUG | python3 -c 'import sys,json; print(json.load(sys.stdin)["diagram"]["head"])')
curl -s "$BASE/api/diagrams/$SLUG/content?version=$HEAD"
curl -s "$BASE/api/diagrams/$SLUG/annotations?version=$HEAD"

# 4. Agent registers the next version on top of it (409 if someone moved the head)
curl -s -X POST $BASE/api/diagrams/$SLUG/versions -H 'Content-Type: application/json' \
  -d '{"baseId":"v2","note":"Reworked the draft box after notes","model":{"elements":[ … ]}}'

# 5. Reviewer rejects it with a reason (moves the head back; nothing is deleted)
curl -s -X POST $BASE/api/diagrams/$SLUG/rollbacks -H 'Content-Type: application/json' \
  -d '{"versionId":"v3","toVersionId":"v2","reason":"The draft box lost its note element."}'

# 6. The next run reads why
curl -s $BASE/api/diagrams/$SLUG/rejections
```

## Stack and layout

```
index.html            Vite entry
vite.config.js        svelte plugin, __APP_VERSION__ / __APP_COMMIT__ defines, /api dev proxy -> :3090
server/config.js      PORT, HOST, SAMPLES_DIR, DATA_DIR, dist
server/model.js       validateModel(): strict model validation + canonical form
server/store.js       per-slug file store: meta.json, versions/vN.json, annotations.json, events.json
server/api.js         /api routes + error mapping
server/index.js       createApp(), static cache headers, SPA fallback
samples/              demo models seeded into an empty store (branching-flow, review-loop, annotation-record)
src/App.svelte        shell (sidebar, topbar, sheet), routing loader, <dialog> sheets, toast
src/lib/DiagramList.svelte, DiagramView.svelte, DiagramScene.svelte,
src/lib/SelectionPanel.svelte, AddDiagramSheet.svelte, HistorySheet.svelte,
src/lib/RollbackSheet.svelte
src/lib/layout.js     pure layout math: parent offsets, bounds, layered auto arrangement + link routing
src/lib/api.js, router.js, state.svelte.js, format.js, icons.js
public/fonts/         self-hosted IBM Plex Sans / Mono woff2
test/                 model, store, api, static (cache headers), layout, arrange
                      (auto layout + routing), annotations, handoff (+ .api tests)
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
and `DATA_VOLUME=<demo>/data`) serves the committed samples on
http://192.168.1.14:3090:

- **Branching flow** (`samples/branching-flow.json`) — six boxes and seven
  links: a branch, a join, a 2-cycle, a long fast-track link and labels; all
  stored at `x: 0, y: 0` so the auto arrangement is what you see.
- **Review loop** (`samples/review-loop.json`) — six elements and four links:
  a nested text inside the Review box, a loop back from Agent version v2, and
  a caption under the graph.
- **Annotation record** (`samples/annotation-record.json`) — nested boxes,
  hand-placed (no links) showing the annotation shape and that any element can
  be annotated.

The samples are seeded with tags: `example` on all three, `flow` on Branching
flow and Review loop, `notes` on Annotation record — so the list filter and
`GET /api/diagrams?tag=flow` have something to show on a fresh store.

Add or replace samples in `samples/`; the seeded state lives in
`~/personal/diagram-review-demo/data`.

## Roadmap

1. **Scaffold + model + store + read-only viewer** (done)
2. **Element annotations** — select any element (leaf, text, container or
   parent) to see its notes and add one; ancestor breadcrumb; edit/delete;
   older versions read-only (done)
3. **Hand-off** — Ready flag, agent-registered versions (`baseId` → 409),
   rollback with a reason, rejection record (done)
4. **Links and auto arrangement** — directed links between top-level boxes,
   layered left-to-right layout, crossing reduction, orthogonal routing around
   blocks (done)
5. **Tags** — tags on a diagram (API + viewer editor), `?tag=` filtering on the
   diagram list, tag index with counts (done)
6. **Hermes review agent** — monitor script + cron job that reads ready
   diagrams and annotations, revises the model keeping element ids, registers
   the next version.
7. **Polish** — nginx gzip + micro-cache, optional tone styling, QA.

Stop the demo with `docker compose -p diagram-review-demo down`.
