import { useState } from 'react'
import { Check, Globe2, Heart, X } from 'lucide-react'
import { GlassButton } from '@/components/liquid-glass'
import { GlassDialog, GlassDialogContent, GlassDialogTitle, GlassDialogDescription, GlassDialogClose } from '@/components/liquid-glass/glass-dialog'
import { control } from './controls'
import { autoRoom, regions, roomIDs, topics, type Choices } from './matchmaking'

export type Sheet = 'Regions' | 'Interests'

export const matchTools = control(({ open, region, count }: {
  open: (sheet: Sheet) => void, region: string, count: number
}) => <>
  <GlassButton aria-label="Regions" title={'Region · ' + region} onClick={() => open('Regions')}
    className="w-10 !px-0 bg-[#303137] text-white" material="tinted" icon={<Globe2 />} />
  <div className="relative">
    <GlassButton aria-label="Interests" title={count ? count + ' interests' : 'Interests · Anyone'} onClick={() => open('Interests')}
      className="w-10 !px-0 bg-[#303137] text-white" material="tinted" icon={<Heart fill={count ? '#efb6d9' : 'none'} />} />
    {count > 0 && <span aria-hidden className="match-badge">{count}</span>}
  </div>
</>)

export const matchPicker = control(({ sheet, choices, code, live, widened, available, counts, save, close }: {
  sheet: Sheet, choices: Choices, code: string, live: boolean, widened?: boolean, available?: boolean,
  counts: string[], save: (value: Choices) => void, close: () => void
}) => {
  const [picked, setPicked] = useState(choices.interests)
  const rooms = sheet === 'Regions'
  const select = (mode: Choices['mode']) => save({ ...choices, mode })
  return <GlassDialog open onOpenChange={open => { if (!open) close() }}>
    <GlassDialogContent className="match-picker text-left" tint={0.82}>
      <div className="flex items-center justify-between">
        <GlassDialogTitle>{sheet}</GlassDialogTitle>
        <GlassDialogClose aria-label="Cancel" className="w-10 !h-10 !px-0"><X /></GlassDialogClose>
      </div>
      <GlassDialogDescription className="!text-sm">
        {rooms ? 'Anyone can join any region. Your country filter still applies when the search moves to Global after 20 seconds.'
          : 'Choose up to five. The site looks for a shared interest first, then opens the search to anyone.'}
        {available === false ? ' The site hasn’t enabled this option. Your choice will be saved.' :
          live ? ' Changes apply to your next search.' : widened && rooms ? ' Searching Global now.' : ''}
      </GlassDialogDescription>
      {rooms ? <div className="match-options room-options">
        <button aria-pressed={choices.mode === 'auto'} onClick={() => select('auto')}>
          <span>Auto<small>{regions[autoRoom(code)]}</small></span>
          {choices.mode === 'auto' && <Check size={17} />}
        </button>
        {roomIDs.map((id, index) =>
          <button key={id} aria-pressed={choices.mode === id} onClick={() => select(id)}>
            <span>{regions[id]}{counts[index] && <small>{counts[index]}</small>}</span>
            {choices.mode === id && <Check size={17} />}
          </button>)}
      </div> : <>
        <div className="match-options topic-options">
          <button aria-pressed={!picked.length} onClick={() => setPicked([])}>Anyone</button>
          {Object.entries(topics).map(([group, options]) => <fieldset key={group}>
            <legend>{group}</legend>
            {Object.entries(options).map(([id, label]) => {
              const on = picked.includes(id)
              return <button key={id} disabled={!on && picked.length >= 5} aria-pressed={on}
                onClick={() => setPicked(on ? picked.filter(x => x !== id) : [...picked, id])}>{label}</button>
            })}
          </fieldset>)}
        </div>
        <div className="flex items-center justify-between">
          <span role="status" className="text-sm text-white/70">{picked.length} of 5 selected</span>
          <GlassButton material="tinted" className="bg-[#0879f9] text-white" onClick={() => save({ ...choices, interests: picked })}>Done</GlassButton>
        </div>
      </>}
    </GlassDialogContent>
  </GlassDialog>
})
