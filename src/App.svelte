<script lang="ts">
  import { onMount } from 'svelte'
  import { PondApp } from './engine/PondApp'

  let canvas: HTMLCanvasElement

  onMount(() => {
    const pond = new PondApp(canvas)

    return () => pond.dispose()
  })
</script>

<main class="pond">
  <canvas bind:this={canvas} aria-label="A 3D pond surface">
    Your browser does not support canvas.
  </canvas>
</main>
