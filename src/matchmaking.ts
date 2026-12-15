// Room order and country membership follow the site's public catalog.
export const regions = {
  glb: 'Global', nam: 'North America', lat: 'Latin America', eur: 'Europe',
  mna: 'Middle East and North Africa', afr: 'Africa', sas: 'South Asia',
  eas: 'East Asia', sea: 'Southeast Asia and Oceania',
}
export type Region = keyof typeof regions
export const roomIDs = Object.keys(regions) as Region[]
const countries: Record<Region, string> = {
  glb: 'AQ BV TF',
  nam: 'US CA GL BM PM',
  lat: 'MX BZ CR SV GT HN NI PA AR BO BR CL CO EC FK GF GY PY PE SR UY VE GS AI AG AW BS BB BQ VG KY CU CW DM DO GD GP HT JM MQ MS PR BL KN LC MF VC SX TT TC VI',
  eur: 'AX AL AD AT BY BE BA BG HR CY CZ DK EE FO FI FR DE GI GR GG VA HU IS IE IM IT JE LV LI LT LU MT MD MC ME NL MK NO PL PT RO RU SM RS SK SI ES SJ SE CH UA GB XK TR AM AZ GE KZ KG TJ TM UZ',
  mna: 'SA AE QA KW BH OM YE IQ IR JO LB SY IL PS EG LY TN DZ MA EH',
  afr: 'AO BJ BW BF BI CV CM CF TD KM CG CD CI DJ GQ ER SZ ET GA GM GH GN GW KE LS LR MG MW ML MR MU YT MZ NA NE NG RE RW SH ST SN SC SL SO ZA SS SD TZ TG UG ZM ZW IO',
  sas: 'IN PK BD LK NP BT MV AF',
  eas: 'JP KR KP CN TW HK MO MN',
  sea: 'ID PH MY SG TH VN KH LA MM BN TL AU NZ AS CK FJ PF GU KI MH FM NR NC NU NF MP PW PG PN WS SB TK TO TV UM VU WF CX CC HM',
}
const countryRooms = new Map(roomIDs.flatMap(r => countries[r].split(' ').map(code => [code, r] as const)))
export const autoRoom = (code: string): Region => countryRooms.get(code) ?? 'glb'

export const topics = {
  Music: { pop: 'Pop and K-pop', hiphop: 'Hip-hop and rap', rock: 'Rock and metal', electronic: 'Electronic' },
  Screen: { anime: 'Anime and manga', movies: 'Movies and series', kdrama: 'K-dramas', gaming: 'Gaming' },
  Sport: { football: 'Football', basketball: 'Basketball', fitness: 'Fitness', cricket: 'Cricket' },
  Mind: { books: 'Books', tech: 'Science and tech', ideas: 'Philosophy and big questions', languages: 'Languages' },
  Life: { travel: 'Travel', food: 'Food', pets: 'Pets', fashion: 'Fashion' },
  Create: { art: 'Art and drawing', photo: 'Photography', writing: 'Writing', musicmaking: 'Making music' },
}
const ids = Object.values(topics).flatMap(group => Object.keys(group))
export type Choices = { mode: 'auto' | Region, interests: string[] }
export type SitePrefs = { r: Region, i: string[] }
export function savedChoices(): Choices {
  try {
    const saved = JSON.parse(localStorage.getItem('matchmaking') ?? 'null')
    return {
      mode: roomIDs.includes(saved?.mode) ? saved.mode : 'auto',
      interests: Array.isArray(saved?.interests) ? ids.filter(id => saved.interests.includes(id)).slice(0, 5) : [],
    }
  } catch { return { mode: 'auto', interests: [] } }
}

export function sitePrefs(code: string, choices: Choices): SitePrefs {
  return { r: choices.mode === 'auto' ? autoRoom(code) : choices.mode, i: choices.interests }
}

// One active-time budget across multiple peers. Pauses preserve the budget.
// A match restores the preferred room for the next join, including auto-rematch.
export class RegionalSearch {
  private key = ''
  private elapsed = 0
  private since?: number
  pause(now: number) {
    if (this.since !== undefined) this.elapsed += Math.max(0, now - this.since)
    this.since = undefined
  }

  update(key: string, active: boolean, matched: boolean, now: number) {
    if (matched || key !== this.key) {
      this.key = key
      this.elapsed = 0
      this.since = undefined
    }
    this.pause(now)
    this.since = active && !matched ? now : undefined
    return this.elapsed >= 20000
  }
}
