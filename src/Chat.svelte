<script lang="ts">
  import { prefersReducedMotion } from 'svelte/motion'
  import { untrack } from 'svelte'
  import { fade } from 'svelte/transition'
  import Transcript from './Transcript.svelte'
  import SearchArt, { CATCH_MS } from './SearchArt.svelte'
  import { countryName, flag } from './countries'
  import { actionButton, composer, retryButton, searchClock, skipCount } from './controls'
  import type { Action, Snapshot } from './session'
  import { blocked } from './compatibility'
  import { regions } from './matchmaking'
  import { SKIP_LIMIT } from './filter'

  let { snapshot, interestCount, act, retry, visible, hidden, code, choose, leave, stay, mini, typewriter = false }: {
    interestCount: number
    stay: () => void
    mini: boolean
    visible: boolean
    hidden: boolean
    typewriter?: boolean
    code: string
    choose: (code: string) => void
    leave: () => void
    snapshot: Snapshot
    act: (action: Action) => Promise<boolean>
    retry: () => Promise<void>
  } = $props()

  let phase = $derived(snapshot.phase)
  let live = $derived(phase === 'live')
  let conversation = $derived(live || phase === 'ended')
  let health = $derived(snapshot.compatibility)
  const number = new Intl.NumberFormat('en-US')
  let online = $derived(phase === 'searching' && !snapshot.recovering ? snapshot.online : null)
  let notice = $derived(snapshot.recoveryNotice
    ? snapshot.incident?.reason === 'reconnect' ? 'Reconnecting…' : 'Checking the website again…' : '')
  let noSend = $derived(!!snapshot.recovering || blocked(health, 'input', 'send', 'messages'))
  let noNext = $derived(!!snapshot.recovering || blocked(health, 'next', 'messages'))
  let countdown = $derived(Math.ceil((snapshot.guardMs || 0) / 1000))
  let unknown = $derived(snapshot.unknownEpoch !== undefined)
  let warning = $derived(snapshot.recovering ? notice : blocked(health, 'messages') ? 'Can’t read the chat. Checking again…'
    : noSend && live ? 'Send paused. Your draft is safe while we check the controls.'
    : noNext ? 'Next is unavailable. Checking again…'
    : '')
  let switching = $state(false)
  let seconds = $state(0)
  let destination = $derived(code ? countryName(code) : 'Any country')
  let searchScreen = $derived(phase === 'searching' || phase === 'paused')
  let searchPaused = $derived(!!snapshot.recovering || phase === 'paused' || (!!code && blocked(health, 'country', 'messages', 'input', 'next')))

  // Keep the same person on screen through the handoff. The conversation
  // mounts underneath right away, including when verification goes straight to live.
  let catching = $state('')
  let lastMatch: number | undefined
  let still = $derived(hidden || !visible || prefersReducedMotion.current)
  let liveEpoch = $derived(live ? snapshot.epoch : null)
  $effect.pre(() => {
    const epoch = liveEpoch
    const paused = still
    catching = ''
    if (epoch === null || epoch === lastMatch) return
    lastMatch = epoch
    if (paused) return
    const country = untrack(() => snapshot.country)
    catching = country?.match(/^\p{Regional_Indicator}{2}/u)?.[0] ?? flag('')
    const timer = window.setTimeout(() => { catching = '' }, CATCH_MS)
    return () => window.clearTimeout(timer)
  })

  // Fade the controls first but keep their space until the catch completes.
  function fadeDetails(node: HTMLElement) {
    return fade(node, { duration: live && !still ? CATCH_MS : 0, easing: t => Math.min(1, t * 5) })
  }

  // A new destination starts a fresh search. Skipped peers and DOM updates
  // do not interrupt this clock or restart the search animation.
  let searchingFor = $derived(phase === 'searching' ? code : null)
  let searchStart = $derived.by(() => searchingFor === null ? null : performance.now())
  $effect(() => {
    const start = searchStart
    if (start === null || hidden || !visible) return
    const update = () => { seconds = Math.floor((performance.now() - start) / 1000) }
    update()
    const timer = window.setInterval(update, 1000)
    return () => window.clearInterval(timer)
  })

  async function next() {
    if ((!conversation && !unknown) || switching || noNext || countdown) return
    switching = true
    await act({ kind: 'next', confirm: snapshot.confirming })
    switching = false
  }

  // Type anywhere to type: a printable key outside any field goes to the composer.
  function typeAnywhere(event: KeyboardEvent) {
    if (!live || !visible || event.defaultPrevented || event.isComposing || event.metaKey || event.ctrlKey || event.altKey) return false
    if (event.key.length !== 1 || event.key === ' ') return false
    const target = event.target as HTMLElement | null
    if (target?.closest('input, textarea, select, [contenteditable], button, [role=combobox]')) return false
    if (document.querySelector('[data-glass-popup], [role=dialog], [role=alertdialog]')) return false
    const field = document.querySelector<HTMLInputElement>('.conversation .composer input:enabled')
    if (!field) return false
    // Focus now; the browser then types this very key into the field.
    field.focus({ preventScroll: true })
    return true
  }

  function keyboard(event: KeyboardEvent) {
    if (typeAnywhere(event)) return
    if (event.key !== 'Escape' || !visible || event.defaultPrevented || document.querySelector('[data-glass-popup], [role=dialog], [role=alertdialog], [aria-expanded=true]')) return
    if (event.target instanceof HTMLInputElement && !event.target.closest('.conversation')) return
    if (event.repeat || event.isComposing) return
    if (conversation || unknown) {
      event.preventDefault()
      if (snapshot.rematch) stay()
      else void next()
    }
  }

</script>

<svelte:window onkeydown={keyboard} />

