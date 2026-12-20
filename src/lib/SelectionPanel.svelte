<script>
  import { tick } from 'svelte';
  import { fmtDateTime, plural } from './format.js';
  import { ICON_CLOSE } from './icons.js';

  let { elements, links = [], annotations, selectedId, readOnly = false, onselect, onadd, onupdate, ondelete } = $props();

  let adding = $state(false);
  let draft = $state('');
  let editingId = $state(null);
  let editDraft = $state('');
  let confirmId = $state(null);
  let busy = $state(false);
  let error = $state('');
  let composerEl = $state(null);

  // selectedId is either an element id or "link:<from->to>".
  let linkKey = $derived(selectedId && selectedId.startsWith('link:') ? selectedId.slice(5) : null);
  let link = $derived(linkKey ? (links.find((l) => `${l.from}->${l.to}` === linkKey) ?? null) : null);
  let element = $derived(linkKey ? null : (elements.find((e) => e.id === selectedId) ?? null));
  let notes = $derived(annotations.filter((a) => (linkKey ? a.linkId === linkKey : a.elementId === selectedId)));
  let childCount = $derived(elements.filter((e) => e.parentId === selectedId).length);

  // Root-most ancestor first, ending with the direct parent.
  let ancestors = $derived.by(() => {
    const chain = [];
    let cur = element;
    const seen = new Set();
    while (cur?.parentId && !seen.has(cur.id)) {
      seen.add(cur.id);
      cur = elements.find((e) => e.id === cur.parentId);
      if (cur) chain.unshift(cur);
    }
    return chain;
  });

  // Focus the composer as soon as it opens.
  $effect(() => {
    if (adding && composerEl) {
      composerEl.focus();
      composerEl.scrollIntoView({ block: 'nearest' });
    }
  });

  async function openComposer() {
    error = '';
    adding = true;
    draft = '';
    await tick();
  }

  async function submitAdd() {
    error = '';
    if (!draft.trim()) {
      error = 'Write a note first.';
      return;
    }
    busy = true;
    try {
      await onadd(selectedId, draft);
      adding = false;
      draft = '';
    } catch (err) {
      error = err.message || 'Could not save the note.';
    } finally {
      busy = false;
    }
  }

  function startEdit(note) {
    error = '';
    confirmId = null;
    editingId = note.id;
    editDraft = note.comment;
  }

  async function submitEdit(id) {
    error = '';
    if (!editDraft.trim()) {
      error = 'Write a note first.';
      return;
    }
    busy = true;
    try {
      await onupdate(id, editDraft);
      editingId = null;
    } catch (err) {
      error = err.message || 'Could not save the note.';
    } finally {
      busy = false;
    }
  }

  async function submitDelete(id) {
    error = '';
    busy = true;
    try {
      await ondelete(id);
      confirmId = null;
    } catch (err) {
      error = err.message || 'Could not delete the note.';
    } finally {
      busy = false;
    }
  }
</script>

{#if !element && !link}
  <div class="panel-empty">
    <p class="panel-empty-title">Select an element or a link</p>
    <p class="panel-empty-sub">Click any box, text box, container, parent or link to read its notes and add one.</p>
  </div>
{:else}
  <div class="panel-head">
    <div class="panel-id">
      {#if link}
        <nav class="panel-crumbs" aria-label="Link">
          <span class="crumb-here" aria-current="true">{link.from} → {link.to}</span>
        </nav>
        <p class="panel-kind">
          Link{#if link.label}<span aria-hidden="true"> · </span>“{link.label}”{/if}{#if notes.length}<span aria-hidden="true"> · </span>{plural(notes.length, 'note')}{/if}
        </p>
      {:else}
        <nav class="panel-crumbs" aria-label="Element path">
          {#each ancestors as a (a.id)}
            <button class="crumb-btn" onclick={() => onselect(a.id)}>{a.id}</button>
            <span class="crumb-sep" aria-hidden="true">›</span>
          {/each}
          <span class="crumb-here" aria-current="true">{element.id}</span>
        </nav>
        <p class="panel-kind">
          {element.kind === 'box' ? (childCount ? 'Container' : 'Box') : 'Text'}{#if childCount}<span aria-hidden="true"> · </span>{plural(childCount, 'child', 'children')}{/if}{#if notes.length}<span aria-hidden="true"> · </span>{plural(notes.length, 'note')}{/if}
        </p>
      {/if}
    </div>
    <button class="icon-btn panel-close" aria-label="Clear selection" onclick={() => onselect(null)}>
      {@html ICON_CLOSE}
    </button>
  </div>

  {#if notes.length === 0}
    <p class="panel-none">No notes on this {link ? 'link' : 'element'} yet.</p>
  {:else}
    <ul class="note-list">
      {#each notes as note (note.id)}
        <li class="note">
          {#if editingId === note.id}
            <label class="sr-only" for="edit-{note.id}">Edit note</label>
            <textarea id="edit-{note.id}" class="textarea note-textarea" bind:value={editDraft}></textarea>
            {#if error}<p class="panel-error" role="alert">{error}</p>{/if}
            <div class="note-form-actions">
              <button class="btn-outline" onclick={() => { editingId = null; error = ''; }}>Cancel</button>
              <button class="btn-primary" disabled={busy || !editDraft.trim()} onclick={() => submitEdit(note.id)}>
                {busy ? 'Saving…' : 'Save note'}
              </button>
            </div>
          {:else if confirmId === note.id}
            <p class="note-text">{note.comment}</p>
            <p class="note-confirm">Delete this note?</p>
            {#if error}<p class="panel-error" role="alert">{error}</p>{/if}
            <div class="note-form-actions">
              <button class="btn-outline" onclick={() => { confirmId = null; error = ''; }}>Cancel</button>
              <button class="btn-danger" disabled={busy} onclick={() => submitDelete(note.id)}>
                {busy ? 'Deleting…' : 'Delete note'}
              </button>
            </div>
          {:else}
            <p class="note-text">{note.comment}</p>
            <div class="note-foot">
              <span class="note-meta">{fmtDateTime(note.updatedAt)}{#if note.updatedAt !== note.createdAt} · edited{/if}</span>
              {#if !readOnly}
                <span class="note-actions">
                  <button class="note-action" onclick={() => startEdit(note)}>Edit</button>
                  <button class="note-action is-danger" onclick={() => { error = ''; editingId = null; confirmId = note.id; }}>Delete</button>
                </span>
              {/if}
            </div>
          {/if}
        </li>
      {/each}
    </ul>
  {/if}

  {#if readOnly}
    <p class="panel-readonly">Read-only version — notes can't be added or changed here. Open the current version to edit.</p>
  {:else if adding}
    <div class="note-composer">
      <label class="sr-only" for="new-note">New note</label>
      <textarea
        id="new-note"
        class="textarea note-textarea"
        bind:this={composerEl}
        bind:value={draft}
        placeholder="What should change on this element?"
      ></textarea>
      {#if error}<p class="panel-error" role="alert">{error}</p>{/if}
      <div class="note-form-actions">
        <button class="btn-outline" onclick={() => { adding = false; draft = ''; error = ''; }}>Cancel</button>
        <button class="btn-primary" disabled={busy || !draft.trim()} onclick={submitAdd}>
          {busy ? 'Saving…' : 'Save note'}
        </button>
      </div>
    </div>
  {:else}
    <button class="btn-primary panel-add" onclick={openComposer}>Add annotation</button>
  {/if}
{/if}
