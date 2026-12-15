<script lang="ts">
  import { compactMenu, historyTabs, renameDialog, type Preferences } from './controls'
  import { statistics } from './StatsPanel'
  import { Activity, dayKey, type Totals } from './statistics'
  import { defaultRematch } from './filter'
  import { invoke, isTauri } from '@tauri-apps/api/core'
  import { getCurrentWindow } from '@tauri-apps/api/window'
  import { onMount, onDestroy } from 'svelte'
  import { fade } from 'svelte/transition'
  import { flip } from 'svelte/animate'
  import { prefersReducedMotion } from 'svelte/motion'
  import { confirmDelete, searchClock, swapText, startButton, toolButton, actionButton, filterButton, help, historyMenu, historySearch, notifications, toast } from './controls'
  import type { Compatibility, Report } from './compatibility'
  import { initial, Session, type Snapshot } from './session'
  import { History, type Archive, type Preview } from './history'
  import { matchTools, matchPicker, type Sheet } from './MatchPickers'
  import { savedChoices, sitePrefs, regions, type Choices } from './matchmaking'
  import { savedFilter, countryName } from './countries'
  import { Notifier } from './notify'
  import Chat from './Chat.svelte'
  import mark from './mark.svg'
  import Transcript from './Transcript.svelte'

  const desktop = isTauri()
  const history = new History()
  type Site = { current: string, previous?: string }
  type Privacy = { ready: boolean, legacy: boolean, site: Site }
  let privacy = $state.raw<Privacy>()
  let proposal = $state('')
  let checking = $state(false)
  let report = $state.raw<Report>()
  let probing = $state(false)

  async function checkCompatibility() {
    if (!desktop || busy || session || checking) return
    busy = probing = true
    try {
      await discardWarm()
      const results = await invoke<Compatibility>('check_compatibility')
      report = { at: Date.now(), results, source: 'landing' }
    } catch {
      toast.error('Couldn’t load the website. The last check is still shown.')
    } finally { busy = probing = false }
  }
  let saving = $state(localStorage.getItem('saveHistory') !== 'off')
  let notifying = $state(localStorage.getItem('notifications') !== 'off')
  let previews = $state(localStorage.getItem('notificationPreviews') === 'on')
  let typewriter = $state(localStorage.getItem('typewriter') !== 'off')
  const notifier = new Notifier(
    alert => { if (desktop) void invoke('alert', { alert }).catch(() => {}) },
    () => ({ enabled: notifying, previews }),
    () => code ? countryName(code) : '',
  )
  let encrypted = $state<boolean>()
  let snapshot = $state.raw(initial)
  let code = $state(savedFilter())
  let choices = $state.raw(savedChoices())
  let sheet = $state<Sheet>()
  let counts = $state.raw<string[]>([])
  let region = $derived(regions[snapshot.region ?? sitePrefs(code, choices).r])

  async function openPicker(which: Sheet) {
    counts = []
    sheet = which
    const active = session
    if (which === 'Regions' && active && await active.act({ kind: 'rooms' }) && session === active) {
      counts = active.counts
    }
  }

  function saveChoices(value: Choices) {
    sheet = undefined
    choices = value
    try { localStorage.setItem('matchmaking', JSON.stringify(value)) }
    catch { toast.error('Couldn’t remember these choices for next time.') }
    void session?.act({ kind: 'read' })
  }
  let busy = $state(false)
  let error = $state('')
  let session = $state.raw<Session>()
  let chatting = $derived(!!session)
  let sidebar = $state(false)
  let fullscreen = $state(false)
  let rows = $state.raw<Preview[]>([])
  let archive = $state.raw<Archive>()
  let mini = $state(false)
  let pinned = $state(localStorage.getItem('pinned') !== 'off')
  let changingMode = $state(false)
  let savedOnly = $state(false)
  let renaming = $state.raw<Preview>()
  let liveRow = $state.raw<Preview>()
  let selected = $derived(archive ?? liveRow)
  let showingStats = $state(false)
  let hidden = $state(document.hidden)
  let totals = $state.raw<Totals[]>([])
  let statsFailed = $state(false)
  let prefs = $state.raw<Preferences>(readPreferences())
  let tracking = $derived(desktop && prefs.stats && (saving || prefs.privateStats))
  let statsQueue = Promise.resolve()
  let statsRequest = 0
  // The write queue changes identity for every new local delta. While the
  // panel is open, a quiet interval doesn't need another database read.
  let loadedQueue: Promise<unknown> | undefined
  let loadedDay = 0
  const activity = new Activity(delta => {
    statsQueue = statsQueue.then(() => invoke<void>('record_statistics', { delta })).catch(() => {
      if (!statsFailed) toast.error('Couldn’t save statistics.')
      statsFailed = true
    })
  })

  function readPreferences(): Preferences {
    const base = { ...defaultRematch, stats: true, privateStats: false }
    try {
      const v = JSON.parse(localStorage.getItem('preferences') || '{}')
      return { filtered: v.filtered !== false, any: v.any === true, stats: v.stats !== false,
        privateStats: v.privateStats === true, delay: [1,3,5,10].includes(v.delay) ? v.delay : base.delay }
    } catch { return base }
  }
  function configure(change: Partial<Preferences>) {
    const next = { ...prefs, ...change }
    try {
      localStorage.setItem('preferences', JSON.stringify(next))
      const before = tracking
      prefs = next
      if (before !== tracking) activity.baseline(snapshot)
    } catch { toast.error('Couldn’t save preferences.') }
  }
  async function loadStats(periodic = false) {
    if (tracking) activity.tick()
    const queue = statsQueue
    const day = dayKey()
    if (periodic && !statsFailed && loadedQueue === queue && loadedDay === day) return
    const request = ++statsRequest
    await queue
    try {
      const result = await invoke<Totals[]>('read_statistics', { from: 0 })
      if (request !== statsRequest) return
      totals = result
      loadedQueue = queue
      loadedDay = day
      statsFailed = false
    } catch { if (request === statsRequest) statsFailed = true }
  }
  async function openStats() {
    if (verifying || busy) return
    if (showingStats) return showCurrent()
    if (mini && !(await setMode(false))) return
    selection++
    archive = undefined
    showingStats = true
    sidebar = false
    void loadStats()
  }
  async function resetStats() {
    statsRequest++
    activity.baseline(snapshot)
    const task = statsQueue.then(() => invoke<void>('reset_statistics'))
    statsQueue = task.catch(() => {})
    try {
      await task
      totals = []
      statsFailed = false
      toast.success('Statistics reset')
    } catch { toast.error('Couldn’t reset statistics.') }
  }
  onMount(() => {
    const timer = window.setInterval(() => {
      if (showingStats && !hidden) void loadStats(true)
      else if (tracking) activity.tick()
    }, 10000)
    function visibility() {
      hidden = document.hidden
      if (!hidden && showingStats) void loadStats()
    }
    document.addEventListener('visibilitychange', visibility)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', visibility)
    }
  })
  async function setMode(compact: boolean, pin = pinned) {
    if (changingMode || !desktop || (compact && (!chatting || verifying || archive || showingStats))) return false
    changingMode = true
    try {
      await invoke('mini_mode', { compact, pinned: pin })
      mini = compact
      if (mini) sidebar = false
      pinned = pin
      try { localStorage.setItem('pinned', pin ? 'on' : 'off') } catch { toast.error('Couldn’t remember pin setting.') }
      return true
    } catch { toast.error('Couldn’t change the window. Try again.'); return false }
    finally { changingMode = false }
  }
  function expandAfterSession() {
    // Do not continually retry a failed native resize.
    queueMicrotask(() => { if (mini && (!chatting || verifying)) void setMode(false) })
  }
  $effect(() => {
    if (mini && (!chatting || verifying)) expandAfterSession()
  })

  async function metadata(row: Preview | undefined, marked: boolean, title = row?.customTitle) {
    if (!row) return
    try {
      await history.metadata(row.id, marked, title)
      const changes = { bookmarked: marked, customTitle: title || null }
      if (liveRow?.id === row.id) liveRow = { ...liveRow, ...changes }
      if (archive?.id === row.id) archive = { ...archive, ...changes }
      rows = rows.map(r => r.id === row.id ? { ...r, ...changes } : r)
    } catch { toast.error('Couldn’t update this chat.') }
  }
  function star(row = selected) { void metadata(row, !row?.bookmarked) }
  function rename(row = selected) { renaming = row }

  let unread = $state(false)
  let selection = 0
  let retrying = $state(false)
  let landing = $state(false)
  let landingTimer: number | undefined
  // Long enough for the Start button's success swell and check. Matching keeps running underneath.
  const LANDING_MS = 450
  let rejected = $derived(snapshot.phase === 'rejected')
  let verifying = $derived(chatting && (landing || snapshot.phase === 'verify' || rejected || snapshot.phase === 'starting'))
  let recovery = $derived(rejected || snapshot.delayed)
  let connected = $derived(snapshot.phase === 'live' || snapshot.phase === 'ended')
  let status = $derived(snapshot.phase === 'live' ? 'Stranger connected' : 'Stranger disconnected')
  // How long the current stranger has been connected. Starts once per match
  // (epoch) and holds its final value after they leave.
  let chatSeconds = $state(0)
  let liveEpoch = $derived(snapshot.phase === 'live' ? snapshot.epoch : null)
  let matchedEpoch = -1
  let liveSince = 0
  $effect(() => {
    if (liveEpoch === null) return
    if (liveEpoch !== matchedEpoch) {
      matchedEpoch = liveEpoch
      liveSince = performance.now()
      chatSeconds = 0
    }
    if (hidden || (!sidebar && (archive || showingStats))) return
    const start = liveSince
    const update = () => { chatSeconds = Math.floor((performance.now() - start) / 1000) }
    update()
    const timer = window.setInterval(update, 1000)
    return () => window.clearInterval(timer)
  })
  // The header's centre changes as one piece: the old face fades out while the
  // new one arrives in the same grid cell (see .identity > .face).
  let identityKey = $derived(archive ? 'archive:' + archive.id
    : connected && !verifying ? 'live:' + snapshot.epoch + ':' + (snapshot.country ?? '')
    : chatting && !verifying ? 'app' : 'none')
  const exit = (node: Element) => fade(node, { duration: prefersReducedMotion.current ? 0 : 110 })
  // Header buttons settle in. No exit: two buttons briefly side by side would shift the row.
  function pop(_node: Element) {
    return {
      duration: prefersReducedMotion.current ? 0 : 180,
      css: (t: number) => `opacity: ${t}; transform: scale(${.96 + .04 * t})`,
      easing: (t: number) => 1 - (1 - t) ** 3,
    }
  }
  const time = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' })
  const day = new Intl.DateTimeFormat(undefined, { weekday: 'short' })


  function storageError() {
    if (encrypted !== false) toast.error('History unavailable. Check Keychain access and reopen the app.')
    encrypted = false
  }
  function savePreference(enabled: boolean) {
    try {
      localStorage.setItem('saveHistory', enabled ? 'on' : 'off')
      const before = tracking
      saving = enabled
      if (before !== tracking) activity.baseline(snapshot)
    } catch { toast.error('Couldn’t save the history setting.') }
  }

  function typewriterPreference(enabled: boolean) {
    try {
      localStorage.setItem('typewriter', enabled ? 'on' : 'off')
      typewriter = enabled
    } catch { toast.error('Couldn’t save the typewriter setting.') }
  }

  function notifyPreference(key: 'notifications' | 'notificationPreviews', enabled: boolean) {
    try {
      localStorage.setItem(key, enabled ? 'on' : 'off')
      if (key === 'notifications') {
        notifying = enabled
        if (!enabled) {
          notifier.reset()
          if (desktop) void invoke('clear_alerts').catch(() => {})
        }
      } else previews = enabled
    } catch { toast.error('Couldn’t save the notification setting.') }
  }

  async function checkSite(manual = true) {
    if (!desktop || checking || busy || session) return
    checking = true
    try {
      const candidate = await invoke<string | null>('check_site')
      if (candidate && privacy && !session && !busy) proposal = candidate
      else if (manual && !candidate) toast.info('Website address is up to date.')
    } catch { if (manual) toast.error('Couldn’t verify a permanent website move.') }
    finally { checking = false }
  }

  async function switchSite(approved: string | null) {
    if (!privacy || busy || session) return
    busy = true
    proposal = ''
    try {
      await discardWarm()
      const site = await invoke<Site>('switch_site', { approved })
      report = undefined
      privacy = { ...privacy, site }
      error = ''
      toast.success('Website address updated')
    } catch { toast.error('Couldn’t verify this site. The address is unchanged.') }
    finally { busy = false }
  }

  async function search(query: string) {
    try { return (await history.list(query)).filter(r => !savedOnly || r.bookmarked) }
    catch { storageError(); return [] }
  }
  async function refresh() {
    if (!desktop) return
    try {
      rows = await history.list()
      if (archive && !rows.some(row => row.id === archive?.id)) showCurrent()
    } catch { storageError() }
  }
  // Saved chats are kept until deleted. This only checks the encrypted store opens.
  async function openHistory() {
    try {
      await history.open()
      encrypted = true
      if (sidebar) await refresh()
    } catch { storageError() }
  }

  onMount(() => {
    if (!desktop) return
    const appWindow = getCurrentWindow()
    let revision = 0
    let settled: number | undefined
    async function readFullscreen() {
      const request = ++revision
      try {
        const value = await appWindow.isFullscreen()
        if (request === revision) fullscreen = value
      } catch {
        // Keep the last known inset if the native window is unavailable.
      }
    }
    function resized() {
      // macOS can finish exiting fullscreen after WebKit's last resize.
      if (settled === undefined) void readFullscreen()
      clearTimeout(settled)
      settled = window.setTimeout(() => {
        settled = undefined
        void readFullscreen()
      }, 500)
    }
    void readFullscreen()
    window.addEventListener('resize', resized)
    window.addEventListener('focus', readFullscreen)
    document.addEventListener('fullscreenchange', resized)
    return () => {
      revision++
      clearTimeout(settled)
      window.removeEventListener('resize', resized)
      window.removeEventListener('focus', readFullscreen)
      document.removeEventListener('fullscreenchange', resized)
    }
  })

  onMount(() => {
    if (!desktop) return
    void invoke<Privacy>('privacy_status').then(value => { privacy = value }).catch(() => {
      toast.error('Couldn’t check website privacy settings.')
    })
    void openHistory()
  })

  function choose(next: string) {
    if (code === next) return
    code = next
    try { localStorage.setItem('country', code) }
    catch { toast.error('Couldn’t remember this country for next time.') }
    if (snapshot.phase === 'searching') {
      snapshot = { ...snapshot, skipped: 0, skipEvent: undefined }
      if (tracking) { activity.finish(); activity.observe(snapshot) }
      void session?.act({ kind: 'read' })
    }
    if (snapshot.phase === 'ended' || snapshot.phase === 'live') void session?.act({ kind: 'read' })
    if (snapshot.phase === 'live') toast.info('Next search · ' + countryName(code))
  }

  async function toggle() {
    if (mini && !(await setMode(false))) return
    if (verifying || busy) return
    sidebar = !sidebar
    if (sidebar) void refresh()
  }

  // Sidebar sections: Today, Yesterday, this week's weekdays, then dates.
  const weekday = new Intl.DateTimeFormat(undefined, { weekday: 'long' })
  const dayMonth = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' })
  const fullDay = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
  function sectionOf(at: number, today: Date) {
    const day = new Date(at)
    const days = Math.round((today.getTime() - day.setHours(0, 0, 0, 0)) / 864e5)
    if (days <= 0) return 'Today'
    if (days === 1) return 'Yesterday'
    if (days < 7) return weekday.format(at)
    return day.getFullYear() === today.getFullYear() ? dayMonth.format(at) : fullDay.format(at)
  }
  let sections = $derived.by(() => {
    const groups: { label: string, rows: { row: Preview, index: number }[] }[] = []
    const today = new Date()
    today.setHours(0, 0, 0, 0)
    rows.forEach((row, index) => {
      if (savedOnly && !row.bookmarked) return
      const label = sectionOf(row.at, today)
      if (groups.at(-1)?.label !== label) groups.push({ label, rows: [] })
      groups.at(-1)!.rows.push({ row, index })
    })
    return groups
  })

  const mmss = (seconds: number) => [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .filter((n, i) => i > 0 || n > 0).map(n => String(n).padStart(2, '0')).join(':')
  // The current-chat row says what the header says.
  let currentStatus = $derived(!chatting ? 'Start Chatting'
    : connected ? status + ' · ' + mmss(chatSeconds)
    : snapshot.phase === 'searching' ? (code ? 'Finding someone in ' + countryName(code) : 'Looking for a stranger…')
    : snapshot.phase === 'paused' ? 'Search paused' : 'In progress')

  // A saved chat's header: when it was, how long, how many messages.
  const when = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
  function summary(messages: Snapshot['messages']) {
    const first = messages[0]?.at ?? 0, last = messages.at(-1)?.at ?? first
    const minutes = Math.round((last - first) / 60000)
    const length = minutes < 1 ? '< 1 min' : minutes < 60 ? minutes + ' min' : Math.floor(minutes / 60) + ' h ' + (minutes % 60) + ' min'
    return [when.format(first), length, messages.length + (messages.length === 1 ? ' message' : ' messages')].join(' · ')
  }

  // ↑/↓ move between rows; Delete asks to remove the focused saved chat.
  function listKeys(event: KeyboardEvent) {
    const links = [...(event.currentTarget as HTMLElement).querySelectorAll<HTMLAnchorElement>('a')]
    const at = links.indexOf(document.activeElement as HTMLAnchorElement)
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const next = links[Math.max(0, Math.min(links.length - 1, at + (event.key === 'ArrowDown' ? 1 : -1)))]
      next?.focus()
      next?.scrollIntoView({ block: 'nearest' })
    } else if ((event.key === 'Backspace' || event.key === 'Delete') && links[at]?.dataset.id) {
      event.preventDefault()
      confirmDelete(links[at].dataset.id!)
    }
  }
  // ↓ from an empty search field steps into the list.
  function searchKeys(event: KeyboardEvent) {
    if (event.key !== 'ArrowDown' || !(event.target instanceof HTMLInputElement) || event.target.value) return
    const first = document.querySelector<HTMLAnchorElement>('aside nav a')
    if (!first) return
    event.preventDefault()
    event.stopPropagation()
    first.focus()
  }

  // Right-click a saved chat: the native macOS menu.
  async function rowMenu(event: MouseEvent, row: Preview) {
    if (!desktop) return
    event.preventDefault()
    try {
      const { Menu, PredefinedMenuItem } = await import('@tauri-apps/api/menu')
      const menu = await Menu.new({ items: [
        { id: 'open', text: 'Open', action: () => void select(row) },
        { id: 'bookmark', text: row.bookmarked ? 'Remove Bookmark' : 'Bookmark Chat', action: () => star(row) },
        { id: 'rename', text: 'Rename Chat…', action: () => rename(row) },
        await PredefinedMenuItem.new({ item: 'Separator' }),
        { id: 'delete', text: 'Delete Chat…', action: () => confirmDelete(row.id) },
      ] })
      await menu.popup()
    } catch { toast.error('Couldn’t open the chat menu.') }
  }

  // Opened from the keyboard: put the caret in the search field once it has rendered.
  function focusSearch(tries = 12) {
    const field = document.querySelector<HTMLInputElement>('aside .search input')
    if (field) field.focus({ preventScroll: true })
    else if (tries > 0) requestAnimationFrame(() => focusSearch(tries - 1))
  }

  function showCurrent() {
    showingStats = false
    selection++
    archive = undefined
    unread = false
    if (innerWidth < 840) sidebar = false
  }

  async function select(row: Preview) {
    if (verifying || busy) return
    const request = ++selection
    try {
      const messages = await history.read(row.id)
      if (request !== selection || !messages.length) return
      showingStats = false
      archive = { ...row, messages }
      if (innerWidth < 840) sidebar = false
    } catch { storageError() }
  }

  async function remove(id: string | null, reset = false) {
    try {
      // Deleting the chat being read moves on to the next one (else the current chat).
      const index = rows.findIndex(row => row.id === id)
      const reading = !!id && archive?.id === id
      await history.remove(id)
      if (!id) { savedOnly = false; liveRow = undefined; showCurrent(); if (reset) await resetStats() }
      await refresh()
      if (reading) {
        const next = rows[Math.min(index, rows.length - 1)]
        if (next) await select(next)
        else showCurrent()
      }
      toast.success(id ? 'Chat deleted' : 'History cleared')
    } catch { storageError() }
  }

  function changed(state: Snapshot) {
    if (state.compatibility || state.incident) {
      const prior = report?.source === 'session' ? report.results : {}
      report = { at: Date.now(), source: 'session', incident: state.incident, results: { ...prior, ...state.compatibility } }
    }
    if (state.phase === 'verify' || state.phase === 'rejected' || state.phase === 'starting') {
      sheet = undefined
      sidebar = false
      showCurrent()
    }
    if (!unread && (archive || showingStats)) {
      const last = snapshot.epoch === state.epoch ? snapshot.messages.at(-1)?.id ?? 0 : 0
      for (let i = state.messages.length - 1; i >= 0 && state.messages[i].id > last; i--) {
        if (!state.messages[i].mine) { unread = true; break }
      }
    }
    const previous = history.id
    // A passed check: keep Cloudflare's cookies for the next run (best effort).
    const checking = snapshot.phase === 'starting' || snapshot.phase === 'verify'
    if (desktop && checking && (state.phase === 'searching' || state.phase === 'live')) {
      void invoke('save_clearance').catch(() => {})
    }
    notifier.update(snapshot, state)
    const wasVerifying = verifying && !landing
    if (liveEpoch !== null && state.phase === 'ended') {
      chatSeconds = Math.floor((performance.now() - liveSince) / 1000)
    }
    snapshot = state
    if (state.phase === 'searching' || state.phase === 'live' || state.phase === 'ended') {
      if (state.phase === 'live') { clearTimeout(landingTimer); landing = false }
      else if (wasVerifying && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
        landing = true
        landingTimer = window.setTimeout(() => { landing = false }, LANDING_MS)
      }
    } else {
      clearTimeout(landingTimer)
      landing = false
    }
    if (tracking) activity.observe(state)
    const write = history.record(state, saving && encrypted !== false)
    const id = history.id
    if (liveRow?.id !== id) liveRow = undefined
    else if (liveRow && liveRow.country !== state.country) liveRow = { ...liveRow, country: state.country }
    write?.then(saved => {
      if (saved && id === history.id && !liveRow) {
        liveRow = { id, country: state.country, text: '', at: Date.now() }
      }
    }).catch(storageError)
    if (sidebar && previous && previous !== history.id) void refresh()
  }

  async function clearWebsiteData() {
    if (busy || session || !desktop) return
    busy = true
    try {
      await discardWarm()
      await invoke('clear_website_data')
      if (privacy) privacy = { ...privacy, legacy: false }
      toast.success('Website data cleared')
    } catch {
      toast.error('Couldn’t clear website data. Please try again.')
    } finally { busy = false }
  }

  async function start() {
    if (busy || landing || proposal) return
    if (!session) return connect()
    if (!rejected) return
    await restart()
  }

  function newSession() {
    const active: Session = new Session(state => {
      if (session === active) changed(state)
    }, () => code, () => prefs, () => choices)
    return active
  }

  // Preloading: when the user heads for Start (hover, focus, country picker), the site loads in
  // its hidden view so that Start goes almost straight to the check. Nothing is shown and the
  // site's own Start is not pressed until the user presses ours. An unused preload is closed.
  let warm: Session | undefined
  let warmFailed = false
  let warmTimer: number | undefined
  let warmUntil = 0
  const warmFor = () => (window as { __twoWarmMs?: number }).__twoWarmMs ?? 90000
  // After Stop, the user is likely to come back: keep the reloaded site longer.
  const stoppedWarmFor = () => (window as { __twoStoppedWarmMs?: number }).__twoStoppedWarmMs ?? 300000

  function preload() { warmUp(warmFor()) }

  // Loads the site in its hidden view and keeps it for at least `hold` ms
  // (never shortening a longer hold already running).
  function warmUp(hold: number) {
    if (!desktop || busy || proposal || session || !privacy?.ready) return
    const until = Math.max(warmUntil, performance.now() + hold)
    warmUntil = until
    clearTimeout(warmTimer)
    warmTimer = window.setTimeout(() => void discardWarm(), until - performance.now())
    if (warm) return
    const next = newSession()
    warm = next
    warmFailed = false
    next.load().catch(() => { if (warm === next) warmFailed = true })
  }

  // Hands the preloaded session to Start. A failed one is closed so Start opens a fresh view.
  async function adoptWarm() {
    clearTimeout(warmTimer)
    warmUntil = 0
    const next = warm
    warm = undefined
    if (!next || !warmFailed) return next
    await next.close().catch(() => {})
    return undefined
  }

  async function discardWarm() {
    clearTimeout(warmTimer)
    warmUntil = 0
    const next = warm
    warm = undefined
    await next?.close().catch(() => {})
  }

  async function connect() {
    if (!desktop) {
      error = 'Open the macOS app to start chatting.'
      return
    }
    error = ''
    sidebar = false
    showCurrent()
    snapshot = initial
    activity.finish()
    liveRow = undefined
    history.reset()
    const active = await adoptWarm() ?? newSession()
    if (session || busy) {
      // Something else started or left while a stale preload was closing.
      void active.close().catch(() => {})
      return
    }
    report = undefined
    session = active
    try {
      await active.begin()
    } catch (cause) {
      if (session !== active || busy) return
      await leave()
      if (session) return
      if (cause === 'Privacy unavailable') {
        if (privacy) privacy = { ...privacy, ready: false }
        error = 'Privacy protections unavailable. Reopen the app to retry.'
      } else {
        error = 'Couldn’t load TwoStrangers. Check your connection and try again.'
        if (cause === 'Could not load TwoStrangers' || cause instanceof Error) void checkSite(false)
      }
    }
  }

  async function restart() {
    if (busy || !session) return
    busy = true
    error = ''
    const previous = session
    retrying = rejected
    try {
      if (await previous.recover() !== 'reload') return
      report = undefined
      changed(initial)
      await previous.close()
      session = undefined
    } catch {
      changed({ ...initial, phase: 'error', failure: 'close' })
      return
    } finally {
      retrying = false
      busy = false
    }
    await connect()
  }

  async function openSite() {
    if (busy) return
    busy = true
    try { await invoke('open_site') }
    catch {
      toast.error('Couldn’t open your browser.')
      return
    } finally { busy = false }
    await leave()
  }

  async function leave() {
    if (busy) return
    busy = true
    // Only a stop after the check passed reloads the site; cancelling the check does not.
    const passed = ['searching', 'paused', 'live', 'ended'].includes(snapshot.phase)
    let left = false
    try {
      await session?.close()
      if (report?.incident?.outcome === 'checking') {
        report = { ...report, incident: { ...report.incident, outcome: 'cancelled' } }
      }
      notifier.reset()
      clearTimeout(landingTimer)
      landing = false
      error = ''
      snapshot = initial
      session = undefined
      showCurrent()
      activity.finish()
      liveRow = undefined
      history.reset()
      void refresh()
      left = true
    } catch {
      error = 'Couldn’t close the chat. Try again.'
    } finally {
      busy = false
      // Reload the site straight away, so the next Start goes directly to the check.
      if (left && passed) warmUp(stoppedWarmFor())
    }
  }

  onDestroy(() => {
    void discardWarm()
    clearTimeout(landingTimer)
    activity.finish()
    notifier.reset()
    void session?.close().catch(() => {})
  })
