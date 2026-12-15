<script module lang="ts">
  export const CATCH_MS = 500
  const THROW_MS = 700

  // Map design pixels to em so Mini Mode scales the entire flight with the person.
  const frame = (duration: number) => (ms: number, x: number, y: number, scale = 1, opacity = 1) => {
    return { offset: ms / duration, transform: `translate(${x / 10}em, ${y / 10}em) scale(${scale})`, opacity }
  }

  const skipFrame = frame(THROW_MS)
  const catchFrame = frame(CATCH_MS)

  // Move the flag along an ellipse without turning the emoji upside down.
  const orbit = Array.from({ length: 25 }, (_, i) => {
    const angle = (135 + i * 10) * Math.PI / 180
    return skipFrame(105 + i * 14, 54 * Math.cos(angle), 52 * Math.sin(angle) - 3)
  })
  const toss = [
    skipFrame(0, -97, 16, .45, 0), skipFrame(65, -56, 39, .92), ...orbit,
    skipFrame(490, 43, 18, .95), skipFrame(535, 41, 17, .94),
    skipFrame(615, 82, -18, .84, .85), skipFrame(700, 126, -35, .5, 0),
  ]
  const receive = [
    catchFrame(0, 56, -21, .35, 0), catchFrame(105, 51, -34, 1.14),
    catchFrame(160, 43, -30), catchFrame(235, 35, -3, .97),
    catchFrame(300, 0, 25, .89), catchFrame(365, 0, 16, .97),
    catchFrame(430, 0, 21, .94), catchFrame(500, 0, 21, .94),
  ]
</script>

<script lang="ts">
  import { untrack } from 'svelte'
  import type { Snapshot } from './session'
  import { flag } from './countries'

  let { still, catching, skip, pending, guarded, code }: {
    still: boolean
    catching: string
    pending?: string
    guarded: boolean
    skip?: Snapshot['skipEvent']
    code: string
  } = $props()

  const id = $props.id()
  const decorations = ['JP', 'BR', 'FR', 'CA', 'AU']
  let scene: HTMLDivElement
  let head: SVGGElement
  let left: SVGGElement
  let right: SVGGElement
  type Flight = { symbol: string, match: boolean, from?: string }
  let token = $state<HTMLDivElement>()
  let circling = $state('')
  let release: string | undefined
  $effect.pre(() => {
    if (skip && token && circling === skip.flag) release = getComputedStyle(token).transform
    if (!pending || still || catching) circling = ''
    else if (guarded || circling) circling = pending
  })
  let flights = $state.raw<Flight[]>([])
  let lastSkip: number | undefined

  function play(token: HTMLDivElement, item: Flight) {
    const { match } = item
    // Finish from the current orbit position even if the guard ends late.
    const cut = item.from ? 330 : 0
    const duration = match ? CATCH_MS : THROW_MS - cut
    const frames = item.from ? [{ offset: 0, transform: item.from, opacity: 1 },
      ...toss.slice(-4).map(f => ({ ...f, offset: (f.offset * THROW_MS - cut) / duration }))] : match ? receive : toss
    const flight = token.animate(frames, { duration })
    const gestures = match ? [
      head.animate({ transform: ['none', 'translateY(4px) scale(.97)', 'none'] }, { delay: 245, duration: 180, easing: 'ease-in-out' }),
      ...[left, right].map((hand, i) => hand.animate(
        { transform: ['none', `translate(${i ? -10 : 10}px, -4px)`] },
        { delay: 125, duration: 170, easing: 'ease-out', fill: 'forwards' }
      )),
      scene.animate([{opacity: 1}, {opacity: 0}], { delay: 400, duration: 100, fill: 'forwards' }),
    ] : [
      right.animate({ transform: ['none', 'translate(4px, 2px)', 'translate(13px, -11px)', 'none'] },
        { delay: 425 - cut, duration: 265, easing: 'ease-in-out' }),
      head.animate({ transform: ['none', 'rotate(-6deg)', 'rotate(4deg)', 'none'] },
        { delay: 390 - cut, duration: 300, easing: 'ease-in-out' }),
    ]
    flight.onfinish = () => { flights = flights.filter(other => other !== item) }
    return {
      destroy() {
        flight.onfinish = null
        flight.cancel()
        for (const animation of gestures) animation.cancel()
      },
    }
  }

  // Let a previous throw finish beside the incoming flag, never queue them.
  // Consume events while hidden too, so returning can't replay an old skip.
  let destination: string | undefined
  $effect(() => {
    const reset = destination !== code
    destination = code
    if (still || reset) flights = []
    if (catching) {
      if (!still) flights = [{ symbol: catching, match: true }]
      return
    }
    const previous = untrack(() => flights.at(-1))
    if (previous?.match) flights = []
    if (!skip || lastSkip === skip.epoch) return
    lastSkip = skip.epoch
    if (still) return
    const incoming = { symbol: skip.flag, match: false, from: release }
    release = undefined
    flights = previous && !previous.match ? [previous, incoming] : [incoming]
  })
