<script>
  import { onMount } from 'svelte';
  import { layoutDiagram } from './layout.js';
  import { ICON_MINUS, ICON_PLUS } from './icons.js';

  let { model } = $props();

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
          {#if it.kind === 'box'}
            <div
              class="el el-box tone-{it.tone}"
              class:has-children={it.hasChildren}
              data-id={it.id}
              data-kind="box"
              style="left:{it.x - layout.bounds.minX + PAD}px;top:{it.y - layout.bounds.minY + PAD}px;width:{it.width}px;height:{it.height}px"
            >
              {#if it.text}<span class="el-label">{it.text}</span>{/if}
            </div>
          {:else}
            <div
              class="el el-text"
              data-id={it.id}
              data-kind="text"
              style="left:{it.x - layout.bounds.minX + PAD}px;top:{it.y - layout.bounds.minY + PAD}px;width:{it.width}px"
            >{it.text}</div>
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
