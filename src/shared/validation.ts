export type UnknownRecord = Record<string, unknown>

export const isRecord = (v: unknown): v is UnknownRecord => typeof v === 'object' && v !== null
export const isString = (v: unknown): v is string => typeof v === 'string'
export const isNonEmptyString = (v: unknown): v is string => isString(v) && v.trim() !== ''
