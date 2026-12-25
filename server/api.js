import express from 'express';
import { createHash } from 'node:crypto';
import { HttpError } from './store.js';

const wrap = (fn) => (req, res, next) => {
  try {
    fn(req, res, next);
  } catch (err) {
    next(err);
  }
};

export function createApiRouter(store) {
  const r = express.Router();
  r.use(express.json({ limit: '2mb' }));

  r.get('/health', (req, res) => {
    res.json({ ok: true, diagrams: store.listDiagrams().length });
  });

  // Optional tag filter: ?tag=flow or ?tag=flow&tag=agent (every tag must match).
  r.get('/diagrams', wrap((req, res) => {
    res.json({ diagrams: store.listDiagrams({ tags: req.query.tag }) });
  }));

  // Every tag in use, with how many diagrams carry it.
  r.get('/tags', wrap((req, res) => {
    res.json({ tags: store.listTags() });
  }));

  // Adding a diagram from the UI (or an agent): the JSON body carries the model.
  r.post('/diagrams', wrap((req, res) => {
    const { diagram } = store.createDiagram(req.body ?? {});
    res.status(201).location(`/api/diagrams/${encodeURIComponent(diagram.slug)}`).json({ diagram });
  }));

  r.get('/diagrams/:slug', wrap((req, res) => {
    res.json(store.getDiagram(req.params.slug));
  }));

  r.get('/diagrams/:slug/content', wrap((req, res) => {
    res.json(store.getContent(req.params.slug, req.query.version));
  }));

  r.get('/diagrams/:slug/versions', wrap((req, res) => {
    res.json(store.getVersions(req.params.slug));
  }));

  r.get('/diagrams/:slug/annotations', wrap((req, res) => {
    res.json(store.getAnnotations(req.params.slug, req.query.version));
  }));

  r.post('/diagrams/:slug/annotations', wrap((req, res) => {
    const { annotation } = store.createAnnotation(req.params.slug, req.body ?? {});
    res
      .status(201)
      .location(`/api/diagrams/${encodeURIComponent(req.params.slug)}/annotations/${encodeURIComponent(annotation.id)}`)
      .json({ annotation });
  }));

  r.patch('/diagrams/:slug/annotations/:id', wrap((req, res) => {
    res.json(store.updateAnnotation(req.params.slug, req.params.id, req.body ?? {}));
  }));

  r.delete('/diagrams/:slug/annotations/:id', wrap((req, res) => {
    res.json(store.deleteAnnotation(req.params.slug, req.params.id));
  }));

  // Hand-off: the ready flag an agent polls. Tiny body, no-store, ETag/304.
  r.get('/diagrams/:slug/ready', wrap((req, res) => {
    const body = JSON.stringify(store.getReady(req.params.slug));
    const etag = `"${createHash('sha1').update(body).digest('hex').slice(0, 16)}"`;
    res.set('Cache-Control', 'no-store');
    res.set('ETag', etag);
    if (req.headers['if-none-match'] === etag) {
      res.status(304).end();
      return;
    }
    res.set('Content-Type', 'application/json; charset=utf-8').send(body);
  }));

  r.post('/diagrams/:slug/ready', wrap((req, res) => {
    res.json(store.markReady(req.params.slug, req.body ?? {}));
  }));

  r.delete('/diagrams/:slug/ready', wrap((req, res) => {
    res.json(store.unmarkReady(req.params.slug));
  }));

  // Tags: mutable metadata on a diagram (not versioned).
  r.put('/diagrams/:slug/tags', wrap((req, res) => {
    res.json(store.setTags(req.params.slug, req.body ?? {}));
  }));

  r.post('/diagrams/:slug/tags', wrap((req, res) => {
    const { diagram, added } = store.addTag(req.params.slug, req.body ?? {});
    res.status(added ? 201 : 200).json({ diagram });
  }));

  r.delete('/diagrams/:slug/tags/:tag', wrap((req, res) => {
    res.json(store.removeTag(req.params.slug, req.params.tag));
  }));

  // Agent versions: 201 { version, diagram } + Location of the new content.
  r.post('/diagrams/:slug/versions', wrap((req, res) => {
    const { version, diagram } = store.registerAgentVersion(req.params.slug, req.body ?? {});
    res
      .status(201)
      .location(`/api/diagrams/${encodeURIComponent(req.params.slug)}/content?version=${encodeURIComponent(version.id)}`)
      .json({ version, diagram });
  }));

  r.get('/diagrams/:slug/events', wrap((req, res) => {
    res.json(store.getEvents(req.params.slug));
  }));

  r.get('/diagrams/:slug/rejections', wrap((req, res) => {
    res.json(store.getRejections(req.params.slug));
  }));

  r.post('/diagrams/:slug/rollbacks', wrap((req, res) => {
    const { event, diagram } = store.rollback(req.params.slug, req.body ?? {});
    res
      .status(201)
      .location(`/api/diagrams/${encodeURIComponent(req.params.slug)}/content?version=${encodeURIComponent(event.to)}`)
      .json({ event, diagram });
  }));

  r.delete('/diagrams/:slug', wrap((req, res) => {
    res.json(store.deleteDiagram(req.params.slug));
  }));

  r.delete('/diagrams/:slug/versions/:versionId', wrap((req, res) => {
    res.json(store.deleteVersion(req.params.slug, req.params.versionId));
  }));

  r.use((req, res, next) => {
    next(new HttpError(404, 'not_found', `No API route for ${req.method} ${req.originalUrl}`));
  });

  return r;
}

export function errorHandler(err, req, res, next) {
  if (res.headersSent) {
    next(err);
    return;
  }
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: { code: err.code, message: err.message } });
    return;
  }
  if (err.type === 'entity.parse.failed' || err instanceof SyntaxError) {
    res.status(400).json({ error: { code: 'invalid_json', message: 'Request body is not valid JSON' } });
    return;
  }
  if (err.type === 'entity.too.large') {
    res.status(413).json({ error: { code: 'payload_too_large', message: 'Request body is too large' } });
    return;
  }
  console.error(err);
  res.status(500).json({ error: { code: 'internal_error', message: 'Something went wrong on the server' } });
}
