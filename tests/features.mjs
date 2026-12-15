import assert from 'node:assert/strict'
import { Filter, defaultRematch } from '../src/filter.ts'
import { Activity, combine } from '../src/statistics.ts'

const live = { epoch: 1, phase: 'live', skipped: 0, messages: [], country: '🇯🇵 Japan', confirming: false }
const ended = { ...live, phase: 'ended' }
const jp = '🇯🇵'
for (const delay of [1,3,5,10]) {
  for (const country of ['',jp]) {
    const prefs = { ...defaultRematch, delay, any:true }
    const f = new Filter()
    assert.equal(f.decide(live,country,0,prefs),'show')
    assert.equal(f.decide(ended,country,500,prefs),'show')
    assert.equal(f.remaining,delay)
    assert.equal(f.decide(ended,country,499+delay*1000,prefs),'show')
    assert.equal(f.remaining,1)
    const action = f.decide(ended,country,500+delay*1000,prefs)
    assert.equal(action.ended,true)
    f.clicked(action)
    assert.equal(f.decide(ended,country,10000+delay*1000,prefs),'hide')
    assert.equal(f.skipped,0)
  }
}
const f = new Filter()
f.decide(live,jp,0)
f.decide(ended,jp,5)
assert.equal(f.remaining,3)
assert.equal(f.decide(ended,'',500),'show')
assert.equal(f.remaining,0)
f.decide(ended,jp,600)
f.stay()
assert.equal(f.decide(ended,jp,5000),'show')
assert.equal(f.remaining,0)
f.decide({...live, epoch:2},jp,5001)
f.decide({...ended, epoch:2},jp,6000)
assert.equal(f.remaining,3)
assert.equal(f.decide({...ended,epoch:2,compatibility:{next:'ambiguous'}},jp,9500),'show')
f.advancedManually()
assert.equal(f.decide({...ended,epoch:2},jp,10000),'hide')

const rows = []
const activity = new Activity(t=>rows.push(t))
const looking = {...live,phase:'searching'}
activity.observe({...looking,phase:'verify'},0)
activity.observe(looking,5000)
activity.observe({...looking,skipped:2},6500)
activity.observe({...looking,skipped:2},6600)
activity.observe(live,8000)
const messages = [{id:1,mine:true,text:'private'},{id:2,mine:false,text:'private'}]
activity.observe({...live,messages},8300)
activity.observe({...live,messages},8500)
activity.tick(9000)
activity.observe({...ended,messages},11000)
activity.observe({...ended,messages},11500)
activity.observe(looking,14000)
activity.observe({...live,epoch:2},15000)
activity.finish(16000)
const t=combine(rows)
assert.deepEqual([t.matches,t.chats,t.duration,t.longest,t.sent,t.received,t.skips,t.search,t.countries.JP],
                 [2,1,3000,3000,1,1,2,4000,2])
assert(!JSON.stringify(rows).includes('private'))
rows.length=0
activity.baseline({...live,messages})
activity.observe({...live,messages})
assert.equal(rows.length,0)
activity.observe({...live,messages:[...messages,{id:3,mine:false}]})
assert.equal(combine(rows).received,1)
assert.equal(combine(rows).sent,0)
console.log('Passed all countdown modes, cancellation, manual advance, statistics deduplication and privacy baseline.')
