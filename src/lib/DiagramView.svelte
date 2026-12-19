<script>
  import { app } from './state.svelte.js';
  import { handleNav, diagramUrl } from './router.js';
  import { fmtDateTime, plural } from './format.js';
  import { ICON_HISTORY } from './icons.js';
  import DiagramScene from './DiagramScene.svelte';

  let { onhistory, onretry } = $props();

  let meta = $derived(app.diagram.meta);
  let content = $derived(app.diagram.content);
  let isOlder = $derived(!!content && !content.version.isHead);
  let loading = $derived(app.diagram.status === 'loading' || app.diagram.status === 'idle');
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
          <span aria-hidden="true"> · </span>{plural(content.version.elementCount, 'element')}
          <span aria-hidden="true"> · </span>{plural(content.version.annotationCount, 'note')}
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
    <DiagramScene model={content.model} />
  </div>
{/if}
