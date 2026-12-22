export interface UnitOption {
  value: string
  label: string
  group: string
  unitType: 'unit' | 'weight' | 'volume' | 'bundle'
  unit: string
  suffix: string
}

// Grouped for <optgroup> dropdowns. Only the units a jewellery shop sells in;
// "Other" lets the owner type anything not listed here.
export const UNIT_OPTIONS: UnitOption[] = [
  { value: 'pcs', label: 'Piece (pcs)', group: 'Count', unitType: 'unit', unit: 'piece', suffix: 'pcs' },
  { value: 'pair', label: 'Pair', group: 'Count', unitType: 'unit', unit: 'pair', suffix: 'pair' },
  { value: 'set', label: 'Set', group: 'Count', unitType: 'unit', unit: 'set', suffix: 'set' },
  { value: 'gram', label: 'Gram (g)', group: 'Weight', unitType: 'weight', unit: 'g', suffix: 'g' },
  { value: 'mg', label: 'Milligram (mg)', group: 'Weight', unitType: 'weight', unit: 'mg', suffix: 'mg' },
  { value: 'carat', label: 'Carat (ct)', group: 'Weight', unitType: 'weight', unit: 'ct', suffix: 'ct' },
  { value: 'custom', label: 'Other (type your own)', group: 'Other', unitType: 'unit', unit: 'custom', suffix: '' },
]
export const UNIT_GROUPS = ['Count', 'Weight', 'Other']

// Returns null (rather than a fallback guess) when nothing matches, so the caller can fall
// back to the "Other" custom-unit input instead of silently picking the wrong unit.
export const findUnitOption = (unitType: string, unit: string): UnitOption | null =>
  UNIT_OPTIONS.find((o) => o.value !== 'custom' && o.unitType === unitType && o.unit === unit) || null
