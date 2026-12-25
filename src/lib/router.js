export function parseRoute() {
  const path = location.pathname.replace(/\/+$/, '') || '/';
  const params = new URLSearchParams(location.search);
  if (path === '/') {
    const tags = params.getAll('tag').map((t) => t.trim().toLowerCase()).filter(Boolean);
    return { name: 'list', tags };
  }
  const m = /^\/diagram\/([^/]+)$/.exec(path);
  if (m) return { name: 'diagram', slug: decodeURIComponent(m[1]), version: params.get('v') || null };
  return { name: 'missing' };
}

export function navigate(url, { replace = false } = {}) {
  if (replace) history.replaceState({}, '', url);
  else history.pushState({}, '', url);
  window.dispatchEvent(new Event('app:navigate'));
}

/** Follow an in-app link; modified clicks are left to the browser. */
export function handleNav(e, href) {
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
  e.preventDefault();
  navigate(href);
}

const seg = (s) => encodeURIComponent(s);

export function listUrl(tags = []) {
  const q = tags.map((t) => `tag=${seg(t)}`).join('&');
  return q ? `/?${q}` : '/';
}

export function diagramUrl(slug, versionId) {
  const base = `/diagram/${seg(slug)}`;
  return versionId && versionId !== 'head' ? `${base}?v=${seg(versionId)}` : base;
}
