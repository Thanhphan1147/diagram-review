<script>
  import { onMount, tick } from 'svelte';
  import { app } from './lib/state.svelte.js';
  import { parseRoute, navigate, handleNav, diagramUrl } from './lib/router.js';
  import { api } from './lib/api.js';
  import { BUILD_LABEL } from './lib/format.js';
  import { ICON_MARK, ICON_MENU, ICON_PLUS } from './lib/icons.js';
  import DiagramList from './lib/DiagramList.svelte';
  import DiagramView from './lib/DiagramView.svelte';
  import AddDiagramSheet from './lib/AddDiagramSheet.svelte';
  import HistorySheet from './lib/HistorySheet.svelte';
  import RollbackSheet from './lib/RollbackSheet.svelte';

  let seq = 0;
  let sheetEl = $state(null);
  let dialogEl = $state(null);

  async function load() {
    const mySeq = ++seq;
    const route = parseRoute();
    app.route = route;
    app.sidebarOpen = false;

    if (route.name === 'list') {
      app.diagrams.status = app.diagrams.items.length ? 'refreshing' : 'loading';
      app.diagrams.error = null;
      try {
        const [{ diagrams }, tagsRes] = await Promise.all([api.diagrams(route.tags ?? []), api.tags().catch(() => ({ tags: [] }))]);
        if (mySeq !== seq) return;
        app.diagrams.items = diagrams;
        app.allTags = tagsRes.tags ?? [];
        app.diagrams.status = 'ready';
      } catch (err) {
        if (mySeq !== seq) return;
        app.diagrams.status = 'error';
        app.diagrams.error = err.message;
      }
    } else if (route.name === 'diagram') {
      if (app.diagram.slug !== route.slug) {
        app.diagram.content = null;
        app.diagram.meta = null;
        app.diagram.events = [];
      }
      app.diagram.slug = route.slug;
      app.diagram.selection = null;
      app.diagram.status = 'loading';
      app.diagram.error = null;
      try {
        const [listRes, metaRes, contentRes, annRes, evRes, tagsRes] = await Promise.all([
          api.diagrams().catch(() => null),
          api.diagram(route.slug),
          api.content(route.slug, route.version),
          api.annotations(route.slug, route.version),
          api.events(route.slug).catch(() => ({ events: [] })),
          api.tags().catch(() => ({ tags: [] })),
        ]);
        if (mySeq !== seq) return;
        if (listRes) {
          app.diagrams.items = listRes.diagrams;
          app.diagrams.status = 'ready';
        }
        app.diagram.meta = metaRes.diagram;
        app.diagram.content = contentRes;
        app.diagram.annotations = annRes.annotations;
        app.diagram.events = evRes.events ?? [];
        app.allTags = tagsRes.tags ?? [];
        app.diagram.status = 'ready';
      } catch (err) {
        if (mySeq !== seq) return;
        app.diagram.status = 'error';
        app.diagram.error = err.message;
      }
    }

    await tick();
    sheetEl?.focus({ preventScroll: true });
    if (sheetEl) sheetEl.scrollTop = 0;
  }

  onMount(() => {
    load();
    window.addEventListener('popstate', load);
    window.addEventListener('app:navigate', load);
    return () => {
      window.removeEventListener('popstate', load);
      window.removeEventListener('app:navigate', load);
    };
  });

  // One <dialog> drives both sheets; closing it (Escape, backdrop, Close) clears the modal.
  $effect(() => {
    const modal = app.modal;
    if (!dialogEl) return;
    if (modal && !dialogEl.open) dialogEl.showModal();
    else if (!modal && dialogEl.open) dialogEl.close();
  });

  function go(e, href) {
    app.sidebarOpen = false;
    handleNav(e, href);
  }

  function openAdd() {
    app.sidebarOpen = false;
    app.modal = { type: 'add' };
  }
</script>

<a class="skip-link" href="#sheet">Skip to content</a>

<div class="app">
  {#if app.sidebarOpen}
    <button class="sidebar-backdrop" aria-label="Close navigation" onclick={() => (app.sidebarOpen = false)}></button>
  {/if}

  <aside class="sidebar" class:is-open={app.sidebarOpen}>
    <a class="brand" href="/" onclick={(e) => go(e, '/')}>
      <span class="brand-mark">{@html ICON_MARK}</span>
      <span class="brand-name">diagram-review</span>
    </a>

    <p class="nav-label">Diagrams</p>
    <nav class="nav-list" aria-label="Diagrams">
      {#each app.diagrams.items as d (d.slug)}
        <a
          class="nav-item"
          href={diagramUrl(d.slug)}
          aria-current={app.route.name === 'diagram' && app.route.slug === d.slug ? 'page' : undefined}
          onclick={(e) => go(e, diagramUrl(d.slug))}
        >
          <span class="nav-item-title">{d.title}</span>
          <span class="nav-item-v">{d.head}</span>
        </a>
      {/each}
      {#if app.diagrams.status === 'loading' || app.diagrams.status === 'idle'}
        <span class="nav-sk" aria-hidden="true"></span>
        <span class="nav-sk short" aria-hidden="true"></span>
      {/if}
    </nav>

    <div class="sidebar-foot">
      <button class="btn-outline sidebar-add" onclick={openAdd}>
        {@html ICON_PLUS}<span>Add diagram</span>
      </button>
      <p class="build">{BUILD_LABEL}</p>
    </div>
  </aside>

  <header class="topbar">
    <button class="icon-btn menu-btn" aria-label="Open diagrams" onclick={() => (app.sidebarOpen = true)}>
      {@html ICON_MENU}
    </button>
    <span class="topbar-brand">
      <span class="brand-mark small">{@html ICON_MARK}</span>
      <span>diagram-review</span>
    </span>
    <nav class="crumbs" aria-label="Breadcrumb">
      <a class="crumb" href="/" onclick={(e) => go(e, '/')}>Diagrams</a>
      {#if app.route.name === 'diagram' && app.diagram.meta}
        <span class="crumb-sep" aria-hidden="true">/</span>
        <span class="crumb-current">{app.diagram.meta.title}</span>
      {/if}
    </nav>
  </header>

  <div class="sheet-wrap">
    <main class="sheet" id="sheet" tabindex="-1" bind:this={sheetEl}>
      {#if app.route.name === 'list'}
        <DiagramList onadd={openAdd} onretry={load} />
      {:else if app.route.name === 'diagram'}
        <DiagramView onhistory={() => (app.modal = { type: 'history' })} onretry={load} />
      {:else}
        <div class="page">
          <div class="state-block">
            <h1 class="page-title">Page not found</h1>
            <p class="state-text">There is nothing at this address.</p>
            <a class="text-link" href="/" onclick={(e) => go(e, '/')}>Back to diagrams</a>
          </div>
        </div>
      {/if}
      <p class="page-version">{BUILD_LABEL}</p>
    </main>
  </div>
</div>

<dialog class="modal" bind:this={dialogEl} onclose={() => (app.modal = null)} onclick={(e) => e.target === dialogEl && dialogEl.close()}>
  {#if app.modal?.type === 'add'}
    <AddDiagramSheet />
  {:else if app.modal?.type === 'history'}
    <HistorySheet />
  {:else if app.modal?.type === 'rollback'}
    <RollbackSheet to={app.modal.to} />
  {/if}
</dialog>

<div class="toast" class:is-on={!!app.toast} role="status" aria-live="polite">{app.toast?.text ?? ''}</div>
