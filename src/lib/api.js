export class ApiError extends Error {
  constructor(message, status, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function getJson(url) {
  let res;
  try {
    res = await fetch(url, { headers: { Accept: 'application/json' } });
  } catch {
    throw new ApiError('The server could not be reached', 0, 'network');
  }
  let body = null;
  try {
    body = await res.json();
  } catch {
    /* non-JSON body */
  }
  if (!res.ok) {
    throw new ApiError(body?.error?.message || `Request failed (${res.status})`, res.status, body?.error?.code || 'http');
  }
  return body;
}

async function sendJson(method, url, body) {
  let res;
  try {
    res = await fetch(url, {
      method,
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch {
    throw new ApiError('The server could not be reached', 0, 'network');
  }
  let data = null;
  try {
    data = await res.json();
  } catch {
    /* non-JSON body */
  }
  if (!res.ok) {
    throw new ApiError(data?.error?.message || `Request failed (${res.status})`, res.status, data?.error?.code || 'http');
  }
  return data;
}

const seg = (s) => encodeURIComponent(s);

export const api = {
  diagrams: (tags = []) =>
    getJson(`/api/diagrams${tags.length ? `?${tags.map((t) => `tag=${seg(t)}`).join('&')}` : ''}`),
  tags: () => getJson('/api/tags'),
  setTags: (slug, tags) => sendJson('PUT', `/api/diagrams/${seg(slug)}/tags`, { tags }),
  addTag: (slug, tag) => sendJson('POST', `/api/diagrams/${seg(slug)}/tags`, { tag }),
  removeTag: (slug, tag) => sendJson('DELETE', `/api/diagrams/${seg(slug)}/tags/${seg(tag)}`),
  diagram: (slug) => getJson(`/api/diagrams/${seg(slug)}`),
  content: (slug, version) =>
    getJson(`/api/diagrams/${seg(slug)}/content${version ? `?version=${seg(version)}` : ''}`),
  createDiagram: (body) => sendJson('POST', '/api/diagrams', body),
  annotations: (slug, version) =>
    getJson(`/api/diagrams/${seg(slug)}/annotations${version ? `?version=${seg(version)}` : ''}`),
  createAnnotation: (slug, body) => sendJson('POST', `/api/diagrams/${seg(slug)}/annotations`, body),
  updateAnnotation: (slug, id, body) => sendJson('PATCH', `/api/diagrams/${seg(slug)}/annotations/${seg(id)}`, body),
  deleteAnnotation: (slug, id) => sendJson('DELETE', `/api/diagrams/${seg(slug)}/annotations/${seg(id)}`),
  ready: (slug) => getJson(`/api/diagrams/${seg(slug)}/ready`),
  markReady: (slug, body) => sendJson('POST', `/api/diagrams/${seg(slug)}/ready`, body),
  unmarkReady: (slug) => sendJson('DELETE', `/api/diagrams/${seg(slug)}/ready`),
  events: (slug) => getJson(`/api/diagrams/${seg(slug)}/events`),
  rollback: (slug, body) => sendJson('POST', `/api/diagrams/${seg(slug)}/rollbacks`, body),
  deleteDiagram: (slug) => sendJson('DELETE', `/api/diagrams/${seg(slug)}`),
  deleteVersion: (slug, versionId) => sendJson('DELETE', `/api/diagrams/${seg(slug)}/versions/${seg(versionId)}`),
};
