import { describe, expect, it } from 'vitest'
import { lignesGoogle, lignesMeta } from '../../supabase/functions/_shared/pub-depenses'

describe('dépenses pub', () => {
  it('Meta : dépense, clics, leads', () => {
    const l = lignesMeta([{ date_start: '2026-11-27', date_stop: '2026-11-27', campaign_id: '123', campaign_name: 'Pare-brise IDF', spend: '42.17', impressions: '5300', clicks: '81', actions: [{ action_type: 'lead', value: '6' }, { action_type: 'link_click', value: '81' }] }])
    expect(l).toEqual([{ jour: '2026-11-27', plateforme: 'meta', campagne_id: '123', campagne: 'Pare-brise IDF', depense: 42.17, impressions: 5300, clics: 81, conversions: 6 }])
  })
  it('Google : coût en micros → euros', () => {
    const l = lignesGoogle([{ results: [{ segments: { date: '2026-11-27' }, campaign: { id: '987', name: 'Recherche' }, metrics: { costMicros: '18450000', impressions: '900', clicks: '40', conversions: 3 } }] }])
    expect(l[0]).toMatchObject({ jour: '2026-11-27', plateforme: 'google', campagne_id: '987', depense: 18.45, clics: 40, conversions: 3 })
  })
})
