import express from 'express';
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

  r.get('/diagrams', wrap((req, res) => {
    res.json({ diagrams: store.listDiagrams() });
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
