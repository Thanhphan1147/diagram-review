<script>
  import { app } from './state.svelte.js';
  import { navigate, diagramUrl } from './router.js';
  import { fmtDateTime } from './format.js';

  let meta = $derived(app.diagram.meta);
  let versions = $derived(meta ? [...meta.versions].reverse() : []);

  function view(v) {
    app.modal = null;
    navigate(diagramUrl(meta.slug, v.id));
  }
</script>

<div class="modal-body">
  <h2 class="modal-title">History</h2>
  <p class="modal-sub">{meta?.title} — versions, newest first.</p>

  <ul class="hist-list">
    {#each versions as v (v.id)}
      <li class="hist-row">
        <div class="hist-main">
          <span class="hist-head">
            <span class="mono hist-v">{v.id}</span>
            {#if v.isHead}<span class="pill pill-neutral">Head</span>{/if}
          </span>
          <span class="hist-note">{v.note}</span>
          <span class="hist-meta">{fmtDateTime(v.createdAt)} · {v.elementCount} elements · {v.annotationCount} notes</span>
        </div>
        {#if app.diagram.content?.version.id === v.id}
          <span class="hist-cur">Viewing</span>
        {:else}
          <button class="btn-outline hist-view" onclick={() => view(v)}>View</button>
        {/if}
      </li>
    {/each}
  </ul>
</div>

<div class="modal-actions">
  <button type="button" class="btn-outline" onclick={() => (app.modal = null)}>Close</button>
</div>
