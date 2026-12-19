<script>
  import { app, toast } from './state.svelte.js';
  import { api } from './api.js';
  import { handleNav, diagramUrl } from './router.js';
  import { fmtDateTime, plural } from './format.js';
  import { ICON_HISTORY } from './icons.js';
  import DiagramScene from './DiagramScene.svelte';
  import SelectionPanel from './SelectionPanel.svelte';

  let { onhistory, onretry } = $props();

  let meta = $derived(app.diagram.meta);
  let content = $derived(app.diagram.content);
  let isOlder = $derived(!!content && !content.version.isHead);
  let loading = $derived(app.diagram.status === 'loading' || app.diagram.status === 'idle');
  // The version being viewed, with counts from the latest meta (content is
  // fetched once per navigation; meta is refreshed after every note change).
  let versionInfo = $derived(meta?.versions?.find((v) => v.id === content?.version.id) ?? content?.version ?? null);
  let elements = $derived(content?.model?.elements ?? []);
  let annotations = $derived(app.diagram.annotations ?? []);
  let selectedId = $derived(app.diagram.selection);
  let selectedElement = $derived(elements.find((e) => e.id === selectedId) ?? null);
  let noteCounts = $derived.by(() => {
    const counts = {};
    for (const a of annotations) counts[a.elementId] = (counts[a.elementId] ?? 0) + 1;
    return counts;
  });

  let marking = $state(false);

  function select(id) {
    app.diagram.selection = id;
  }

  async function markReady() {
    if (marking) return;
    marking = true;
    try {
      const res = await api.markReady(app.diagram.slug, { versionId: content.version.id });
      app.diagram.content = { ...content, ready: res.ready, readyAt: res.readyAt };
      await refreshCounts();
      toast('Marked ready for review');
    } catch (err) {
      toast(err.message || 'Could not mark ready');
    } finally {
      marking = false;
    }
  }

  // Counts in the list, the title line and the version strip come from the
  // server; refresh them quietly after a note changes.
  async function refreshCounts() {
    try {
      const [listRes, metaRes] = await Promise.all([api.diagrams(), api.diagram(app.diagram.slug)]);
      app.diagrams.items = listRes.diagrams;
      app.diagram.meta = metaRes.diagram;
    } catch {
      /* best effort: the note itself is already saved */
    }
  }

  async function addNote(elementId, comment) {
    const { annotation } = await api.createAnnotation(app.diagram.slug, { elementId, comment });
    app.diagram.annotations = [...annotations, annotation];
    await refreshCounts();
    toast('Annotation added');
  }

  async function updateNote(id, comment) {
    const { annotation } = await api.updateAnnotation(app.diagram.slug, id, { comment });
    app.diagram.annotations = annotations.map((a) => (a.id === id ? annotation : a));
    toast('Annotation updated');
  }

  async function deleteNote(id) {
    await api.deleteAnnotation(app.diagram.slug, id);
    app.diagram.annotations = annotations.filter((a) => a.id !== id);
    await refreshCounts();
    toast('Annotation deleted');
  }
</script>

{#if app.diagram.status === 'error'}
  <div class="page">
    <div class="state-block">
      <p class="state-text">Couldn’t load this diagram. {app.diagram.error}</p>
      <button class="btn-outline" onclick={onretry}>Retry</button>
    </div>
  </div>
{:else if !content || !meta}
  <div class="page" aria-busy="true">
    <div class="viewer-sk" aria-hidden="true">
      <span class="sk sk-title"></span>
      <span class="sk sk-sub"></span>
      <span class="sk-chips">
        <span class="sk sk-chip"></span><span class="sk sk-chip"></span>
      </span>
      <span class="sk sk-canvas"></span>
    </div>
  </div>
{:else}
  <div class="page">
    <div class="page-head viewer-head">
      <div class="viewer-title">
        <h1 class="page-title">{meta.title}</h1>
        <p class="page-sub">
          <span class="slug mono">{meta.slug}</span>
          <span aria-hidden="true"> · </span>{content.version.id}
          <span aria-hidden="true"> · </span>{plural(versionInfo.elementCount, 'element')}
          <span aria-hidden="true"> · </span>{plural(versionInfo.annotationCount, 'note')}
          <span aria-hidden="true"> · </span>Updated {fmtDateTime(meta.updatedAt)}
        </p>
      </div>
      <button class="btn-outline history-btn" onclick={onhistory}>
        {@html ICON_HISTORY}<span>History</span>
      </button>
    </div>

    <div class="vstrip" role="navigation" aria-label="Versions">
      {#each meta.versions as v (v.id)}
        <a
          class="vchip"
          class:is-active={v.id === content.version.id}
          href={diagramUrl(meta.slug, v.id)}
          aria-current={v.id === content.version.id ? 'true' : undefined}
          onclick={(e) => handleNav(e, diagramUrl(meta.slug, v.id))}
        >{v.id}</a>
      {/each}
      <span class="vstrip-note">{isOlder ? 'Older version' : 'Current version'}</span>
    </div>

    {#if !isOlder}
      <div class="ready-row">
        {#if content.ready}
          <span class="pill pill-positive">Ready for review</span>
          <p class="ready-hint">Waiting for the agent — marked {fmtDateTime(content.readyAt)}. A new version clears it.</p>
        {:else}
          <button class="btn-outline ready-btn" disabled={marking} onclick={markReady}>
            {marking ? 'Marking…' : 'Ready for review'}
          </button>
          <p class="ready-hint">Marks {content.version.id} as waiting for the agent to pick up.</p>
        {/if}
      </div>
    {/if}

    {#if isOlder}
      <div class="older-bar">
        <span><strong>Viewing {content.version.id}</strong> — an older version, read-only.</span>
        <a class="text-link" href={diagramUrl(meta.slug)} onclick={(e) => handleNav(e, diagramUrl(meta.slug))}>
          Back to head ({meta.head})
        </a>
      </div>
    {/if}

    {#if loading}
      <p class="sr-only" role="status">Loading version</p>
    {/if}

    <p class="select-hint">Tap an element to read its notes and add one.</p>

    <div class="work" class:has-selection={!!selectedElement}>
      <DiagramScene model={content.model} {selectedId} {noteCounts} onSelect={select} />
      <aside class="panel" aria-label="Element notes">
        {#if selectedElement}
          {#key selectedId}
            <SelectionPanel
              {elements}
              {annotations}
              {selectedId}
              readOnly={isOlder}
              onselect={select}
              onadd={addNote}
              onupdate={updateNote}
              ondelete={deleteNote}
            />
          {/key}
        {:else}
          <div class="panel-empty">
            <p class="panel-empty-title">Select an element</p>
            <p class="panel-empty-sub">Click any box, text box, container or parent to read its notes and add one.</p>
          </div>
        {/if}
      </aside>
    </div>
  </div>
{/if}
