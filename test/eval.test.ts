import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'bun:test'
import { analyzePreevalModule } from '../src/core/analyze'
import { evalExtractedModule } from '../src/core/eval'

const dirs: string[] = []

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

function tmpDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'preeval-eval-'))
  dirs.push(dir)
  return dir
}

describe('evalExtractedModule (host runtime)', () => {
  it('evaluates plain JS under Node without an internal transpiler', async () => {
    const dir = tmpDir()
    const entry = join(dir, 'entry.js')
    const code = `// @preeval
export const answer = 20 * 2
`
    writeFileSync(entry, code)
    const plan = analyzePreevalModule(code, entry)!

    const values = await evalExtractedModule(entry, plan)

    expect(values.get('answer')).toBe(40)
  })
})

describe('evalExtractedModule (async target results)', () => {
  it('awaits a delayed Promise target result', async () => {
    const dir = tmpDir()
    const entry = join(dir, 'entry.js')
    const code = `// @preeval
export const answer = (() => {
  const { promise, resolve } = Promise.withResolvers()
  queueMicrotask(() => resolve(42))
  return promise
})()
`
    writeFileSync(entry, code)
    const plan = analyzePreevalModule(code, entry)!

    const values = await evalExtractedModule(entry, plan)

    expect(values.get('answer')).toBe(42)
  })

  it('awaits a custom thenable target result', async () => {
    const dir = tmpDir()
    const entry = join(dir, 'entry.js')
    const code = `// @preeval
export const answer = {
  then(resolve) {
    resolve({ ok: true, list: [1, 2] })
  },
}
`
    writeFileSync(entry, code)
    const plan = analyzePreevalModule(code, entry)!

    const values = await evalExtractedModule(entry, plan)

    expect(values.get('answer')).toEqual({ ok: true, list: [1, 2] })
  })

  it('propagates a rejected Promise target result', async () => {
    const dir = tmpDir()
    const entry = join(dir, 'entry.js')
    const code = `// @preeval
export const answer = (() => {
  const { promise, reject } = Promise.withResolvers()
  queueMicrotask(() => reject(new Error('async boom')))
  return promise
})()
`
    writeFileSync(entry, code)
    const plan = analyzePreevalModule(code, entry)!

    await expect(evalExtractedModule(entry, plan)).rejects.toThrow(/async boom/)
  })

  it('awaits multiple target results in order', async () => {
    const dir = tmpDir()
    const entry = join(dir, 'entry.js')
    const code = `// @preeval
export const first = Promise.resolve(1)
// @preeval
export const second = Promise.resolve(2)
`
    writeFileSync(entry, code)
    const plan = analyzePreevalModule(code, entry)!

    const values = await evalExtractedModule(entry, plan)

    expect([...values]).toEqual([
      ['first', 1],
      ['second', 2],
    ])
  })
})

describe('evalExtractedModule (default runtime)', () => {
  it('evaluates TS natively when Bun is present', async () => {
    if (typeof (globalThis as { Bun?: unknown }).Bun === 'undefined') {
      return
    }
    const dir = tmpDir()
    const entry = join(dir, 'entry.ts')
    const code = `// @preeval
export const answer: number = 10 + 1
`
    writeFileSync(entry, code)
    const plan = analyzePreevalModule(code, entry)!

    const values = await evalExtractedModule(entry, plan)

    expect(values.get('answer')).toBe(11)
  })

  it('does not execute unrelated top-level side effects', async () => {
    const dir = tmpDir()
    const entry = join(dir, 'entry.js')
    const code = `throw new Error('must not execute')
const base = 40
// @preeval
const local = base + 2
export const answer = local
`
    writeFileSync(entry, code)
    const plan = analyzePreevalModule(code, entry)!

    const values = await evalExtractedModule(entry, plan)

    expect(values.get('local')).toBe(42)
  })
})
