import assert from 'node:assert/strict'
import { CapacityRetry } from '../src/capacity.ts'
import { Filter, SEARCH_POLL_MS, SKIP_LIMIT } from '../src/filter.ts'

const filter = new Filter()
const target = '🇯🇵'
const live = { phase: 'live', country: '🏳️ Unknown', epoch: 1, confirming: false }
const wrong = { ...live, country: '🇫🇷 France' }
assert.equal(filter.decide(live, target, 0), 'hide')
assert.equal(filter.decide(live, target, 2999), 'hide')
assert.equal(filter.decide(live, target, 3000), 'hide')
assert.equal(filter.decide({ ...live, country: '🇯🇵 Japan', confirming: true }, target, 3500), 'show')
assert.equal(filter.decide(live, '🇨🇦', 4500), 'show')
assert.equal(filter.decide({ ...live, phase: 'ended' }, '', 6000), 'show')
for (const phase of ['verify', 'lost', 'rejected', 'searching']) {
  assert.equal(filter.decide({ ...live, phase }, target, 9000), 'show')
}
for (let epoch = 2; epoch <= SKIP_LIMIT + 1; epoch++) {
  const now = 10000 + epoch * 2000
  const match = { ...wrong, epoch }
  assert.equal(filter.decide(match, target, now), 'hide')
  const first = filter.decide(match, target, now + 500)
  assert.equal(first.confirm, false)
  filter.clicked(first)
  const second = filter.decide({ ...match, confirming: true }, target, now + 1000)
  assert.equal(second.confirm, true)
  filter.clicked(second)
  assert.equal(filter.skipped, epoch - 1)
}
assert.equal(filter.decide(live, target, 1100000), 'pause')
console.log('Passed country timers, acceptance, filter changes, interruption and 500-skip pause.')

const switching = new Filter()
assert.equal(switching.decide(wrong, target, 0), 'hide')
assert.equal(switching.decide(wrong, target, 500).confirm, false)
assert.equal(switching.decide({ ...wrong, confirming: true }, '🇫🇷', 1000), 'show')
assert.equal(switching.decide(wrong, target, 2500), 'show')
assert.equal(switching.decide({ ...wrong, phase: 'ended' }, target, 3000), 'show')
assert.equal(switching.decide({ ...wrong, phase: 'ended' }, '', 4500), 'show')
assert.equal(filter.decide(live, '', 1101000), 'show')
assert.equal(filter.skipped, 0)
console.log('Passed retargeting during confirmation, accepted chat protection and switching to any country.')


assert.equal(SKIP_LIMIT, 500)
const speed = new Filter()
const clicks = []
for (let ms = 0; ms <= 1000; ms += SEARCH_POLL_MS) {
  const action = speed.decide({ ...wrong, confirming: clicks.length > 0 }, target, ms)
  if (typeof action === 'object') {
    clicks.push([ms, action.confirm])
    speed.clicked(action)
  }
}
assert.deepEqual(clicks, [[240, false], [360, true]])
assert.equal(speed.skipped, 1)

// A late flag must settle, even if the match itself is several seconds old.
const late = new Filter()
assert.equal(late.decide(live, target, 0), 'hide')
assert.equal(late.decide(live, target, 10000), 'hide')
assert.equal(late.decide(wrong, target, 10001), 'hide')
assert.equal(late.decide(wrong, target, 10240), 'hide')
assert.equal(late.decide(wrong, target, 10241).confirm, false)
const pending = { ...wrong, confirming: true }
assert.equal(late.decide({ ...pending, compatibility: { next: 'ambiguous' } }, target, 10361), 'hide')
assert.equal(late.decide(pending, target, 10481), 'hide')
assert.equal(late.decide({ ...pending, country: '🇯🇵 Japan' }, target, 10601), 'show')
assert.equal(late.skipped, 0)
console.log('Confirmed stable mismatch at 360 ms, protected unknown and corrected flags and ambiguous Next.')

// Repeated capacity responses only delay retries, never accepted searches.
const capacity = new CapacityRetry()
const busy = now => capacity.observe('busy', 'known', now)
assert.equal(busy(0), 'wait')
assert.equal(busy(999), 'wait')
assert.equal(busy(1000), 'retry')
assert.equal(capacity.observe('starting', undefined, 1050), 'wait')
assert.equal(capacity.observe('searching', undefined, 1100), undefined)
assert.equal(busy(1200), 'wait')
for (const at of [3000, 7000, 15000, 30000, 45000]) {
  assert.equal(busy(at - 1), 'wait')
  assert.equal(busy(at), 'retry')
}
assert.equal(capacity.observe('live', undefined, 45100), undefined)
assert.equal(busy(45200), 'wait')
assert.equal(busy(46200), 'retry')
assert.equal(capacity.observe('lost', 'known', 46300), undefined)
assert.equal(capacity.observe('starting', undefined, 46400), undefined)
assert.equal(capacity.observe('busy', 'ambiguous', 46500), 'wait')
assert.equal(capacity.observe('busy', 'unavailable', 56500), 'restart')
assert.equal(busy(56600), 'retry')
assert.equal(capacity.observe('verify', undefined, 56700), undefined)

assert.equal(speed.decide({ phase: 'busy' }, target, 1200), 'show')
assert.equal(speed.skipped, 1)
const next = { ...wrong, epoch: 2 }
assert.equal(speed.decide(next, target, 2400), 'hide')
assert.equal(speed.decide(next, target, 2640).confirm, false)
assert.equal(speed.decide({ ...next, confirming: true }, target, 2760).confirm, true)
assert.equal(speed.decide({ ...next, epoch: 3, country: '🇯🇵 Japan' }, target, 2880), 'show')
assert.equal(speed.skipped, 0)
console.log('Passed automatic capacity retries, unavailable controls and full-speed matching after recovery.')
