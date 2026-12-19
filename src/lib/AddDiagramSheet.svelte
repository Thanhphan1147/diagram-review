<script>
  import { app, toast } from './state.svelte.js';
  import { api } from './api.js';
  import { navigate } from './router.js';

  let title = $state('');
  let text = $state('');
  let fileName = $state('');
  let error = $state('');
  let busy = $state(false);
  let fileEl = $state(null);

  async function pickFile(e) {
    const file = e.currentTarget.files?.[0];
    if (!file) return;
    fileName = file.name;
    error = '';
    try {
      text = await file.text();
    } catch {
      error = 'Could not read that file.';
    }
    if (fileEl) fileEl.value = '';
  }

  async function submit(e) {
    e?.preventDefault?.();
    error = '';
    if (!text.trim()) {
      error = 'Add a model JSON, or choose a .json file.';
      return;
    }
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      error = 'That is not valid JSON.';
      return;
    }
    const model =
      parsed && Array.isArray(parsed.elements)
        ? { elements: parsed.elements }
        : parsed && parsed.model && Array.isArray(parsed.model.elements)
          ? parsed.model
          : null;
    if (!model) {
      error = 'The JSON needs an "elements" array, e.g. { "elements": [ … ] }.';
      return;
    }
    const finalTitle = title.trim() || (typeof parsed.title === 'string' ? parsed.title.trim() : '');
    if (!finalTitle) {
      error = 'Give the diagram a title.';
      return;
    }
    busy = true;
    try {
      const res = await api.createDiagram({ title: finalTitle, model });
      app.diagrams.items = [res.diagram, ...app.diagrams.items.filter((d) => d.slug !== res.diagram.slug)];
      app.modal = null;
      toast('Diagram added');
      navigate(`/diagram/${encodeURIComponent(res.diagram.slug)}`);
    } catch (err) {
      error = err.message || 'Could not add the diagram.';
    } finally {
      busy = false;
    }
  }
</script>

<form class="modal-form" onsubmit={submit} novalidate>
  <div class="modal-body">
    <h2 class="modal-title">Add diagram</h2>
    <p class="modal-sub">A JSON model of boxes and text. Version v1 is created from it.</p>

    <div class="form-field">
      <label for="add-title">Title</label>
      <input id="add-title" class="input" type="text" bind:value={title} placeholder="e.g. Release flow" maxlength="120" autocomplete="off" oninput={() => (error = '')} />
    </div>

    <div class="form-field">
      <div class="field-head">
        <label for="add-json">Model JSON</label>
        <button type="button" class="text-btn file-pick" onclick={() => fileEl?.click()}>Choose file</button>
      </div>
      <input bind:this={fileEl} id="add-file" class="sr-only" type="file" accept=".json,application/json" aria-label="Choose a JSON model file" onchange={pickFile} />
      <textarea
        id="add-json"
        class="textarea"
        bind:value={text}
        oninput={() => (error = '')}
        spellcheck="false"
        placeholder={'{\n  "elements": [\n    { "id": "start", "kind": "box", "x": 0, "y": 0, "width": 180, "height": 80, "text": "Start" }\n  ]\n}'}
      ></textarea>
      {#if fileName}<p class="file-name">Loaded {fileName}</p>{/if}
    </div>

    {#if error}
      <p class="form-error" role="alert">{error}</p>
    {/if}
  </div>

  <div class="modal-actions">
    <button type="button" class="btn-outline" onclick={() => (app.modal = null)}>Cancel</button>
    <button type="submit" class="btn-primary" disabled={busy}>{busy ? 'Adding…' : 'Add diagram'}</button>
  </div>
</form>
