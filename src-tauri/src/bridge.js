// This runs only in the isolated site view. The service still owns verification,
// matching and delivery. Do not read credentials or expose a native API here.
(() => {
  if (window !== top || location.origin !== 'https://twostrangers.social') return

  // Resolve from the public host DOM only. The native probe uses this same
  // resolver without the mask, observer, action dispatcher or chat state.
  const excluded = 'nav, aside, footer, [role=navigation], [role=banner], [data-ad], .promo, .advertisement, .messages, #messages, [role=log], [data-messages]'
  const unavailable = el => !el || el.matches(':disabled,[disabled],[aria-disabled=true],[readonly],[aria-readonly=true]')
  const active = el => {
    if (!el || el.closest('[hidden],[inert],[aria-hidden=true]')) return false
    // The launcher masks the website with visibility:hidden. Ignore that
    // mask, but respect display:none on the element and its ancestors.
    for (let n = el; n; n = n.parentElement) {
      if (n.style?.visibility === 'hidden') return false
      if (getComputedStyle(n).display === 'none' && !n.matches('[data-two-mirror],[data-two-duplicate]')) return false
    }
    return true
  }
  const label = el => (el.getAttribute('aria-label') || el.getAttribute('title') ||
    el.getAttribute('placeholder') || (el.matches('input') ? '' : el.textContent) || '').trim().replace(/\s+/g, ' ')
  const previous = new Map()
  const working = method => ['known','label','structure','previous'].includes(method)
  function resolveSite() {
    const status = {}
    const all = (selector, root = document) => [...root.querySelectorAll(selector)].filter(active)
    // Never resolve a tie by document order. A previously validated node
    // can recover a passive region, never an unlabeled action button.
    function pick(key, nodes, known, byName, structure, passive = false) {
      const options = []
      for (const node of nodes) {
        const method = node.matches(known) ? 'known' : byName?.(node) ? 'label'
          : structure?.(node) ? 'structure' : passive && previous.get(key) === node ? 'previous' : null
        if (method) options.push({ node, method })
      }
      if (options.length !== 1) {
        status[key] = options.length ? 'ambiguous' : 'unavailable'
        return null
      }
      const { node, method } = options[0]
      status[key] = method
      if (passive) previous.set(key, node)
      return node
    }
    const controls = all('button,a[href],[role=button],input[type=submit]').filter(n => !n.closest(excluded))
    const start = pick('start', controls.filter(n => !n.matches('a') ||
      (n.origin === location.origin && /^\/(chat|start)\/?$/.test(n.pathname))),
      '#startBtn,[data-action=start-chat]', n => /^(start chatting|start chat|chat now|find a stranger)$/i.test(label(n)),
      n => n.matches('a[href="/chat"]') && !!n.closest('main,#view-landing,.landing'))
    const verify = pick('verification', all('.verify-slot,#verifySlot,[data-verification],[aria-label],[id*="verif" i],section')
      .filter(n => !n.closest(excluded) && !n.matches('button,input,iframe')),
      '.verify-slot,#verifySlot,[data-verification]',
      n => /^((human|security) )?verification$/i.test(n.getAttribute('aria-label') ?? ''),
      n => n.matches('section,[id*="verification" i]') &&
        !!n.querySelector(':scope > :is(.verify-widget,#verifyWidget,[data-verification-widget])'))
    const crash = all('.crash,#crash,[role=alert]').find(n => !n.closest(excluded) && !verify?.contains(n) &&
      (n.matches('.crash,#crash') || /application error|unexpected error|something went wrong/i.test(n.textContent)))
    const messages = pick('messages', all('.messages,#messages,[role=log],[data-messages],[aria-label],[aria-live],main > div')
      .filter(n => !n.closest('aside,nav,footer,[data-ad]') && !verify?.contains(n)),
      '.messages,#messages', n => /^(chat messages|messages|conversation|chat history)$/i.test(n.getAttribute('aria-label') ?? ''),
      n => n.matches('[role=log],[data-messages]') || !!n.querySelector(':scope > :is(.msg--them,.msg--me,[data-sender],[data-direction])'), true)
    const outside = n => !n.closest(excluded) && !messages?.contains(n) && !verify?.contains(n)
    const fields = all('textarea,input:not([type]),input[type=text],[contenteditable=true],[contenteditable=plaintext-only]').filter(outside)
    const input = pick('input', fields, '.composer__input,#messageInput',
      n => /\b(message|reply|say something|type here)\b/i.test(label(n)),
      n => !!n.closest('.composer,#composer,[data-composer]') || !!messages && !!n.closest('form') &&
        controls.some(b => b.closest('form') === n.closest('form') && /^send( message)?$/i.test(label(b))))
    const scope = 'form,.composer,#composer,[data-composer],[role=form]'
    const forms = all(scope).filter(outside)
    const form = input?.closest(scope) || forms.find(n => n === previous.get('form'))
    if (input && form) previous.set('form', form)
    const buttons = controls.filter(n => outside(n) && !n.matches('a') && (!form || form.contains(n)))
    const send = pick('send', buttons, '.composer__send,#sendBtn,[data-action=send]',
      n => !!form && /^send( message)?$/i.test(label(n)),
      n => !!form && n.matches('[type=submit]') && !label(n) && !!messages && !!input)
    const next = pick('next', buttons, '.btn-next,#actionBtn,[data-action=skip],[data-action=next]',
      n => !!form && /^(skip|next|confirm skip)( stranger| chat)?\??(\s*\(esc\))?$/i.test(label(n)))
    const banners = all('.peer,#peerBanner,[data-country],[data-country-code],[role=status],[aria-label],.country').filter(outside)
    // The first match can arrive while verification still owns a compact
    // viewport. Only relax display:none for the site's responsive bar.
    for (const el of document.querySelectorAll('#view-chat .bar > #peerBanner')) {
      if (!banners.includes(el) && outside(el) && active(el.closest('#view-chat')) &&
          !el.closest('[hidden],[inert],[aria-hidden=true]') && getComputedStyle(el.parentElement).display === 'none' &&
          getComputedStyle(el).display !== 'none') banners.push(el)
    }
    const peer = pick('country', banners,
      '.peer,#peerBanner', n => /^(stranger country|country|connected to a stranger in)\b/i.test(n.getAttribute('aria-label') || n.textContent.trim()),
      n => n.matches('[data-country],[data-country-code],.country'), true)
    const typing = pick('typing', all('.typing,#typing,[role=status],[data-typing]').filter(outside),
      '.typing,#typing', n => /\btyping\b/i.test(label(n)), n => n.hasAttribute('data-typing'), true)
    const hint = all('.hint__text,#hintText,[role=status],[role=alert]').find(n => outside(n) &&
      (n.matches('.hint__text,#hintText') || /reconnecting|lost|capacity|server (?:is )?(?:currently )?full|looking for|disconnected/i.test(n.textContent)))
    const retry = pick('retry', controls.filter(outside), '.hint__btn,#hintBtn',
      n => !!hint && hint.parentElement?.contains(n) && /^(reconnect|try again|retry)$/i.test(label(n)))
    const end = messages && all('.msg--end,[data-event=ended],[role=status]', messages)
      .find(n => n.matches('.msg--end,[data-event=ended]') || /^(stranger left|chat ended)/i.test(n.textContent.trim()))
    const error = verify && all('.verify-error,#verifyError,[role=alert]', verify)[0]
    const progress = verify && all('.verify-status,#verifyStatus,[role=status]', verify)[0]
    const verifyRetry = verify && pick('retry', controls.filter(n => verify.contains(n)),
      '.verify-retry,#verifyRetry', n => /^(retry|try again)$/i.test(label(n)))
    const confirming = !!next && (next.matches('.btn-next--confirm,[data-confirming=true]') || /^(skip\?|confirm skip)/i.test(label(next)))
    const guarded = next?.matches('.btn-next--guard:not(.btn-next--stop)')
    if (next && !guarded && unavailable(next) && (end || !unavailable(input))) status.next = 'unavailable'
    if (send && (send === next || /^(skip|next|delete|cancel)\b/i.test(label(send)))) status.send = 'ambiguous'
    if (next && (next === send || /^(send|delete|cancel)\b/i.test(label(next)))) status.next = 'ambiguous'
    return { status, start, verify, crash, messages, input, send, next, peer, typing, hint, retry, end,
      error, progress, verifyRetry, confirming, guarded }
  }

  window.__twoInspect = () => {
    if (document.readyState === 'loading') return null
    const { status, start, verify, messages, crash } = resolveSite()
    return { start: crash || (start && unavailable(start)) ? 'unavailable' : status.start,
      ready: !crash && (!!start || !!verify || !!messages), branded: /twostrangers/i.test(document.title) }
  }
  if (typeof twoProbeOnly !== 'undefined' && twoProbeOnly) return

  // The site's chime fires before filtering. Only the launcher knows which
  // matches are accepted, so let it own the connection sound.
  try { localStorage.setItem('ts.sound', '0') } catch { /* Storage may be disabled. */ }

  // The site reads these IDs at Start. After that, let its own sheets
  // schedule room changes at a chat boundary and rejoin only when waiting.
  const rooms = 'glb nam lat eur mna afr sas eas sea'.split(' ')
  const interests = 'pop hiphop rock electronic anime movies kdrama gaming football basketball fitness cricket books tech ideas languages travel food pets fashion art photo writing musicmaking'.split(' ')
  function validPrefs(p) {
    return rooms.includes(p?.r) && Array.isArray(p.i) && p.i.length <= 5 &&
      p.i.every(id => interests.includes(id)) && new Set(p.i).size === p.i.length
  }
  function sitePrefs() {
    try {
      const p = JSON.parse(localStorage.getItem('ts.prefs'))
      if (validPrefs(p)) return p
    } catch { /* The site can still start without storage. */ }
    return { r: 'glb', i: [] }
  }
  function preferenceButton(selector) {
    const buttons = [...document.querySelectorAll('.prefs-bar button' + selector)]
      .filter(el => active(el) && !unavailable(el) && !el.closest(excluded))
    return buttons.length === 1 ? buttons[0] : null
  }
  function withSheet(selector, use) {
    if (document.querySelector('.prefs-sheet')) return false
    if (resuming) return false
    const button = preferenceButton(selector)
    if (!button) return false
    button.click()
    const sheet = document.querySelector('.prefs-sheet')
    if (!sheet) return false
    try { return use(sheet) }
    finally { if (sheet.isConnected) sheet.querySelector('.sheet__close')?.click() }
  }
  function roomOptions(sheet) {
    const rows = [...sheet.querySelectorAll('button.prefs-room[aria-pressed]')]
    return rows.length === rooms.length && rows.filter(el => el.ariaPressed === 'true').length === 1 ? rows : []
  }
  function roomCounts() {
    return withSheet('.prefs-chip', sheet => roomOptions(sheet).map(row =>
      row.querySelector('.prefs-room__count')?.textContent.trim().slice(0, 80) || '')) || []
  }
  const samePicks = (a, b) => a.length === b.length && a.every(id => b.includes(id))
  function applyPrefs(p) {
    if (!validPrefs(p) || resuming) return false
    const current = sitePrefs()
    if (!samePicks(current.i, p.i)) {
      withSheet('.prefs-int-btn', sheet => {
        const chips = [...sheet.querySelectorAll('button.prefs-int[aria-pressed]')]
        const done = sheet.querySelector('button.prefs-done')
        if (chips.length !== interests.length || unavailable(done)) return
        // Deselect first, including at the five-interest limit.
        for (const select of [false, true]) chips.forEach((chip, i) => {
          if (p.i.includes(interests[i]) === select && (chip.ariaPressed === 'true') !== select && !unavailable(chip)) chip.click()
        })
        done.click()
      })
    }
    if (current.r !== p.r) withSheet('.prefs-chip', sheet => {
      const rows = roomOptions(sheet)
      const button = rows[rooms.indexOf(p.r)]
      if (!unavailable(button) && rows[rooms.indexOf(current.r)].ariaPressed === 'true') button.click()
    })
    const after = sitePrefs()
    return after.r === p.r && samePicks(after.i, p.i)
  }

  // Resolve only inside a country banner. Do not interpret chat text as a flag.
  let regions
  function countryOf(peer) {
    if (!peer) return null
    const line = peer.querySelector('.peer__line')
    const text = (line ?? peer).textContent.trim()
    const match = text.match(/(?:\p{Regional_Indicator}{2}|🏳️?)\s+[^!]{1,96}/u)
    if (!line && match) return match[0].trim()
    const value = (peer.dataset.countryCode || peer.dataset.country || text || peer.getAttribute('aria-label') || '')
      .replace(/^(?:connected to a stranger in|stranger country|country)[: ]*/i, '').split('!')[0].trim()
    if (!regions) {
      regions = new Map()
      const names = new Intl.DisplayNames('en', { type: 'region' })
      for (const code of 'AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS XK YE YT ZA ZM ZW'.split(' ')) {
        const name = names.of(code)
        const display = Array.from(code, c => String.fromCodePoint(c.charCodeAt(0) + 127397)).join('') + ' ' + name
        for (const key of [name.toLowerCase(), code.toLowerCase(), display.split(' ')[0]]) regions.set(key, display)
      }
    }
    if (line) {
      const flags = line.querySelectorAll('.peer__flag')
      if (flags.length) return flags.length === 1 ? regions.get(flags[0].textContent.trim()) || null : null
      const icons = text.match(/\p{Regional_Indicator}{2}/gu)
      if (icons) return icons.length === 1 ? regions.get(icons[0]) || null : null
    }
    return regions.get(value.toLowerCase()) || null
  }

  let ready = false
  let dirty = true
  let starting = false
  let transcript = []
  let pendingStart = false
  let country = null
  let counter = 0
  let epoch = 0
  let activeInput = null
  let resuming = false

  // The site clears its banner when the peer leaves. Capture the flag and
  // country on DOM updates, even for matches shorter than one polling interval.
  let activeLog = null
  let lastStatus = {}
  let lastScan = 0
  let guardUntil = 0
  const unavailableSince = new Map()
  function trackCountry(view, records = []) {
    if (!view.guarded) guardUntil = 0
    else if (!guardUntil) {
      const ms = parseFloat(view.next.style.getPropertyValue('--guard-ms'))
      guardUntil = performance.now() + (ms > 0 && ms <= 60000 ? ms : 1500)
    }
    const { peer, messages, input: composer, hint, retry, end, verify, crash } = view
    if (verify && !verify.hasAttribute('data-two-panel')) verify.setAttribute('data-two-panel', '')
    if (view.verifyRetry && !view.verifyRetry.hasAttribute('data-two-mirror')) view.verifyRetry.setAttribute('data-two-mirror', '')
    if (activeInput && composer === activeInput && unavailable(composer) &&
        (hint?.closest('.hint--busy') || /^Reconnecting/i.test(hint?.textContent ?? '')) && !retry && !end && !verify && !crash) {
      resuming = true
      return
    }
    const reenabled = composer && records.some(r => r.target === composer &&
      r.attributeName === 'disabled' && r.oldValue !== null)
    // A disabled input alone can be a transient layout change. A rapid
    // rematch on the same form also hides and restores the peer banner.
    const peerReturned = !peer || records.some(r => r.target === peer &&
      r.attributeName === 'hidden' && r.oldValue !== null)
    // A peer banner and transcript can still identify a readable chat
    // even if the composer wasn't present when the partner connected.
    const live = (!unavailable(composer) || !!peer) && !end && !retry && !verify && !crash && messages
    const sameLog = messages && messages === activeLog
    if (live && (!activeLog || (activeInput !== composer && !sameLog) || (!resuming && reenabled && peerReturned))) {
      epoch++
      transcript = []
      appliedRows = undefined
      country = null
    }
    resuming = false
    if (live) {
      activeInput = composer
      activeLog = messages
      country = countryOf(peer)
    } else if (end || retry || verify || crash || (composer && unavailable(composer) && !peer && messages)) {
      activeInput = activeLog = null
      if (!end) country = null
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    ready = true
    const mask = document.createElement('style')
    mask.textContent = `
      /* Transparent so the launcher's liquid glass window shows through. */
      html, body, body :has([data-two-panel]) { background: transparent !important; }
      html, body { overflow: hidden !important; }
      body :not(:has([data-two-panel])):not([data-two-panel]):not([data-two-panel] *) {
        visibility: hidden !important;
      }
      body [data-two-panel]:not([hidden]) {
        position: fixed !important; inset: 0 !important; margin: 0 !important;
        display: flex !important; flex-direction: column; align-items: center;
        justify-content: flex-start !important; overflow: auto; box-sizing: border-box;
        padding: 12px; color: white; background: transparent !important;
        text-align: center;
      }
      /* The launcher mirrors the host retry action. Leave the actual
         widget and all its interactive controls untouched. */
      body [data-two-panel] > .verify-status[data-two-duplicate],
      body [data-two-panel] [data-two-mirror] { display: none !important; }
      body [data-two-panel] > .verify-widget { flex: none; }
      body [data-two-panel] p { color: #dedfe8 !important; }
    `
    document.head.append(mask)
    trackCountry(resolveSite())
    new MutationObserver(records => {
      trackCountry(resolveSite(), records)
      dirty = true
    }).observe(document.body, {
      childList: true, subtree: true, characterData: true, attributes: true,
      attributeOldValue: true, attributeFilter: ['class', 'disabled', 'hidden', 'id', 'aria-label', 'aria-hidden',
        'aria-disabled', 'role', 'inert', 'style', 'placeholder', 'data-typing', 'data-country',
        'data-country-code', 'data-confirming', 'data-direction', 'data-sender', 'data-author', 'data-event',
        'data-ad', 'readonly', 'aria-readonly', 'contenteditable', 'data-action', 'data-messages']
    })
  }, { once: true })

  const atCapacity = view => /\b(?:server (?:is )?(?:currently )?full|capacity)\b/i.test(view.hint?.textContent ?? '')

  function canRetryCapacity(view) {
    return atCapacity(view) && !view.verify && !view.crash && view.status.verification !== 'ambiguous' &&
      !unavailable(view.retry) && unavailable(view.input) && !view.peer && !view.end
  }

  // Only accept the number from the site's own header, including its
  // optional lower-bound marker. A compact viewport can hide the whole bar.
  function onlineCount() {
    const nodes = document.querySelectorAll('#view-chat .topbar #onlineCount .online__n')
    if (nodes.length !== 1 || nodes[0].closest('[hidden],[inert],[aria-hidden=true]')) return
    const value = nodes[0].textContent.trim()
    if (!/^(?:\d{1,9}|\d{1,3}([,.\u00a0\u202f ])\d{3}(?:\1\d{3})?)\+?$/.test(value)) return
    return { count: Number(value.replace(/\D/g, '')), plus: value.endsWith('+') }
  }

  // Keep validation local to this log. A typing or counter update does not
  // change message bodies. takeRecords also catches synchronous input handlers
  // that modify rows before the observer callback can run.
  let observedLog, validated, lastLog, lastPhase
  const logObserver = new MutationObserver(() => { validated = undefined })
  function inspectRows(container) {
    if (observedLog !== container) {
      logObserver.disconnect()
      observedLog = container
      validated = undefined
      logObserver.observe(container, { subtree: true, childList: true, attributes: true, characterData: true })
    }
    if (logObserver.takeRecords().length) validated = undefined
    if (validated) return validated

    // The site wraps its X and Discord links in .end-links after a
    // disconnect. Neither the wrapper nor its children are chat messages.
    const nonChat = '.msg--sys,.msg--card,.msg--end,.end-links,.end-discord,[data-event=ended],[hidden],[aria-hidden=true],[data-ad],.promo'
    const rows = []
    const recognized = new Set()
    let adapted = false
    for (const node of container.querySelectorAll('.msg--me,.msg--them,[data-sender],[data-direction],[data-author],.outgoing,.incoming')) {
      if (node.closest(nonChat)) continue
      const mine = node.matches('.msg--me,.outgoing,[data-sender=me],[data-sender=self],[data-direction=outgoing],[data-author=you]')
      const incoming = node.matches('.msg--them,.incoming,[data-sender=them],[data-sender=stranger],[data-direction=incoming],[data-author=stranger]')
      if (mine === incoming) return null
      let wrapper = node
      while (wrapper.parentElement !== container) wrapper = wrapper.parentElement
      recognized.add(wrapper)
      adapted ||= !node.matches('.msg--me,.msg--them')
      rows.push({ mine, text: node.textContent })
    }
    for (const child of container.children) {
      if (!recognized.has(child) && !child.matches(nonChat + ',[role=status]') && child.textContent.trim()) return null
    }
    return validated = { rows, adapted }
  }

  let appliedRows
  function readable(view) {
    return view.messages && view.messages === lastLog && working(lastStatus.messages) &&
      !(lastPhase === 'ended' && !unavailable(view.input)) &&
      !view.retry && !view.verify && !view.crash && !resuming && view.status.verification !== 'ambiguous' &&
      (lastPhase === 'live' || lastPhase === 'ended') && !(lastPhase === 'live' && view.end) &&
      !!inspectRows(view.messages)
  }

  function snapshot(force, view) {
    const { input, next, messages: container, error, progress: label, retry, end, hint, typing, status: methods } = view
    const compatibility = lastStatus.start ? { start: lastStatus.start } : {}
    function note(key, method = methods[key]) {
      if (method === 'unavailable') {
        if (!unavailableSince.has(key)) unavailableSince.set(key, performance.now())
        if (performance.now() - unavailableSince.get(key) < 3000) method = 'recovering'
      } else unavailableSince.delete(key)
      compatibility[key] = method
    }
    if (view.crash) return { phase: 'error', compatibility: { layout: 'unavailable' } }
    if (pendingStart || starting) return { phase: 'starting', compatibility: lastStatus }
    if (methods.verification === 'ambiguous') return { phase: 'error', compatibility: { verification: 'ambiguous' } }
    if (view.verify) {
      note('verification')
      if (error && (view.verifyRetry || methods.retry === 'ambiguous')) note('retry')
      // Only read public status elements on the host page. Never inspect
      // the challenge frame, response fields, network data or storage.
      const status = label?.textContent ?? ''
      // Suppress only the host's duplicate progress label, never instructions.
      if (label) label.toggleAttribute('data-two-duplicate', /^verifying[.…]*$/i.test(status.trim()))
      const code = error?.textContent.match(/\b(?:error|code)\s*[:#-]?\s*(\d{6})\b/i)?.[1]
      const stage = error ? 'rejected' : /verifying/i.test(status) ? 'validating'
        : view.verify.querySelector('iframe') ? 'challenge' : 'loading'
      return {
        phase: error ? 'rejected' : 'verify', compatibility,
        verification: { stage, code: code ? Number(code) : null,
          retryable: !!error && !unavailable(view.verifyRetry) },
      }
    }
    const wait = hint?.textContent.trim()
    if (!retry && !end && unavailable(input) && !view.peer &&
        /reconnecting|skipping too fast|very busy|trying again in|finding someone in \d+\s*s/i.test(wait || '')) {
      return { phase: 'searching', serverWait: wait.slice(0, 160), compatibility }
    }
    const busy = atCapacity(view)
    if (retry || busy || hint && /connection lost|disconnected/i.test(hint.textContent)) {
      note('retry', busy && retry && !canRetryCapacity(view) ? 'unavailable' : methods.retry)
      return { phase: busy ? 'busy' : 'lost', compatibility }
    }
    if (!container || (!input && activeLog !== container && !end)) {
      note('layout', 'unavailable')
      if (!epoch && !container && !input) note('start', lastStatus.start || methods.start)
      if (!container) note('messages')
      if (!input) note('input')
      return { phase: 'error', compatibility }
    }
    note('layout', 'known')
    if (typing || methods.typing === 'ambiguous') note('typing')
    const phase = end ? 'ended' : !unavailable(input) || activeLog === container ? 'live'
      : !unavailable(next) && /^next/i.test(next.textContent.trim()) ? 'ended' : 'searching'
    for (const key of ['input','send','next']) {
      const disabled = phase === 'live' && view[key] && unavailable(view[key]) && !(key === 'next' && view.guarded)
      note(key, disabled && methods[key] !== 'ambiguous' ? 'unavailable' : methods[key])
    }
    if (phase === 'live') {
      note('country', methods.country === 'ambiguous' ? 'ambiguous' :
        !/^\p{Regional_Indicator}{2}/u.test(country || '') ? 'unavailable' : methods.country)
    }
    let messages = []
    let append = false
    if (phase === 'live' || phase === 'ended') {
      const checked = inspectRows(container)
      if (!checked) {
        note('messages', 'unavailable')
        return { phase, epoch, country, compatibility, messages: transcript, limit: input?.maxLength > 0 ? input.maxLength : 1000 }
      }
      note('messages', checked.adapted ? 'structure' : methods.messages)
      // Preserve IDs across site rebuilds and repeated greetings, but never
      // reuse an ID across matches. Forced recovery always returns full rows.
      const previousLength = transcript.length
      let common = previousLength
      if (appliedRows !== checked) {
        const rows = checked.rows
        common = 0
        while (common < rows.length && common < transcript.length &&
          transcript[common].mine === rows[common].mine && transcript[common].text === rows[common].text) common++
        if (common !== transcript.length || common !== rows.length) {
          messages = transcript.slice(0, common)
          for (let i = common; i < rows.length; i++) messages.push({ id: ++counter, at: Date.now(), ...rows[i] })
          transcript = messages
        }
        appliedRows = checked
      }
      append = !force && common > 0 && common === previousLength
      messages = append ? (common === transcript.length ? [] : transcript.slice(common)) : transcript
    } else {
      note('messages')
      if (transcript.length) transcript = []
      appliedRows = undefined
    }
    return {
      phase, epoch, messages, append, country,
      rooms: !!preferenceButton('.prefs-chip'),
      interests: !!preferenceButton('.prefs-int-btn'),
      interestNotice: phase === 'live' ? container.querySelector(':scope > .msg--card.prefs-card')?.textContent.trim().slice(0, 300) : undefined,
      // Only the site can unlock Skip, even if our estimate reaches zero.
      guardMs: view.guarded ? Math.max(1, Math.ceil(guardUntil - performance.now())) : 0,
      compatibility,
      typing: !!typing && (typing.classList.contains('is-on') || typing.dataset.typing === 'true' ||
        typing.matches('[role=status]') && /typing/i.test(typing.textContent)),
      confirming: view.confirming,
      limit: input?.maxLength > 0 ? input.maxLength : 1000,
    }
  }

  // WKWebView.show() returns before WebKit changes document.visibilityState.
  // Wait for a foreground frame before the site mounts its verification UI.
  function whenVisible(button, capacityOnly = false) {
    if (!button || pendingStart) return false
    pendingStart = true
    const schedule = () => {
      if (document.hidden) {
        document.addEventListener('visibilitychange', schedule, { once: true })
        return
      }
      requestAnimationFrame(() => {
        if (document.hidden) return schedule()
        pendingStart = false
        dirty = true
        const view = resolveSite()
        if (button === view.retry && !unavailable(button) && (!capacityOnly || canRetryCapacity(view))) button.click()
      })
    }
    schedule()
    return true
  }

  // Start is armed once. Hydration, button replacement and foreground
  // visibility can arrive in any order. Never click an already active page.
  let armed = false
  function armStart() {
    if (armed) return false
    armed = starting = true
    const deadline = performance.now() + 10000
    const check = () => {
      // Wait for the site's deferred script to register the Start handler.
      if (!ready && performance.now() < deadline) return requestAnimationFrame(check)
      const view = resolveSite()
      const active = view.verify || view.crash || view.messages || view.status.verification === 'ambiguous'
      if (!active) lastStatus = { start: unavailable(view.start) && view.start ? 'unavailable' : view.status.start }
      if (active || performance.now() >= deadline) {
        starting = false
        dirty = true
        return
      }
      const start = view.start
      if (!unavailable(start) && !document.hidden) {
        start.click()
        // Wait for the next view to mount, without dispatching Start again.
        return waitForView()
      }
      requestAnimationFrame(check)
    }
    const waitForView = () => {
      const view = resolveSite()
      if (view.verify || view.crash || view.messages || performance.now() >= deadline) {
        starting = false
        dirty = true
      } else requestAnimationFrame(waitForView)
    }
    requestAnimationFrame(check)
    return true
  }

  function dispatch({ kind, text, confirm, match, target, ended, prefs, unknown }) {
    if (match !== undefined && match !== epoch) return false
    const view = resolveSite()
    const { input, send, next, status } = view
    if (['send', 'auto', 'next'].includes(kind) && !readable(view)) return false
    switch (kind) {
      case 'start':
        if (validPrefs(prefs)) {
          try { localStorage.setItem('ts.prefs', JSON.stringify(prefs)) } catch { /* optional */ }
        }
        return armStart()
      case 'preferences':
        return !view.verify && !view.crash && !view.retry && applyPrefs(prefs)
      case 'send': {
        if (lastPhase !== 'live' || !working(status.input) || !working(status.send) || unavailable(input) || unavailable(send) ||
            input !== activeInput || !text.trim() || (input.maxLength > 0 && text.length > input.maxLength)) return false
        if (input.isContentEditable) input.textContent = text
        else input.value = text
        input.dispatchEvent(new Event('input', { bubbles: true }))
        const check = resolveSite()
        if (match !== epoch || check.input !== input || check.send !== send || unavailable(input) || unavailable(send) ||
            !working(check.status.send) || !working(check.status.input) || check.end || !readable(check) || (input.isContentEditable ? input.textContent : input.value) !== text) return false
        send.click()
        return true
      }
      case 'auto':
        // Recheck the actual page at click time, including the second click.
        if ((lastPhase === 'ended') !== ended || !input || unavailable(input) !== ended || !working(status.next) ||
            (!ended && (!working(lastStatus.country) || !country || country !== countryOf(view.peer) || country.startsWith(target)))) return false
        // fall through
      case 'next': {
        if (!working(status.next) || unavailable(next) || confirm !== view.confirming) return false
        if (view.guarded || next.matches('.btn-next--stop') || /^stop\b/i.test(label(next))) return false
        if (unknown && (unavailable(input) || view.end || /^\p{Regional_Indicator}{2}/u.test(countryOf(view.peer) || ''))) return false
        next.click()
        return true
      }
      case 'retryVerification': {
        if (document.hidden || pendingStart || !view.error || unavailable(view.verifyRetry)) return false
        view.verifyRetry.click()
        return true
      }
      case 'retryCapacity':
        return canRetryCapacity(view) && whenVisible(view.retry, true)
      case 'retry':
        country = null
        return !unavailable(view.retry) && whenVisible(view.retry)
    }
    return false
  }

  // Actions return immediately. Read only after the site's reactive updates
  // have flushed. An unchanged poll never serializes the conversation again.
  let lastMetadata, lastTranscript
  window.__twoChat = action => {
    if (action.kind === 'rooms') return { counts: roomCounts() }
    if (action.kind !== 'read') {
      dirty = true
      return { accepted: dispatch(action) }
    }
    // Keep the current conversation mounted during a site-managed reconnect.
    // A lost reply may have consumed the last change. Recovery needs a
    // complete snapshot even if nothing has mutated since the failed read.
    const now = performance.now()
    if (!dirty && !guardUntil && !action.force && now - lastScan < 900) return resuming ? { resuming: true } : {}
    lastScan = now
    const view = resolveSite()
    if (!dirty) trackCountry(view)
    dirty = false
    if (resuming) return { resuming: true }
    const state = snapshot(action.force, view)
    if (observedLog && (view.messages !== observedLog || state.phase === 'searching')) {
      logObserver.disconnect()
      observedLog = validated = appliedRows = undefined
    }
    lastLog = view.messages
    lastPhase = state.phase
    if (['live', 'ended', 'searching'].includes(state.phase)) state.online = onlineCount()
    lastStatus = state.compatibility
    // The heartbeat must still detect CSS-only changes. Avoid republishing
    // identical snapshots, without serializing the transcript to compare it.
    const { messages, append, ...metadata } = state
    const key = JSON.stringify({ epoch, ...metadata })
    const same = lastMetadata === key && lastTranscript === transcript
    lastMetadata = key
    lastTranscript = transcript
    if (same && !action.force && state.phase !== 'error') return {}
    return { state: { epoch, messages: [], typing: false, confirming: false, limit: 1000, ...state } }
  }
})()
