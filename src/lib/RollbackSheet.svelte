<script>
  import { app, toast } from './state.svelte.js';
  import { api } from './api.js';
  import { navigate, diagramUrl } from './router.js';

  let { to } = $props();

  // A sheet opens on a click that can still be in flight; ignore actions for a
  // moment so the opening click never confirms a destructive step by accident.
  const openedAt = Date.now();
  const GUARD_MS = 350;

  let reason = $state('');
  let busy = $state(false);
  let error = $state('');
  let areaEl = $state(null);

  let meta = $derived(app.diagram.meta);
  let head = $derived(meta?.versions.find((v) => v.id === meta.head) ?? null);
  let target = $derived(meta?.versions.find((v) => v.id === to) ?? null);

  $effect(() => {
    if (areaEl) areaEl.focus();
  });

  async function submit() {
    if (Date.now() - openedAt < GUARD_MS) return;
    if (busy || !reason.trim()) return;
    error = '';
    busy = true;
    try {
      const { event } = await api.rollback(meta.slug, { versionId: meta.head, toVersionId: to, reason: reason.trim() });
      app.modal = null;
      navigate(diagramUrl(meta.slug));
      toast(`Rolled back to ${event.to} — ${event.from} stays in history`);
    } catch (err) {
      if (err.code === 'version_conflict') {
        error = 'This version is no longer current. Reload the diagram to roll back the latest version.';
      } else {
        error = err.message || 'Could not roll back.';
      }
    } finally {
      busy = false;
    }
  }
</script>

<div class="modal-body">
  <h2 class="modal-title">Roll back to {to}?</h2>
  <p class="modal-sub">{head?.id} is rejected and {to} becomes the current version again.</p>

  <div class="rb-pair">
    <div class="rb-card">
      <span class="rb-label">Rejected</span>
      <span class="rb-v mono">{head?.id}</span>
      <span class="rb-note">{head?.note || 'No note'}</span>
    </div>
    <span class="rb-arrow" aria-hidden="true">→</span>
    <div class="rb-card rb-current">
      <span class="rb-label">Becomes current</span>
      <span class="rb-v mono">{target?.id}</span>
      <span class="rb-note">{target?.note || 'No note'}</span>
    </div>
  </div>

  <div class="form-field">
    <label for="rb-reason">Reason <span class="rb-req">— required, the next run reads it</span></label>
    <textarea
      id="rb-reason"
      class="textarea rb-reason"
      bind:this={areaEl}
      bind:value={reason}
      placeholder="Why is {head?.id} being rejected?"
      rows="3"
    ></textarea>
  </div>
  <p class="rb-hint">
    Nothing is deleted — {head?.id} stays in history with its notes and its annotations stay read-only. The next version is numbered after it.
  </p>
  {#if error}<p class="form-error" role="alert">{error}</p>{/if}
</div>

<div class="modal-actions">
  <button type="button" class="btn-outline" onclick={() => (app.modal = null)}>Cancel</button>
  <button type="button" class="btn-primary" disabled={busy || !reason.trim()} onclick={submit}>
    {busy ? 'Rolling back…' : 'Roll back'}
  </button>
</div>