{#if conversation}
  {#key snapshot.epoch}
    <section class="conversation" aria-label="Chat" out:fade={{ duration: prefersReducedMotion.current ? 0 : 110 }}>
      <Transcript messages={snapshot.messages} typing={live && snapshot.typing} ended={!live} {visible} {typewriter} resuming={!!snapshot.rematch} />
      <div class="confirm" role="status">
        {#if warning}<span>{warning}</span>{:else if snapshot.confirming}<span>Press Skip or Escape again to leave this chat.</span>
        {:else if live && snapshot.interestNotice}<span class="interest-notice" title={snapshot.interestNotice}>{snapshot.interestNotice}</span>{/if}
      </div>
      {#if snapshot.rematch}
        <div class="rematching">
          <span role="status">New search in {snapshot.rematch}s</span>
          <div use:actionButton={{ label: 'Stay', activate: stay }}></div>
          <div use:actionButton={{ label: 'Next now', activate: next, primary: true, disabled: noNext }}></div>
        </div>
      {:else}
      <div use:composer={{ mini, visible, live, noSend, countdown, noNext: noNext || !!countdown, confirming: snapshot.confirming, limit: snapshot.limit, next, act }}></div>
      {/if}
    </section>
  {/key}
{/if}
{#if !conversation || catching}
  <section class="waiting" inert={!!catching}>
    {#if searchScreen || catching}
      <SearchArt still={still || (searchScreen && searchPaused)} {catching} skip={snapshot.skipEvent} pending={snapshot.pendingFlag} guarded={!!countdown} {code} />
    {/if}
    <!-- Searching, paused and failed each enter afresh instead of swapping in place. -->
    {#if searchScreen}
      <div class="search-details" out:fadeDetails>
        {#key phase}
          {#key code}
            <div use:searchClock={{ seconds }}></div>
          {/key}
          {#key code}
            <h2 class="destination" role="status">
              <span class="country-flag" aria-hidden="true">{flag(code)}</span>
              <span>
                {#if phase === 'paused'}
                  Search paused
                {:else if code}
                  Finding someone in <strong>{destination}</strong>
                {:else}
                  Looking for a stranger…
                {/if}
              </span>
            </h2>
          {/key}
          {#if snapshot.region || (snapshot.interests && interestCount)}
            <div class="search-context">
              {#if snapshot.region}<span>{snapshot.widened ? 'Expanded to Global' : regions[snapshot.region]}</span>{/if}
              {#if snapshot.interests && interestCount}<span>{interestCount} {interestCount === 1 ? 'interest' : 'interests'}</span>{/if}
            </div>
          {/if}
          {#if notice}
            <p role="status">{notice}</p>
          {:else if snapshot.serverWait}
            <p role="status">{snapshot.serverWait}</p>
          {:else if phase === 'paused'}
            <p>{SKIP_LIMIT} matches skipped. Continue with {destination} or change the filter.</p>
          {:else if code}
            {#key code}
              {#if unknown}
                <p role="status">Waiting for a country. Auto-skip is paused.</p>
                <div class="unknown-actions">
                  <div use:actionButton={{ label: 'Show chat', disabled: !!snapshot.recovering, activate: () => act({ kind: 'showChat' }), primary: true }}></div>
                  <div use:actionButton={{ label: countdown ? 'Skip in ' + countdown + 's' : snapshot.confirming ? 'Skip?' : 'Skip', activate: next, disabled: noNext || !!countdown || switching }}></div>
                </div>
              {:else if searchPaused && !snapshot.recovering}
                <p role="status">{blocked(health, 'country') ? 'Waiting for a reliable country. Automatic skipping is paused.' : 'Checking chat controls. Automatic skipping is paused.'}</p>
              {/if}
            {/key}
          {/if}
          {#if phase === 'searching'}
            <div class="search-context search-counts">
              {#if online}
                <span class="online-count" title="Online across all rooms">{number.format(online.count)}{online.plus ? '+' : ''} online</span>
              {/if}
              {#if code}<div use:skipCount={{ skipped: snapshot.skipped }}></div>{/if}
              {#if countdown && snapshot.pendingFlag}
                <span>· Skipping in {countdown}s</span>
              {/if}
            </div>
          {/if}
          <div class="actions">
            {#if code}
              <div use:actionButton={{ label: 'Any country', activate: () => { choose(''); if (phase === 'paused') void retry() } }}></div>
            {/if}
            {#if phase === 'paused'}
              <div use:actionButton={{ label: 'Continue', activate: retry, primary: true }}></div>
            {:else}
              {#if snapshot.canRestart}
                <div use:actionButton={{ label: 'Restart search', activate: retry }}></div>
              {/if}
              <div use:actionButton={{ label: 'Stop search', activate: leave }}></div>
            {/if}
          </div>
        {/key}
      </div>
    {:else if !catching}
      <h2 role="alert">
        {phase === 'lost' ? 'Connection lost' : snapshot.failure === 'close' ? 'Couldn’t restart the session'
          : snapshot.failure === 'startup' ? 'Couldn’t start TwoStrangers'
          : snapshot.failure === 'layout' ? 'Website compatibility issue' : 'Connection lost'}
      </h2>
      <p>{snapshot.incident?.reason === 'timeout' ? 'The website stopped responding. Try again to start a new session.'
        : snapshot.incident?.reason === 'response' ? 'The website returned an unexpected response. Try again to reconnect.'
        : blocked(health, 'start') ? 'Couldn’t identify a unique Start button. See Website compatibility in About.'
        : blocked(health, 'layout') ? 'Couldn’t read the chat layout. See Website compatibility in About.'
        : phase === 'error' ? 'The site didn’t respond as expected.' : 'You can try connecting again.'}</p>
      <div use:retryButton={{ retry }}></div>
    {/if}
  </section>
{/if}
