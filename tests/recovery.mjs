// Exercise the real ordered Session queue with deterministic WebView replies.
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
  headless: true,
})
try {
  const page = await browser.newPage()
  await page.goto('http://localhost:1420/tests/service.html')
  const results = await page.evaluate(async () => {
    const { Session, initial } = await import('/src/session.ts')
    const { diagnostics, summary } = await import('/src/compatibility.ts')
    const live = { ...initial, phase: 'live', epoch: 1, compatibility: { layout: 'known', messages: 'known' },
      messages: [{ id: 1, mine: false, text: 'private message', at: 100 }] }
    const gap = { state: { ...initial, phase: 'error', compatibility: { layout: 'recovering', messages: 'recovering' } } }
    const actions = []
    let current
    const replies = [{ state: live }]
    window.__TAURI_INTERNALS__ = { invoke: async (name, { action } = {}) => {
      if (name === 'prepare_chat') return 1
      if (name !== 'chat_action') return
      actions.push(action)
      const reply = replies.shift()
      if (typeof reply === 'string') throw reply
      return reply
    } }
    const session = new Session(s => { current = s }, () => '', () => ({}), () => ({mode:'auto', interests:[]}))
    await session.load()
    const read = () => session.act({ kind: 'read' })
    await read()
    replies.push(gap, { state: live })
    await Promise.all([read(), session.act({ kind: 'send', text: 'private draft' }), session.act({ kind: 'next', confirm: false })])
    const recovered = current.incident
    replies.push(gap, { resuming: true })
    await read()
    const paused = current.recovering && current.phase === 'live' && current.messages.length === 1
    await session.act({ kind: 'next', confirm: false })
    replies.push({ state: live })
    await read()
    const resumed = current.incident
    replies.push('No response', { state: live })
    await read()
    const report = { at: 0, source: 'session', results: current.compatibility, incident: current.incident }
    const copied = diagnostics(report, 'https://twostrangers.social/')
    await session.close()
    return { actions, paused, recovered, resumed, copied, status: summary(report) }
  })
  assert(results.paused)
  assert(results.actions.every(a => a.kind === 'read'))
  assert.deepEqual(results.recovered, { reason: 'layout', affected: ['layout','messages'], attempts: 1, outcome: 'recovered' })
  assert.equal(results.resumed.outcome, 'recovered')
  assert.equal(results.actions.at(-1).force, true)
  assert.equal(results.status, 'Recovered')
  assert.equal(JSON.parse(results.copied).incident.reason, 'timeout')
  assert(!results.copied.includes('private'))
  console.log('Passed stale action cancellation, layout recovery, reconnect and timeout diagnostics.')
} finally { await browser.close() }