</script>

<svelte:window onkeydown={(event) => {
  if (event.key === 'Escape' && verifying && !document.querySelector('[role=dialog]') && !event.repeat && !event.isComposing && !event.defaultPrevented) {
    event.preventDefault()
    void leave()
  }
  if (event.metaKey && !event.repeat && !document.querySelector('[role=alertdialog], [role=dialog], [data-glass-popup]')) {
    const key = event.key.toLowerCase()
    if (event.shiftKey && key === 'm') { event.preventDefault(); void setMode(!mini); return }
    if (event.shiftKey && key === 's') { event.preventDefault(); void openStats(); return }
    if (key === 'd' && !showingStats) { event.preventDefault(); star(); return }
  }
  if (event.metaKey && !event.shiftKey && event.key.toLowerCase() === 's' && !event.repeat) {
    event.preventDefault()
    if (!document.querySelector('[role=alertdialog], [role=dialog]')) {
      void toggle().then(() => { if (sidebar) focusSearch() })
    }
  }
  // Escape leaves a saved transcript for the current view.
  if (event.key === 'Escape' && (archive || showingStats) && !event.defaultPrevented && !event.repeat && !event.isComposing
    && !document.querySelector('[role=dialog], [role=alertdialog], [data-glass-popup]')) {
    event.preventDefault()
    showCurrent()
  }
}} />

