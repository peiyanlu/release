import { isNonNullable, isNumber, isObject, partition, sleep } from '@peiyanlu/ts-utils'
import { basename } from 'node:path'
import { globSync } from 'tinyglobby'


interface RetryOptions {
  retries?: number
  shouldRetry?: (error: unknown) => boolean
}

export const retry = async <T>(fn: () => Promise<T>, options: RetryOptions = {}): Promise<T> => {
  const { retries = 3, shouldRetry = () => true } = options
  
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn()
    } catch (error) {
      if (attempt >= retries || !shouldRetry(error)) {
        throw error
      }
      
      // 1s、2s、4s，最多等 30s；加少量随机抖动
      const delay = Math.min(30_000, 1_000 * 2 ** attempt) + Math.random() * 250
      await sleep(delay)
    }
  }
}

export const getStatus = (v: unknown): number | undefined => {
  if (isObject(v) && 'status' in v && isNumber(v.status)) {
    return v.status
  }
}

export const shouldRetry = (error: unknown): boolean => {
  const status = getStatus(error)
  return isNonNullable(status) && [ 408, 429, 500, 502, 503, 504 ].includes(status)
}

type PartitionResult = [ matched: string[], unmatched: string[] ]

export const partitionAssets = (patterns: string[], assets: { name: string }[]): PartitionResult => {
  const files = globSync(patterns)
  const exists = assets.map(k => k.name)
  
  return partition(files, f => !exists.includes(basename(f)))
}

export const truncateBody = (body: string): string => {
  if (body && body.length >= 124000) {
    return body.substring(0, 124000) + '...'
  }
  return body
}
