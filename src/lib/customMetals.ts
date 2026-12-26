import { useEffect, useState } from 'react'
import { isSupabaseConfigured, supabase } from './supabase'
import { DEFAULT_CUSTOM_METALS, setRatedCustomMetals } from './jewellery'

/**
 * Metals the shop adds itself (Rose Gold, White Gold, Palladium, Diamond...).
 * The list lives in store_settings.custom_metals and is edited in Store Settings > Metal Types.
 * An item made of one of them is saved with metal_type "other" and its own metal_name.
 * Metals listed in store_settings.rated_metals are priced from their own daily rate on the
 * Metal Rates page; the rest are priced from each item's own price.
 */

let cache: string[] | null = null
let ratedCache: string[] = []
const ratedListeners = new Set<(list: string[]) => void>()
const publishRated = (list: string[]) => {
  ratedCache = list
  setRatedCustomMetals(list)
  ratedListeners.forEach((fn) => fn(list))
}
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
    let { data, error } = await supabase.from('store_settings').select('custom_metals, rated_metals').eq('id', 1).maybeSingle()
    // Before the database update rated_metals does not exist yet: read the metals alone.
    if (error && /rated_metals/.test(error.message)) ({ data, error } = await supabase.from('store_settings').select('custom_metals').eq('id', 1).maybeSingle())
    const row = (data || {}) as { custom_metals?: unknown; rated_metals?: unknown }
    // Before the database update the column does not exist yet: fall back to the default list.
    const list = error || !data ? [...DEFAULT_CUSTOM_METALS] : cleanMetalList(row.custom_metals)
    publishRated(cleanMetalList(row.rated_metals).filter((n) => list.some((m) => m.toLowerCase() === n.toLowerCase())))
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
  const keptRated = ratedCache.filter((n) => clean.some((m) => m.toLowerCase() === n.toLowerCase()))
  if (keptRated.length !== ratedCache.length) await saveRatedMetals(keptRated)
  return null
}

/** Saves which shop-added metals are priced from a daily rate. Returns an error message, or null. */
export const saveRatedMetals = async (list: string[]): Promise<string | null> => {
  const clean = cleanMetalList(list)
  if (!isSupabaseConfigured) { publishRated(clean); return null }
  const { error } = await supabase.from('store_settings').update({ rated_metals: clean }).eq('id', 1)
  if (error) return error.message
  publishRated(clean)
  return null
}

/** Shop-added metals priced from a daily rate, kept up to date when changed in Store Settings. */
export const useRatedMetals = (): string[] => {
  const [list, setList] = useState<string[]>(ratedCache)
  useEffect(() => {
    ratedListeners.add(setList)
    void loadCustomMetals().then(() => setList(ratedCache))
    return () => { ratedListeners.delete(setList) }
  }, [])
  return list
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
