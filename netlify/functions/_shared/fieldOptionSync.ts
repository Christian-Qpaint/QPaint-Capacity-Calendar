// Keeps the dropdown OPTIONS of our CRM custom fields (Referral Source above all) in step with
// Pipedrive's own. A deal only carries an option's numeric id (e.g. 1189); the human label lives in
// crm_field_definitions.options, which was a one-off copy — so when someone added a new Referral
// Source in Pipedrive ("FACEBOOK - QPAINT", "Chat GPT", ...) the deals synced fine but their label
// was unknown here, and the Marketing report filed them under "Other". This pulls Pipedrive's current
// option lists and adds any option we don't have (and refreshes renamed labels).
//
// Add/rename only, never delete: an option someone removed in Pipedrive may still be on old deals,
// and those must keep their label.
import { eq } from 'drizzle-orm'
import { crmFieldDefinitions } from '../../../db/schema.js'
import type { getDb } from './db.js'

interface PipedriveDealField {
  key: string
  name?: string
  options?: { id: number | string; label: string }[]
}

export interface FieldOptionSyncResult {
  added: { field: string; label: string }[]
  renamed: number
}

export async function syncFieldOptionsFromPipedrive(db: ReturnType<typeof getDb>, token: string): Promise<FieldOptionSyncResult> {
  const remote: PipedriveDealField[] = []
  let start = 0
  for (let page = 0; page < 10; page++) {
    const res = await fetch(`https://api.pipedrive.com/v1/dealFields?limit=500&start=${start}&api_token=${token}`)
    const json = (await res.json()) as {
      success: boolean
      error?: string
      data?: PipedriveDealField[]
      additional_data?: { pagination?: { more_items_in_collection?: boolean; next_start?: number } }
    }
    if (!json.success) throw new Error(json.error ?? 'Pipedrive dealFields request failed')
    remote.push(...(json.data ?? []))
    const p = json.additional_data?.pagination
    if (!p?.more_items_in_collection) break
    start = p.next_start ?? start + 500
  }
  const remoteByKey = new Map(remote.map((f) => [f.key, f]))

  const localDefs = await db.select().from(crmFieldDefinitions)
  const result: FieldOptionSyncResult = { added: [], renamed: 0 }

  for (const def of localDefs) {
    if (!def.options) continue // not a dropdown field
    const pdField = remoteByKey.get(def.key)
    if (!pdField?.options?.length) continue // local-only field, or no options on Pipedrive's side

    const merged = def.options.map((o) => ({ ...o }))
    const byId = new Map(merged.map((o) => [String(o.id), o]))
    let changed = false
    for (const opt of pdField.options) {
      const id = String(opt.id)
      const label = (opt.label ?? '').trim()
      if (!label) continue
      const existing = byId.get(id)
      if (!existing) {
        const created = { id, label }
        merged.push(created)
        byId.set(id, created)
        result.added.push({ field: def.label, label })
        changed = true
      } else if (existing.label !== label) {
        existing.label = label
        result.renamed++
        changed = true
      }
    }
    if (changed) await db.update(crmFieldDefinitions).set({ options: merged, updatedAt: new Date().toISOString() }).where(eq(crmFieldDefinitions.id, def.id))
  }
  return result
}
