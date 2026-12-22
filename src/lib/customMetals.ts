import { useEffect, useState } from 'react'
import { isSupabaseConfigured, supabase } from './supabase'
import { DEFAULT_CUSTOM_METALS } from './jewellery'

/**
 * Metals the shop adds itself (Rose Gold, White Gold, Palladium, Diamond...).
 * The list lives in store_settings.custom_metals and is edited in Store Settings > Metal Types.
 * An item made of one of them is saved with metal_type "other" and its own metal_name,
 * so it is priced from the item's own price (never from a shared metal rate).
 */

let cache: string[] | null = null
let pending: Promise<string[]> | null = null
const listeners = new Set<(list: string[]) => void>()

export const cleanMetalList = (value: unknown): string[] => {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of value) {
    const name = String(raw ?? '').trim().replace(/\s+/g, ' ')
    const key = name.toLowerCase()
    if (!name || seen.has(key)) continue
    seen.add(key)
    out.push(name)
  }
  return out
}

const publish = (list: string[]) => {
  cache = list
  listeners.forEach((fn) => fn(list))
}

export const loadCustomMetals = (force = false): Promise<string[]> => {
  if (cache && !force) return Promise.resolve(cache)
  if (pending && !force) return pending
  if (!isSupabaseConfigured) {
    publish([...DEFAULT_CUSTOM_METALS])
    return Promise.resolve(cache!)
  }
  pending = (async () => {
    const { data, error } = await supabase.from('store_settings').select('custom_metals').eq('id', 1).maybeSingle()
    // Before the database update the column does not exist yet: fall back to the default list.
    const list = error || !data ? [...DEFAULT_CUSTOM_METALS] : cleanMetalList((data as { custom_metals?: unknown }).custom_metals)
    publish(list)
    pending = null
    return list
  })()
  return pending
}

/** Saves the list. Returns an error message, or null when saved. */
export const saveCustomMetals = async (list: string[]): Promise<string | null> => {
  const clean = cleanMetalList(list)
  if (!isSupabaseConfigured) { publish(clean); return null }
  const { error } = await supabase.from('store_settings').update({ custom_metals: clean }).eq('id', 1)
  if (error) {
    return /custom_metals/.test(error.message)
      ? 'Run supabase/migrations/custom_metals.sql in the Supabase SQL Editor first, then try again.'
      : error.message
  }
  publish(clean)
  return null
}

/** The shop's own metals, kept up to date when they are edited in Store Settings. */
export const useCustomMetals = (): string[] => {
  const [list, setList] = useState<string[]>(cache || [])
  useEffect(() => {
    listeners.add(setList)
    void loadCustomMetals().then(setList)
    return () => { listeners.delete(setList) }
  }, [])
  return list
}