</script>

<div class="search-art" class:still class:catching aria-hidden="true">
  <div class="scene" bind:this={scene}>
    <div class="ambient" class:busy={flights.length > 0 || !!circling}>
      {#each decorations.filter(c => c !== code).slice(0, 4) as country}
        <span class="country-flag" class:dim={circling === flag(country) || flights.some(item => item.symbol === flag(country))}>{flag(country)}</span>
      {/each}
    </div>
    <svg viewBox="0 0 80 84" class="person" fill="none" stroke-width="1.9">
      <defs>
        <linearGradient id="{id}-ice" x2=".7" y2="1">
          <stop stop-color="#fff"/><stop offset="1" stop-color="#b4d5ff"/>
        </linearGradient>
        <linearGradient id="{id}-rose" x2=".9" y2=".8">
          <stop stop-color="#b8aaff"/><stop offset="1" stop-color="#fbc4d7"/>
        </linearGradient>
      </defs>
      <path d="M9 71C9 54 23 44 40 44S71 54 71 71C71 81 60 82 40 82S9 81 9 71Z"
        fill="url(#{id}-rose)" stroke="#ffeafa"/>
      <g bind:this={head} class="head">
        <circle cx="40" cy="26" r="24" fill="url(#{id}-ice)" stroke="white"/>
        <g fill="#172d67">
          <circle cx="33" cy="27" r="3.15"/><circle cx="47" cy="27" r="3.15"/>
        </g>
      </g>
      <g fill="url(#{id}-ice)" stroke="white">
        <g bind:this={left}><circle cx="11" cy="68" r="8.5"/></g>
        <g bind:this={right}><circle cx="69" cy="68" r="8.5"/></g>
      </g>
    </svg>
    {#if circling}
      <div class="flight circling" bind:this={token}><span class="country-flag">{circling}</span></div>
    {/if}
    {#each flights as item (item)}
      <div class="flight" use:play={item}><span class="country-flag">{item.symbol}</span></div>
    {/each}
  </div>
</div>

<style>
  .search-art {
    position: relative;
    flex: none;
    pointer-events: none;
    font-size: 10px;
    width: 21em;
    height: 12em;
    margin-bottom: 4px;
  }
  :global(.mini) .search-art { font-size: 7px; }
  @media (max-height: 490px) {
    :global(.mini .waiting:has(.search-details p)) .search-art { font-size: 5px; }
  }
  .scene, .ambient { position: absolute; inset: 0; }
  .scene { display: grid; place-items: center; }
  .scene::before {
    content: '';
    position: absolute;
    inset: -40%;
    background:
      radial-gradient(ellipse 37% 48% at 41% 42%, #78b5ff20, transparent),
      radial-gradient(ellipse 35% 46% at 61% 60%, #bba0ff1c, transparent);
  }
  .person { position: relative; width: 7em; overflow: visible; }
  .head { transform-box: fill-box; transform-origin: 50% 90%; }
  .flight { position: absolute; display: grid; place-items: center; opacity: 0; }
  .circling { opacity: 1; animation: circle-peer 1.65s linear infinite, approach .22s ease-out; }
  @keyframes circle-peer {
    from { transform: rotate(182deg) translateX(5.5em) rotate(-182deg); }
    to { transform: rotate(542deg) translateX(5.5em) rotate(-542deg); }
  }
  @keyframes approach { from { translate: -4em 2em; scale: .5; opacity: 0; } }
  .flight span { font-size: 3.2em; }
  .ambient span { position: absolute; font-size: 2.1em; opacity: .74; }
  .ambient span:nth-child(1) { top: 9%; left: 15%; rotate: -12deg; }
  .ambient span:nth-child(2) { top: 17%; right: 8%; rotate: 10deg; animation-delay: -2.4s; }
  .ambient span:nth-child(3) { bottom: 16%; left: 6%; rotate: 8deg; animation-delay: -1.1s; }
  .ambient span:nth-child(4) { bottom: 9%; right: 17%; rotate: -9deg; animation-delay: -3.3s; }
  .ambient span.dim { opacity: 0; }
  .ambient.busy { opacity: .4; }
  .catching .ambient { opacity: 0; }
  @media (prefers-reduced-motion: no-preference) {
    .ambient, .ambient span { transition: opacity var(--t-quick) ease-out; }
    .ambient span { animation: float 4.8s ease-in-out infinite; }
    .person { animation: breathe 4s ease-in-out infinite; transform-origin: center bottom; }
    .still .person, .still .ambient span, .catching .person { animation-play-state: paused; }
  }
  @keyframes float {
    50% { transform: translate(.08em, -.23em) rotate(5deg); }
  }
  @keyframes breathe {
    50% { transform: translateY(-.14em) scale(1.015); }
  }
</style>
