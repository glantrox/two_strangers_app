// Keep native trackpad momentum and text selection. A single frame loop
// handles coarse wheel steps and follows the moving end of a message burst.
export function transcriptScroll(
  list: HTMLElement, content: HTMLElement, rail: HTMLElement,
  following: boolean, onFollow: (value: boolean) => void, reduced: () => boolean,
) {
  const listeners = new AbortController()
  const { signal } = listeners
  let frame = 0
  let lastFrame = 0
  let wheelTarget: number | undefined
  let lastPrecise = -Infinity
  let lastTop = list.scrollTop
  let idle: number | undefined
  let drag: { id: number, offset: number } | undefined
  let travel = 0
  const end = () => list.scrollHeight - list.clientHeight
  const clamp = (value: number, max: number) => Math.min(max, Math.max(0, value))

  function follow(value: boolean) {
    if (following === value) return
    following = value
    onFollow(value)
  }

  // Only resizing can change the thumb size. Native scrolling just moves it.
  let paintedY = -1
  let paintedPercent = -1
  function paint(top: number, max: number) {
    if (max <= 1 || !travel) return
    const progress = top / max
    const y = progress * travel
    const percent = Math.round(progress * 100)
    if (y !== paintedY) {
      paintedY = y
      rail.style.setProperty('--thumb-y', y + 'px')
    }
    if (percent !== paintedPercent) {
      paintedPercent = percent
      rail.setAttribute('aria-valuenow', String(percent))
    }
  }

  function measure() {
    const total = list.scrollHeight
    const viewport = list.clientHeight
    const max = total - viewport
    if (max <= 1) {
      if (!rail.hidden) rail.hidden = true
      travel = 0
      return
    }
    if (rail.hidden) rail.hidden = false
    const height = rail.clientHeight
    const size = Math.min(height, Math.max(32, height * viewport / total))
    const top = clamp(list.scrollTop, max)
    travel = height - size
    rail.style.setProperty('--thumb-size', size + 'px')
    paint(top, max)
  }

  function stop() {
    cancelAnimationFrame(frame)
    frame = 0
    wheelTarget = undefined
  }

  function step(now: number) {
    frame = 0
    const target = wheelTarget === undefined ? end() : clamp(wheelTarget, end())
    const remaining = target - list.scrollTop
    if (reduced() || Math.abs(remaining) <= 1) {
      list.scrollTop = target
      if (wheelTarget !== undefined) follow(end() - list.scrollTop <= 2)
      wheelTarget = undefined
      return
    }
    // Frame-rate independent easing. Use the current bottom every frame so
    // wrapping typewriter text doesn't restart the animation on every line.
    const dt = Math.max(1, now - lastFrame)
    lastFrame = now
    const decay = wheelTarget === undefined ? 52 : 38
    list.scrollTop += Math.sign(remaining) * Math.max(1, Math.abs(remaining) * (1 - Math.exp(-dt / decay)))
    frame = requestAnimationFrame(step)
  }

  function glide() {
    if (reduced()) {
      const target = wheelTarget ?? end()
      stop()
      list.scrollTop = target
    } else if (!frame) {
      lastFrame = performance.now()
      frame = requestAnimationFrame(step)
    }
  }

  function interrupt() {
    if (!frame) return
    stop()
    follow(end() - list.scrollTop <= 2)
  }

  function wheel(event: WheelEvent) {
    if (event.ctrlKey || event.shiftKey || !event.deltaY || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return
    const unit = event.deltaMode === 1 ? 20 : event.deltaMode === 2 ? list.clientHeight : 1
    const delta = event.deltaY * unit
    // Many mice report 100/120 px per notch. Leave a continuous gesture
    // native even when one event happens to equal a whole notch.
    const now = performance.now()
    if (unit === 1 && delta % 100 !== 0 && delta % 120 !== 0) lastPrecise = now
    if (reduced() || now - lastPrecise < 180 || !event.cancelable) {
      interrupt()
      if (event.currentTarget === rail) list.scrollTop += delta
      return
    }
    event.preventDefault()
    wheelTarget = clamp((wheelTarget ?? list.scrollTop) + delta, end())
    if (wheelTarget < end()) follow(false)
    glide()
  }

  function scrolled() {
    const max = end()
    const top = clamp(list.scrollTop, max)
    if (max - top <= 2 && wheelTarget === undefined) follow(true)
    else if (top < lastTop && wheelTarget === undefined) {
      stop()
      follow(false)
    }
    lastTop = top
    paint(top, max)
    rail.classList.add('scrolling')
    clearTimeout(idle)
    idle = window.setTimeout(() => rail.classList.remove('scrolling'), 750)
  }

  function moveThumb(event: PointerEvent) {
    if (drag?.id !== event.pointerId || !travel) return
    const y = event.clientY - rail.getBoundingClientRect().top - drag.offset
    const max = end()
    const target = max * clamp(y, travel) / travel
    list.scrollTop = target
    follow(max - target <= 2)
    // The scroll event paints the thumb once for all pointer moves this frame.
  }

  rail.addEventListener('pointerdown', event => {
    if (event.button !== 0 || drag || !travel) return
    event.preventDefault()
    stop()
    const thumb = rail.firstElementChild!.getBoundingClientRect()
    const offset = event.clientY >= thumb.top && event.clientY <= thumb.bottom
      ? event.clientY - thumb.top : thumb.height / 2
    drag = { id: event.pointerId, offset }
    rail.setPointerCapture(event.pointerId)
    rail.classList.add('dragging')
    moveThumb(event)
  }, { signal })
  rail.addEventListener('pointermove', moveThumb, { signal })
  rail.addEventListener('lostpointercapture', () => {
    drag = undefined
    rail.classList.remove('dragging')
  }, { signal })

  list.addEventListener('scroll', scrolled, { signal, passive: true })
  list.addEventListener('wheel', wheel, { signal, passive: false })
  rail.addEventListener('wheel', wheel, { signal, passive: false })
  list.addEventListener('pointerdown', interrupt, { signal, passive: true })
  list.addEventListener('keydown', interrupt, { signal })
  rail.addEventListener('keydown', event => {
    const targets: Record<string, number> = {
      Home: 0, End: end(), ArrowUp: list.scrollTop - 40, ArrowDown: list.scrollTop + 40,
      PageUp: list.scrollTop - list.clientHeight, PageDown: list.scrollTop + list.clientHeight,
    }
    if (!Object.hasOwn(targets, event.key)) return
    event.preventDefault()
    stop()
    list.scrollTop = targets[event.key]
  }, { signal })

  // Opening a chat or returning from history doesn't replay the entire log.
  if (following) list.scrollTop = end()
  lastTop = list.scrollTop
  const resize = new ResizeObserver(() => {
    if (!drag && wheelTarget === undefined) {
      if (end() - list.scrollTop <= 2) follow(true)
      else if (following) glide()
    }
    measure()
  })
  resize.observe(list)
  resize.observe(content)
  measure()

  return {
    jump() {
      stop()
      follow(true)
      glide()
      list.focus({ preventScroll: true })
    },
    destroy() {
      stop()
      clearTimeout(idle)
      resize.disconnect()
      listeners.abort()
      rail.classList.remove('scrolling', 'dragging')
    },
  }
}
