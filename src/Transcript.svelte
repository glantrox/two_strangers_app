<script lang="ts">
  import { untrack } from 'svelte'
  import { prefersReducedMotion } from 'svelte/motion'
  import { fade } from 'svelte/transition'
  import { transcriptScroll } from './transcriptScroll'
  import { latestButton } from './controls'
  import type { Snapshot } from './session'

  let { messages, typing = false, ended = false, archived = false, visible = true, resuming = false, typewriter = false }: {
    messages: Snapshot['messages'], typing?: boolean, ended?: boolean, archived?: boolean, visible?: boolean, resuming?: boolean, typewriter?: boolean
  } = $props()
  let list = $state<HTMLDivElement>()
  let following = $state(true)
  const logId = $props.id()
  let content = $state<HTMLDivElement>()
  let rail = $state<HTMLDivElement>()
  let scroll: ReturnType<typeof transcriptScroll> | undefined
  const stamp = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
  const clock = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' })

  function jump() { scroll?.jump() }

  $effect(() => {
    if (!list || !content || !rail || !visible) return
    const controller = transcriptScroll(list, content, rail, untrack(() => following),
      value => following = value, () => prefersReducedMotion.current)
    scroll = controller
    return () => {
      controller.destroy()
      scroll = undefined
    }
  })

  // A keyed message gets one entrance on insertion. CSS animations alone
  // would replay when the hidden live thread is shown after reading history.
  function arrive(node: HTMLElement, message?: Snapshot['messages'][number]) {
    if (archived || !visible || document.hidden || prefersReducedMotion.current) return
    // The typing dots grow into this message instead (see typewrite).
    if (message && handoff(message)) return
    // Bubbles lean in from their own side; what I send rises from the composer below.
    const mine = node.classList.contains('mine')
    const side = mine ? 1 : node.matches('.bubble, .dots') ? -1 : 0
    const animation = node.animate([
      { opacity: 0, transform: `translate(${4 * side}px, ${mine ? 16 : side ? 10 : 4}px) scale(${side ? .96 : 1})`, easing: 'cubic-bezier(.2,.75,.25,1)' },
      { opacity: 1, transform: 'translateY(-1px) scale(1.006)', offset: .75, easing: 'ease-out' },
      { opacity: 1, transform: 'none' },
    ], { duration: 260 })
    return { destroy: () => animation.cancel() }
  }

  // The typing dots hand over to the message they announced: when a stranger's
  // message replaces them, its reveal starts from the dots' footprint.
  type Size = { width: number, height: number }
  let dotsNode: HTMLElement | undefined
  let dotsSize: Size | undefined
  let dotsTail: number | undefined
  let dotsLeft = -Infinity
  const handoffs = new WeakMap<Snapshot['messages'][number], Size | null>()

  function dots(node: HTMLElement) {
    dotsNode = node
    dotsSize = { width: node.offsetWidth, height: node.offsetHeight }
    dotsTail = untrack(() => messages.at(-1)?.id)
    return {
      destroy() {
        if (dotsNode === node) dotsNode = undefined
        dotsLeft = performance.now()
      },
    }
  }

  // Decided once per message, by whichever of its actions asks first.
  function handoff(message: Snapshot['messages'][number]) {
    if (!handoffs.has(message)) {
      const replacing = !!dotsNode?.isConnected || performance.now() - dotsLeft < 150
      handoffs.set(message, typewriter && !archived && !message.mine && !seen.has(message.id) && replacing && dotsSize ? dotsSize : null)
    }
    return handoffs.get(message) ?? null
  }

  // Dots that a message replaces vanish at once (the bubble takes their place);
  // dots of a stranger who stopped typing shrink away.
  function dotsOut(_node: Element) {
    const last = messages.at(-1)
    const replaced = !!last && last.id !== dotsTail && !last.mine
    return {
      duration: replaced || prefersReducedMotion.current ? 0 : 110,
      css: (t: number) => `opacity: ${t}; transform: scale(${.9 + .1 * t})`,
    }
  }

  // Messages already in the thread when it mounts never type out again.
  const seen = new Set(untrack(() => messages.map(message => message.id)))
  const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
  const PER_CHARACTER = 22
  const LONGEST = 1200
  let finishTyping: (() => void) | undefined

  // A burst used to start and immediately finish every intermediate reveal.
  // Only the last incoming message can still be animating at paint time.
  let latestIncoming = $derived(typewriter && !archived ? messages.findLast(m => !m.mine) : undefined)
  $effect(() => {
    if (!visible || prefersReducedMotion.current) finishTyping?.()
  })

  function typewrite(node: HTMLElement, message: Snapshot['messages'][number]) {
    const text = message.text
    const from = handoff(message)
    const fresh = !seen.has(message.id)
    seen.add(message.id)
    const bubble = node.parentElement
    if (!fresh || !visible || !bubble || !text || message !== latestIncoming || document.hidden || prefersReducedMotion.current) {
      node.textContent = text
      return
    }
    finishTyping?.()
    // Release the observer, keyframes and segmentation buffer after the
    // reveal, even while the bubble remains mounted in a long transcript.
    let dispose: (() => void) | undefined
    dispose = startReveal(node, bubble, text, from, () => { dispose = undefined })
    return { destroy() { dispose?.() } }
  }

  function startReveal(node: HTMLElement, bubble: HTMLElement, text: string, from: Size | null, done: () => void) {
    const offsets = Array.from(graphemes.segment(text), part => part.index)
    const step = Math.min(PER_CHARACTER, LONGEST / offsets.length)
    const start = performance.now()
    const output = document.createTextNode('')
    node.replaceChildren(output)
    let frame = 0
    let reveal: Animation | undefined
    let before = from
    let right = 0
    let lower = 0

    // ResizeObserver supplies the laid-out size before paint. Carry the
    // unfinished portion of the previous reveal into the next one without
    // forcing layout or reading animated CSS after every text change.
    const sizes = new ResizeObserver(([entry]) => {
      const { inlineSize: width, blockSize: height } = entry.borderBoxSize[0]
      const progress = reveal?.effect?.getComputedTiming().progress ?? 1
      right = Math.max(0, width - (before?.width ?? width) + right * (1 - progress))
      lower = Math.max(0, height - (before?.height ?? height) + lower * (1 - progress))
      before = { width, height }
      reveal?.cancel()
      if (right || lower) {
        reveal = bubble.animate([
          { clipPath: `inset(0 ${right}px ${lower}px 0 round var(--bubble-radius))` },
          { clipPath: 'inset(0 0 0 0 round var(--bubble-radius))' },
        ], { duration: 140, easing: 'cubic-bezier(.2,.8,.3,1)' })
      }
    })
    sizes.observe(bubble, { box: 'border-box' })

    function stop() {
      cancelAnimationFrame(frame)
      sizes.disconnect()
      bubble.removeEventListener('click', finish)
      document.removeEventListener('visibilitychange', finish)
      if (finishTyping === finish) finishTyping = undefined
      done()
    }

    function finish() {
      stop()
      reveal?.cancel()
      output.appendData(text.slice(output.length))
    }

    function tick(now: number) {
      const count = Math.floor((now - start) / step) + 1
      if (count >= offsets.length) {
        output.appendData(text.slice(output.length))
        stop()
        return
      }
      const end = offsets[count]
      if (end > output.length) output.appendData(text.slice(output.length, end))
      frame = requestAnimationFrame(tick)
    }

    finishTyping = finish
    bubble.addEventListener('click', finish)
    document.addEventListener('visibilitychange', finish)
    tick(start)
    return frame ? () => { stop(); reveal?.cancel() } : undefined
  }
