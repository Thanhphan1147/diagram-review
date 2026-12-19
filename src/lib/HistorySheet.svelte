<script>
  import { app, toast } from './state.svelte.js';
  import { api } from './api.js';
  import { navigate, diagramUrl } from './router.js';
  import { fmtDateTime, plural } from './format.js';

  let meta = $derived(app.diagram.meta);
  let content = $derived(app.diagram.content);
  let versions = $derived(meta ? [...meta.versions].reverse() : []);
  let events = $derived(app.diagram.events ?? []);
  let activity = $derived([...events].reverse());
  let isHeadView = $derived(!!content && !!meta && content.version.id === meta.head);
  let totalNotes = $derived(meta ? meta.versions.reduce((n, v) => n + v.annotationCount, 0) : 0);

  let confirmVersionId = $state(null);
  let confirmDiagram = $state(false);
  let busy = $state(false);
  let error = $state('');

  function view(v) {
    app.modal = null;
    navigate(diagramUrl(meta.slug, v.id));
  }

  // Swap the dialog's content in place: the <dialog> stays open, and a
  // close/reopen race can never swallow the rollback sheet.
  function startRollback(v) {
    error = '';
    confirmVersionId = null;
    confirmDiagram = false;
    app.modal = { type: 'rollback', to: v.id };
  }

  async function refreshMeta() {
    try {
      const [listRes, metaRes] = await Promise.all([api.diagrams(), api.diagram(meta.slug)]);
      app.diagrams.items = listRes.diagrams;
      app.diagram.meta = metaRes.diagram;
    } catch {
      /* the server answered the delete; the next load re-syncs the list */
    }
  }

  async function deleteVersion(v) {
    if (busy) return;
    error = '';
    busy = true;
    try {
      const res = await api.deleteVersion(meta.slug, v.id);
      app.diagram.meta = res.diagram;
      confirmVersionId = null;
      await refreshMeta();
      toast(`${v.id} deleted`);
    } catch (err) {
      error = err.message || 'Could not delete the version.';
    } finally {
      busy = false;
    }
  }

  async function deleteDiagram() {
    if (busy) return;
    error = '';
    busy = true;
    try {
      await api.deleteDiagram(meta.slug);
      app.modal = null;
      navigate('/');
      toast('Diagram deleted');
    } catch (err) {
      error = err.message || 'Could not delete the diagram.';
    } finally {
      busy = false;
    }
  }
</script>

<div class="modal-body">
  <h2 class="modal-title">History</h2>
  <p class="modal-sub">{meta?.title} — versions, newest first.</p>

  <ul class="hist-list">
    {#each versions as v (v.id)}
      <li class="hist-item">
        <div class="hist-row">
          <div class="hist-main">
            <span class="hist-head">
              <span class="mono hist-v">{v.id}</span>
              {#if v.isHead}<span class="pill pill-neutral">Head</span>{/if}
              {#if v.isHead && meta.ready}<span class="pill pill-positive">Ready</span>{/if}
            </span>
            {#if v.note}<span class="hist-note">{v.note}</span>{:else}<span class="hist-nonote">No note</span>{/if}
            <span class="hist-meta">
              {fmtDateTime(v.createdAt)} · {plural(v.elementCount, 'element')} · {plural(v.annotationCount, 'note')}{#if v.baseId} · based on {v.baseId}{/if}
            </span>
          </div>
          <div class="hist-actions">
            {#if content?.version.id === v.id}
              <span class="hist-cur">Viewing</span>
            {:else}
              <button class="btn-outline hist-view" onclick={() => view(v)}>View</button>
            {/if}
            {#if isHeadView && !v.isHead}
              <button class="btn-outline hist-action" onclick={() => startRollback(v)}>Roll back</button>
              <button
                class="hist-del"
                onclick={() => {
                  error = '';
                  confirmDiagram = false;
                  confirmVersionId = confirmVersionId === v.id ? null : v.id;
                }}>Delete</button>
            {/if}
          </div>
        </div>

        {#if confirmVersionId === v.id}
          <div class="hist-confirm">
            <p>Delete {v.id} and its {plural(v.annotationCount, 'note')}? {meta.head} stays current, and this can’t be undone.</p>
            {#if error}<p class="form-error" role="alert">{error}</p>{/if}
            <div class="hist-confirm-actions">
              <button class="btn-outline" onclick={() => { confirmVersionId = null; error = ''; }}>Cancel</button>
              <button class="btn-danger" disabled={busy} onclick={() => deleteVersion(v)}>
                {busy ? 'Deleting…' : `Delete ${v.id}`}
              </button>
            </div>
          </div>
        {/if}
      </li>
    {/each}
  </ul>

  {#if activity.length}
    <h3 class="hist-section">Activity</h3>
    <ul class="hist-list act-list">
      {#each activity as e (e.id)}
        <li class="hist-row act-row">
          <div class="hist-main">
            <span class="hist-head">
              <span class="mono hist-v">{e.from} → {e.to}</span>
              <span class="act-kind">Rolled back</span>
            </span>
            <span class="hist-note">{e.reason}</span>
            <span class="hist-meta">{fmtDateTime(e.at)} · by {e.by}</span>
          </div>
        </li>
      {/each}
    </ul>
  {/if}

  {#if confirmDiagram}
    <div class="hist-confirm hist-confirm-diagram">
      <p>Delete {meta?.title} — {plural(meta?.versions.length ?? 0, 'version')} and {plural(totalNotes, 'note')}? This can’t be undone.</p>
      {#if error}<p class="form-error" role="alert">{error}</p>{/if}
      <div class="hist-confirm-actions">
        <button class="btn-outline" onclick={() => { confirmDiagram = false; error = ''; }}>Cancel</button>
        <button class="btn-danger" disabled={busy} onclick={deleteDiagram}>{busy ? 'Deleting…' : 'Delete diagram'}</button>
      </div>
    </div>
  {/if}
</div>

<div class="modal-actions hist-foot">
  <button type="button" class="hist-del hist-del-diagram" onclick={() => { error = ''; confirmVersionId = null; confirmDiagram = true; }}>
    Delete diagram
  </button>
  <button type="button" class="btn-outline" onclick={() => (app.modal = null)}>Close</button>
</div>