<main class:expanded={sidebar} class:fullscreen class:mini>
  {#if sheet && !verifying}
    <div use:matchPicker={{ sheet, code, choices, counts, live: connected, widened: snapshot.widened,
      available: chatting ? sheet === 'Regions' ? snapshot.rooms : snapshot.interests : undefined,
      save: saveChoices, close: () => { sheet = undefined } }}></div>
  {/if}
  {#if renaming}
    <div use:renameDialog={{ row: renaming, close: () => { renaming = undefined }, save: title => {
      void metadata(renaming, !!renaming?.bookmarked, title)
      renaming = undefined
    } }}></div>
  {/if}
  {#if !mini}
    <div class="toggle" class:unread>
      <div use:toolButton={{ label: sidebar ? 'Hide history' : 'Show history', activate: toggle, disabled: verifying || busy }}></div>
    </div>
  {/if}
  <aside inert={!sidebar} aria-label="Chat history">
    <div class="side-title" data-tauri-drag-region>
      <h2>History</h2>
      {#if sidebar}
        <div use:historyMenu={{ selected: archive?.id ?? null, remove, marked: !!archive?.bookmarked, rename: () => rename(), star: () => star() }}></div>
      {/if}
    </div>
    {#if sidebar}
      <div class="history-tools">
        {#key savedOnly}<div class="search" use:historySearch={{ search, select }} onkeydowncapture={searchKeys}></div>{/key}
        <div use:historyTabs={{ saved: savedOnly, change: value => { savedOnly = value } }}></div>
        <div use:toolButton={{ label: 'Personal statistics', activate: openStats }}></div>
      </div>
      <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
      <nav aria-label="Conversations" onkeydown={listKeys}>
        <a href="#current" class:active={!archive && !showingStats} onclick={event => { event.preventDefault(); showCurrent() }}>
          <strong>{chatting ? connected ? snapshot.country || 'Country unknown' : 'Current chat' : 'New conversation'}</strong>
          {#if unread}<span class="dot" aria-label="Unread messages"></span>{/if}
          <small>{currentStatus}</small>
        </a>
        {#each sections as section (section.label)}
          <h3 class="section" in:fade={{ duration: prefersReducedMotion.current ? 0 : 140 }}>{section.label}</h3>
          {#each section.rows as { row, index } (row.id)}
            <a style:--i={index + 1} data-id={row.id} animate:flip={{ duration: prefersReducedMotion.current ? 0 : 180 }}
              href={'#' + row.id} class:active={row.id === archive?.id}
              onclick={event => { event.preventDefault(); void select(row) }} oncontextmenu={event => void rowMenu(event, row)}>
              <strong>{row.bookmarked ? '★ ' : ''}{row.customTitle || row.country || 'Country unknown'}</strong>
              <time>{section.label === 'Today' ? time.format(row.at) : day.format(row.at)}</time>
              <small>{#if row.mine}<span class="you">{'You: '}</span>{/if}{row.text}</small>
            </a>
          {/each}
        {:else}
          <div class="history-empty">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 9a2 2 0 0 1-2 2H6l-4 4V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2z"/><path d="M18 9h2a2 2 0 0 1 2 2v11l-4-4h-6a2 2 0 0 1-2-2v-1"/></svg>
            {#if savedOnly}
              <strong>No bookmarks yet</strong>
              <span>Star a saved chat or press ⌘D.</span>
            {:else if !saving}
              <strong>History saving is off</strong>
              <span>New chats aren’t kept on this Mac.</span>
              <button onclick={() => savePreference(true)}>Turn on</button>
            {:else}
              <strong>No saved chats yet</strong>
              <span>Your conversations are kept here, encrypted on this Mac.</span>
            {/if}
          </div>
        {/each}
      </nav>
      <p class="retention">
        {#if encrypted && saving}<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>{/if}
        {encrypted === false ? 'History unavailable' : !saving ? 'History saving off' : encrypted ? 'Encrypted on this Mac' + (rows.length ? ' · ' + rows.length + (rows.length === 1 ? ' chat' : ' chats') : '') : 'Checking history…'}
      </p>
    {/if}
  </aside>
  <div class="pane">
    <header data-tauri-drag-region>
      <div class="identity" class:reading={!!archive}>
        {#key identityKey}
          <div class="face" out:exit>
            {#if showingStats}
              <strong>Personal statistics</strong>
            {:else if archive}
              <strong>{archive.customTitle || archive.country || 'Country unknown'}</strong>
              <small><span class="sr-only">Saved chat, read only. </span>{archive.customTitle ? (archive.country || '') + ' · ' : ''}{summary(archive.messages)}</small>
            {:else if connected && !verifying}
              <strong>{snapshot.country || 'Country unknown'}</strong>
              <small role="status"><span use:swapText={{ text: mini ? snapshot.phase === 'live' ? 'Connected' : 'Ended' : status }}></span><span aria-hidden="true">·</span><span use:searchClock={{ seconds: chatSeconds, compact: true }}></span></small>
            {:else if chatting && !verifying}
              <strong>TwoStrangers</strong>
            {/if}
          </div>
        {/key}
      </div>
      {#if mini}
        <div use:compactMenu={{ open: openPicker, history: toggle, stats: openStats, leave, star: () => star(), marked: !!liveRow?.bookmarked, available: !!liveRow }}></div>
        <div use:toolButton={{ label: pinned ? 'Unpin window' : 'Pin window', activate: () => setMode(true,!pinned) }}></div>
        <div use:toolButton={{ label: 'Expand window', activate: () => setMode(false) }}></div>
      {:else}
      {#if !showingStats && selected}
        <div use:toolButton={{ label: selected.bookmarked ? 'Remove bookmark' : 'Bookmark chat', activate: () => star() }}></div>
        {#if archive}<div use:toolButton={{ label: 'Rename chat', activate: () => rename() }}></div>{/if}
      {/if}
      {#if chatting && !verifying && !archive && !showingStats}
        <div use:toolButton={{ label: 'Enter Mini Mode', activate: () => setMode(true) }}></div>
        <div in:pop use:filterButton={{ code, choose, live: snapshot.phase === 'live' }}></div>
      {/if}
      {#if !verifying && !archive && !showingStats}
        <div class="match-tools" use:matchTools={{ open: openPicker, region, count: choices.interests.length }}></div>
      {/if}
      {#if archive || showingStats}
        <div in:pop class:unread use:actionButton={{ label: !chatting ? 'Back' : snapshot.phase === 'searching' ? 'Return to search' : 'Return to live chat', activate: showCurrent }}></div>
      {:else if chatting}
        <div in:pop use:toolButton={{ label: 'Leave and return home', activate: leave, disabled: busy }}></div>
      {:else}
        <div in:pop use:help={{ prefs, configure, report, probing, checkCompatibility, clear: clearWebsiteData, disabled: busy || !desktop, privacy, saving, encrypted,
          savePreference, notifying, previews, notifyPreference, typewriter, typewriterPreference, check: () => checkSite(), checking, proposal, switchSite, cancel: () => { proposal = '' } }}></div>
      {/if}
      {/if}
    </header>

    {#if showingStats}
      <div class="stats-pane" use:statistics={{ rows: totals, reset: resetStats, enabled: tracking, failed: statsFailed }}></div>
    {:else if archive}
      {#key archive.id}
        <section class="archive" aria-label="Saved transcript">
          <Transcript messages={archive.messages} archived />
          {#if chatting && snapshot.phase === 'searching'}
            <div class="search-footer">
              <span>{code ? 'Finding someone in ' + countryName(code) + ' · ' + snapshot.skipped + ' skipped' : 'Looking for a stranger…'}</span>
              <div use:actionButton={{ label: 'Stop search', activate: leave }}></div>
            </div>
          {/if}
        </section>
      {/key}
    {/if}
    <div class="current" hidden={!!archive || showingStats} inert={!!archive || showingStats}>
      {#if !chatting || verifying}
        <section class="welcome" aria-labelledby="name">
          <img class="mark" src={mark} alt="" draggable="false" />
          <h1 id="name">TwoStrangers</h1>
          {#key recovery}
            {#if snapshot.recoveryNotice}
              <p role="status">Checking the website again…</p>
            {:else if recovery}
              <p class="recovery" role="status">
                {#if rejected}
                  {snapshot.repeatedFailure ? 'Try another network or turn off VPN / iCloud Private Relay.' : 'Verification failed.'}
                  {#if snapshot.verification?.code}Error {snapshot.verification.code} · {/if}
                {:else}
                  Taking longer than usual.
                  <button disabled={busy} onclick={restart}>Reload site</button> ·
                {/if}
                <button disabled={busy} onclick={openSite} title="Starts a separate session">Open in browser</button>
              </p>
            {:else}
              <p>Anonymous text chat, one person at a time.</p>
            {/if}
          {/key}
          <div class="start" use:startButton={{
            code, choose, start, intent: preload, disabled: busy, failed: rejected || !!error,
            state: landing ? 'success' : retrying || (verifying && !rejected) ? 'pending' : 'idle'
          }}></div>
        </section>
      {:else if session}
        <Chat {snapshot} interestCount={choices.interests.length} {code} {choose} visible={!archive && !showingStats} {hidden} {mini} stay={session.stay} act={session.act} retry={restart} {leave} {typewriter} />
      {/if}
    </div>
    {#if error}<p class="error" role="alert">{error}</p>{/if}
  </div>
</main>
<div use:notifications={{}}></div>
