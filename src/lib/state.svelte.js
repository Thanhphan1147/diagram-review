export const app = $state({
  route: { name: 'list' },
  diagrams: { status: 'idle', items: [], error: null },
  diagram: { status: 'idle', slug: null, meta: null, content: null, error: null },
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
