<script>
  import { onMount } from 'svelte';
  import { layoutDiagram } from './layout.js';
  import { ICON_MINUS, ICON_PLUS } from './icons.js';

  let { model, selectedId = null, noteCounts = {}, onSelect = () => {} } = $props();

  const PAD = 40;
  const MIN_FIT = 0.6;

  let layout = $derived(layoutDiagram(model));
  let wellEl = $state(null);
  let fitScale = $state(1);
  let zoom = $state(null);
  let scale = $derived(zoom ?? fitScale);
  let sceneW = $derived(layout.bounds.width + PAD * 2);
  let sceneH = $derived(layout.bounds.height + PAD * 2);

  function recomputeFit() {
    if (!wellEl) return;
    const cs = getComputedStyle(wellEl);
    const padX = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight);
    const padY = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
    const w = Math.max(80, wellEl.clientWidth - padX);
    const h = Math.max(80, wellEl.clientHeight - padY);
    // Fit the scene inside the well, never enlarging past 100%, and never so
    // small that diagram text stops being legible — below MIN_FIT the well scrolls.
    fitScale = Math.max(MIN_FIT, Math.min(1, w / sceneW, h / sceneH));
  }

  onMount(() => {
    recomputeFit();
    const ro = new ResizeObserver(recomputeFit);
    if (wellEl) ro.observe(wellEl);
    return () => ro.disconnect();
  });

  // A new version (or resized diagram) returns to fit.
  $effect(() => {
    sceneW;
    sceneH;
    zoom = null;
    recomputeFit();
  });

  // Click / keyboard selection. Listeners are attached to the DOM node rather
  // than written as on:click on a static div, so keyboard users get the same
  // selection through each element's role="button" (Enter / Space).
  function pick(el) {
    const hitId = el.dataset.id;
    const item = layout.items.find((i) => i.id === hitId);
    if (hitId === selectedId && item?.parentId) onSelect(item.parentId);
    else onSelect(hitId);
  }

  function handleClick(e) {
    const el = e.target.closest?.('.el');
    if (!el) {
      if (selectedId) onSelect(null);
      return;
    }
    pick(el);
  }

  function handleKey(e) {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const el = e.target.closest?.('.el');
    if (!el) return;
    e.preventDefault();
    pick(el);
  }

  $effect(() => {
    const el = wellEl;
    if (!el) return;
    el.addEventListener('click', handleClick);
    el.addEventListener('keydown', handleKey);
    return () => {
      el.removeEventListener('click', handleClick);
      el.removeEventListener('keydown', handleKey);
    };
  });

  function zoomBy(factor) {
    const base = zoom ?? fitScale;
    zoom = Math.round(Math.min(2.5, Math.max(0.3, base * factor)) * 100) / 100;
  }
</script>

<div class="canvas-frame" role="group" aria-label="Rendered diagram: {layout.items.length} elements">
  <div class="canvas-well" bind:this={wellEl}>
    <div class="stage-wrap" style="width:{Math.round(sceneW * scale)}px;height:{Math.round(sceneH * scale)}px">
      <div class="stage" style="width:{sceneW}px;height:{sceneH}px;transform:scale({scale})">
        {#each layout.items as it (it.id)}
          {@const count = noteCounts[it.id] ?? 0}
          {#if it.kind === 'box'}
            <div
              class="el el-box tone-{it.tone}"
              class:has-children={it.hasChildren}
              class:is-selected={it.id === selectedId}
              class:has-notes={count > 0}
              data-id={it.id}
              data-kind="box"
              role="button"
              tabindex="0"
              aria-pressed={it.id === selectedId ? 'true' : 'false'}
              aria-label="{it.hasChildren ? 'Container box' : 'Box'} {it.id}{count ? `, ${count} ${count === 1 ? 'note' : 'notes'}` : ''}"
              style="left:{it.x - layout.bounds.minX + PAD}px;top:{it.y - layout.bounds.minY + PAD}px;width:{it.width}px;height:{it.height}px"
            >
              {#if it.text}<span class="el-label">{it.text}</span>{/if}
            </div>
          {:else}
            <div
              class="el el-text"
              class:is-selected={it.id === selectedId}
              class:has-notes={count > 0}
              data-id={it.id}
              data-kind="text"
              role="button"
              tabindex="0"
              aria-pressed={it.id === selectedId ? 'true' : 'false'}
              aria-label="Text element {it.id}{count ? `, ${count} ${count === 1 ? 'note' : 'notes'}` : ''}"
              style="left:{it.x - layout.bounds.minX + PAD}px;top:{it.y - layout.bounds.minY + PAD}px;width:{it.width}px"
            >{it.text}</div>
          {/if}
          {#if count > 0}
            <span
              class="el-badge"
              data-badge-for={it.id}
              aria-hidden="true"
              style="left:{it.x - layout.bounds.minX + PAD + it.width - 9}px;top:{it.y - layout.bounds.minY + PAD - 9}px"
            >{count}</span>
          {/if}
        {/each}
      </div>
    </div>
  </div>

  <div class="canvas-controls" role="group" aria-label="Zoom">
    <button class="zoom-btn" aria-label="Zoom out" onclick={() => zoomBy(1 / 1.25)}>{@html ICON_MINUS}</button>
    <span class="zoom-read" aria-live="polite">{Math.round(scale * 100)}%</span>
    <button class="zoom-btn" aria-label="Zoom in" onclick={() => zoomBy(1.25)}>{@html ICON_PLUS}</button>
    <button class="zoom-fit" onclick={() => (zoom = null)}>Fit</button>
  </div>
</div>