</script>

<div class="thread">
  <div id={logId} class="transcript" bind:this={list} role="log" tabindex="-1"
    aria-label="Messages" aria-live={archived || !visible ? 'off' : 'polite'}>
    <div class="message-stack" bind:this={content}>
      {#if !messages.length && !ended && !archived && !typing}
        <p class="empty">Say hello to start the conversation.</p>
      {/if}
      {#each messages as message, index (message.id)}
        {@const previous = messages[index - 1]}
        {@const gap = !previous || message.at - previous.at >= 300000}
        {#if gap}
          <time use:arrive datetime={new Date(message.at).toISOString()}>{archived ? stamp.format(message.at) : clock.format(message.at)}</time>
        {/if}
        <div class="bubble" class:mine={message.mine} class:grouped={!gap && previous.mine === message.mine}
          use:arrive={message} title={stamp.format(message.at)}><span class="sr-only">{message.mine ? 'You' : 'Stranger'} </span>{#if typewriter && !archived && !message.mine}<span class="sr-only">{message.text}</span>{#key message.text}<span aria-hidden="true" use:typewrite={message}></span>{/key}{:else}{message.text}{/if}</div>
      {/each}
      {#if typing}
        <div class="dots" use:arrive use:dots out:dotsOut aria-label="Stranger is typing" role="status"><i></i><i></i><i></i></div>
      {/if}
      {#if ended}
        <p class="notice">{resuming ? 'The stranger left.' : 'The stranger left. Choose Next to meet someone new.'}</p>
      {/if}
    </div>
  </div>
  <div class="chat-rail" bind:this={rail} role="scrollbar" tabindex="0" hidden
    aria-label="Scroll messages" aria-controls={logId} aria-valuenow="0" aria-orientation="vertical">
    <div class="chat-thumb"></div>
  </div>
  {#if !following && !archived}
    <div class="jump-latest" out:fade={{ duration: prefersReducedMotion.current ? 0 : 110 }} use:latestButton={{ jump }}></div>
  {/if}
</div>
