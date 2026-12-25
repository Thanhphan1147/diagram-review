<script>
  import { app } from './state.svelte.js';
  import { navigate, handleNav, diagramUrl, listUrl } from './router.js';
  import { fmtDate } from './format.js';
  import { ICON_PLUS } from './icons.js';

  let { onadd, onretry } = $props();

  let activeTags = $derived(app.route.name === 'list' ? (app.route.tags ?? []) : []);
  let filterOn = $derived(activeTags.length > 0);
  // Every tag in use, but keep the ones already picked visible even if their
  // count dropped to zero after a change elsewhere.
  let filterTags = $derived.by(() => {
    const list = [...(app.allTags ?? [])];
    for (const t of activeTags) if (!list.some((x) => x.tag === t)) list.push({ tag: t, count: 0 });
    return list;
  });

  function toggleTag(tag) {
    const next = activeTags.includes(tag) ? activeTags.filter((t) => t !== tag) : [...activeTags, tag];
    navigate(listUrl(next));
  }
</script>

<div class="page">
  <div class="page-head">
    <div>
      <h1 class="page-title">Diagrams</h1>
      <p class="page-sub">Static diagrams under review: latest version, elements and notes.</p>
    </div>
    <button class="btn-primary" onclick={onadd}>
      {@html ICON_PLUS}<span>Add diagram</span>
    </button>
  </div>

  {#if app.diagrams.status === 'error'}
    <div class="state-block">
      <p class="state-text">Couldn’t load diagrams. {app.diagrams.error}</p>
      <button class="btn-outline" onclick={onretry}>Retry</button>
    </div>
  {:else if (app.diagrams.status === 'loading' || app.diagrams.status === 'idle') && app.diagrams.items.length === 0}
    <div class="list-sk" aria-hidden="true">
      <span class="sk sk-head"></span>
      {#each Array(3) as _}
        <span class="sk sk-row"></span>
      {/each}
    </div>
  {:else}
    {#if filterTags.length > 0}
      <div class="tag-filter" role="group" aria-label="Filter by tag">
        <span class="tag-filter-label">Tags</span>
        <button class="tag-chip" class:is-on={!filterOn} aria-pressed={!filterOn} onclick={() => navigate(listUrl([]))}>All</button>
        {#each filterTags as { tag, count } (tag)}
          <button class="tag-chip" class:is-on={activeTags.includes(tag)} aria-pressed={activeTags.includes(tag)} onclick={() => toggleTag(tag)}>
            <span>{tag}</span><span class="tag-chip-count">{count}</span>
          </button>
        {/each}
      </div>
    {/if}

    {#if app.diagrams.items.length === 0}
      {#if filterOn}
        <div class="empty">
          <p class="empty-title">No diagrams with {activeTags.length === 1 ? 'this tag' : 'these tags'}</p>
          <p class="empty-sub">Every selected tag has to be on the diagram: {activeTags.join(', ')}.</p>
          <button class="btn-outline" onclick={() => navigate(listUrl([]))}>Clear tag filter</button>
        </div>
      {:else}
        <div class="empty">
          <p class="empty-title">No diagrams yet</p>
          <p class="empty-sub">Add one from a JSON model: <code>{'{ "elements": [ … ] }'}</code></p>
        </div>
      {/if}
    {:else}
      <div class="d-head" aria-hidden="true">
        <span>Diagram</span>
        <span class="num">Version</span>
        <span class="num">Elements</span>
        <span class="num">Notes</span>
        <span class="num">Updated</span>
      </div>
      <ul class="d-list">
        {#each app.diagrams.items as d (d.slug)}
          <li>
            <a class="d-row" href={diagramUrl(d.slug)} onclick={(e) => handleNav(e, diagramUrl(d.slug))}>
              <span class="d-main">
                <span class="d-title-wrap">
                  <span class="d-title">{d.title}</span>
                  {#if d.ready}<span class="pill pill-positive">Ready</span>{/if}
                </span>
                <span class="d-slug">{d.slug}</span>
                {#if d.tags?.length}
                  <span class="d-tags">
                    {#each d.tags as tag (tag)}<span class="tag-pill">{tag}</span>{/each}
                  </span>
                {/if}
                <span class="d-mobile-meta">{d.head}{#if d.ready} · Ready{/if} · {d.elementCount} elements · {d.annotationCount} notes · {fmtDate(d.updatedAt)}</span>
              </span>
              <span class="d-cell num d-desk mono">{d.head}</span>
              <span class="d-cell num d-desk">{d.elementCount}</span>
              <span class="d-cell num d-desk">{d.annotationCount}</span>
              <span class="d-cell num d-date d-desk">{fmtDate(d.updatedAt)}</span>
            </a>
          </li>
        {/each}
      </ul>
    {/if}
  {/if}
</div>
