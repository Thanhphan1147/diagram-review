<script>
  import { tick } from 'svelte';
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
  let links = $derived(content?.model?.links ?? []);
  let annotations = $derived(app.diagram.annotations ?? []);
  let selectedId = $derived(app.diagram.selection);
  let selectedElement = $derived(selectedId && !selectedId.startsWith('link:') ? (elements.find((e) => e.id === selectedId) ?? null) : null);
  let selectedLink = $derived(
    selectedId && selectedId.startsWith('link:') ? (links.find((l) => `${l.from}->${l.to}` === selectedId.slice(5)) ?? null) : null,
  );
  let hasSelection = $derived(!!selectedElement || !!selectedLink);
  let noteCounts = $derived.by(() => {
    const counts = {};
    for (const a of annotations) if (a.elementId !== undefined) counts[a.elementId] = (counts[a.elementId] ?? 0) + 1;
    return counts;
  });
  let linkCounts = $derived.by(() => {
    const counts = {};
    for (const a of annotations) if (a.linkId !== undefined) counts[a.linkId] = (counts[a.linkId] ?? 0) + 1;
    return counts;
  });

  let busy = $state(null);

  // Below the two-column breakpoint the panel sits under the canvas; bring it
  // into view when an element is selected there.
  async function select(id) {
    app.diagram.selection = id;
    if (id && window.matchMedia('(max-width: 979px)').matches) {
      await tick();
      document.querySelector('.work .panel')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }

  async function setReady(next) {
    if (busy) return;
    busy = next ? 'ready' : 'not';
    try {
      const res = next
        ? await api.markReady(app.diagram.slug, { versionId: content.version.id })
        : await api.unmarkReady(app.diagram.slug);
      app.diagram.content = { ...content, ready: res.ready, readyAt: res.readyAt };
      await refreshCounts();
      toast(next ? 'Marked ready for review' : 'Removed from ready');
    } catch (err) {
      toast(err.message || (next ? 'Could not mark ready' : 'Could not remove from ready'));
    } finally {
      busy = null;
    }
  }

  // Counts in the list, the title line and the version strip come from the
  // server; refresh them quietly after a note changes.
  async function refreshCounts() {
    try {
      const [listRes, metaRes, tagsRes] = await Promise.all([
        api.diagrams(),
        api.diagram(app.diagram.slug),
        api.tags().catch(() => ({ tags: [] })),
      ]);
      app.diagrams.items = listRes.diagrams;
      app.diagram.meta = metaRes.diagram;
      app.allTags = tagsRes.tags ?? [];
    } catch {
      /* best effort: the note itself is already saved */
    }
  }

  // Tags are diagram metadata: add/remove from here, even while viewing an
  // older version (they are not versioned).
  let tagInput = $state('');
  let tagBusy = $state(false);

  async function addTag() {
    const tag = tagInput.trim();
    if (!tag || tagBusy) return;
    tagBusy = true;
    try {
      const { diagram } = await api.addTag(app.diagram.slug, tag);
      app.diagram.meta = diagram;
      tagInput = '';
      await refreshCounts();
      toast('Tag added');
    } catch (err) {
      toast(err.message || 'Could not add tag');
    } finally {
      tagBusy = false;
    }
  }

  async function removeTag(tag) {
    if (tagBusy) return;
    tagBusy = true;
    try {
      const { diagram } = await api.removeTag(app.diagram.slug, tag);
      app.diagram.meta = diagram;
      await refreshCounts();
      toast('Tag removed');
    } catch (err) {
      toast(err.message || 'Could not remove tag');
    } finally {
      tagBusy = false;
    }
  }

  async function addNote(targetId, comment) {
    const wasReady = content.ready;
    // targetId is an element id or "link:<from->to>".
    const body = targetId.startsWith('link:') ? { linkId: targetId.slice(5), comment } : { elementId: targetId, comment };
    const { annotation } = await api.createAnnotation(app.diagram.slug, body);
    app.diagram.annotations = [...annotations, annotation];
    // The server clears the ready flag on a new note; reflect it without a fetch.
    if (wasReady) app.diagram.content = { ...content, ready: false, readyAt: null };
    await refreshCounts();
    toast(wasReady ? 'Annotation added — no longer ready' : 'Annotation added');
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

    <div class="tag-row" role="group" aria-label="Tags">
      <span class="tag-row-label">Tags</span>
      <div class="tag-list">
        {#each meta.tags ?? [] as tag (tag)}
          <span class="tag-pill">
            {tag}
            <button class="tag-remove" type="button" aria-label="Remove tag {tag}" disabled={tagBusy} onclick={() => removeTag(tag)}>×</button>
          </span>
        {:else}
          <span class="tag-none">None yet</span>
        {/each}
      </div>
      <form class="tag-form" onsubmit={(e) => { e.preventDefault(); addTag(); }}>
        <input class="tag-input" bind:value={tagInput} placeholder="Add a tag" aria-label="Add a tag" maxlength="32" autocomplete="off" />
        <button class="btn-outline tag-add" type="submit" disabled={tagBusy || !tagInput.trim()}>Add</button>
      </form>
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
          <button class="btn-outline ready-btn" disabled={!!busy} onclick={() => setReady(false)}>
            {busy === 'not' ? 'Removing…' : 'Not ready'}
          </button>
          <p class="ready-hint">Waiting for the agent — marked {fmtDateTime(content.readyAt)}. Adding a note or a new version clears it.</p>
        {:else}
          <button class="btn-outline ready-btn" disabled={!!busy} onclick={() => setReady(true)}>
            {busy === 'ready' ? 'Marking…' : 'Ready for review'}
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

    <p class="select-hint">Tap an element or a link to read its notes and add one.</p>

    <div class="work" class:has-selection={hasSelection}>
      <DiagramScene model={content.model} {selectedId} {noteCounts} {linkCounts} onSelect={select} />
      <aside class="panel" aria-label="Notes">
        {#if selectedElement || selectedLink}
          {#key selectedId}
            <SelectionPanel
              {elements}
              {links}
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
            <p class="panel-empty-title">Select an element or a link</p>
            <p class="panel-empty-sub">Click any box, text box, container, parent or link to read its notes and add one.</p>
          </div>
        {/if}
      </aside>
    </div>
  </div>
{/if}
