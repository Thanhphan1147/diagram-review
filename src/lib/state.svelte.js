export const app = $state({
  route: { name: 'list' },
  diagrams: { status: 'idle', items: [], error: null },
  allTags: [],
  diagram: {
    status: 'idle',
    slug: null,
    meta: null,
    content: null,
    annotations: null,
    events: [],
    selection: null,
    error: null,
  },
  modal: null,
  toast: null,
  sidebarOpen: false,
});

let toastTimer = null;
export function toast(text) {
  app.toast = { text };
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    app.toast = null;
  }, 2600);
}
