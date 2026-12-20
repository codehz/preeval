import { describe, expect, it } from 'bun:test'
import { isPreevalValue, serializeValue } from '../src/core/serialize'

function revive(expr: string): unknown {
  return new Function(`return (${expr})`)()
}

function bytesOf(value: ArrayBuffer | ArrayBufferView): Uint8Array {
  if (value instanceof ArrayBuffer) return new Uint8Array(value)
  return new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
}

function expectReconstructed(value: unknown): unknown {
  expect(isPreevalValue(value)).toBe(true)
  const expr = serializeValue(value)
  expect(typeof expr).toBe('string')
  const reconstructed = revive(expr)
  return reconstructed
}

describe('serialize', () => {
  describe.each([
    ['null', null],
    ['true', true],
    ['false', false],
    ['zero', 0],
    ['negative', -1],
    ['finite float', 3.5],
    ['string', 'text'],
    ['plain object', { a: 1, b: 'two', c: null }],
    ['null-prototype object', Object.assign(Object.create(null), { a: 1 })],
    ['array', [1, 'a', null, { b: true }]],
    ['nested', { nested: { arr: [1, { x: 2 }] } }],
    ['undefined', undefined],
    ['bigint', 1n],
    ['negative bigint', -9n],
    ['Date', new Date(0)],
    ['RegExp', /ab+c/gi],
    ['Map', new Map([['a', 1]])],
    ['Set', new Set([1, 'x'])],
    ['ArrayBuffer', new Uint8Array([1, 2, 255]).buffer],
    ['DataView', new DataView(new Uint8Array([9, 8, 7]).buffer)],
    ['Int8Array', new Int8Array([-1, 0, 2])],
    ['Uint8Array', new Uint8Array([1, 2, 3])],
    ['Uint8ClampedArray', new Uint8ClampedArray([0, 255])],
    ['Int16Array', new Int16Array([-2, 4])],
    ['Uint16Array', new Uint16Array([1, 65535])],
    ['Int32Array', new Int32Array([-3, 8])],
    ['Uint32Array', new Uint32Array([1, 4294967295])],
    ['Float32Array', new Float32Array([1.5, -2.25])],
    ['Float64Array', new Float64Array([1.5, -2.25])],
    ['BigInt64Array', new BigInt64Array([-1n, 2n])],
    ['BigUint64Array', new BigUint64Array([0n, 3n])],
  ])('accepts %s', (_label, value) => {
    it('is a supported value and reconstructs equivalent contents', () => {
      expect(expectReconstructed(value)).toEqual(value)
    })
  })

  it('reconstructs Date, RegExp, Map, and Set with their constructors', () => {
    const date = expectReconstructed(new Date(0))
    expect(date).toBeInstanceOf(Date)
    expect((date as Date).getTime()).toBe(0)

    const re = expectReconstructed(/ab+c/gi) as RegExp
    expect(re).toBeInstanceOf(RegExp)
    expect(re.source).toBe('ab+c')
    expect(re.flags).toBe('gi')
    expect(re.lastIndex).toBe(0)

    expect(expectReconstructed(new Map([['a', 1]]))).toBeInstanceOf(Map)
    expect(expectReconstructed(new Set([1, 'x']))).toBeInstanceOf(Set)
  })

  it('reconstructs ArrayBuffer, DataView, and typed arrays with their constructors', () => {
    const buffer = expectReconstructed(new Uint8Array([1, 2, 255]).buffer)
    expect(buffer).toBeInstanceOf(ArrayBuffer)
    expect([...bytesOf(buffer as ArrayBuffer)]).toEqual([1, 2, 255])

    const view = expectReconstructed(new DataView(new Uint8Array([9, 8, 7]).buffer)) as DataView
    expect(view).toBeInstanceOf(DataView)
    expect([...bytesOf(view)]).toEqual([9, 8, 7])

    const typed = expectReconstructed(new Uint8Array([1, 2, 3]))
    expect(typed).toBeInstanceOf(Uint8Array)
    expect(typed).toEqual(new Uint8Array([1, 2, 3]))
  })

  it('preserves a null prototype', () => {
    const reconstructed = expectReconstructed(Object.assign(Object.create(null), { a: 1 }))
    expect(Object.getPrototypeOf(reconstructed)).toBe(null)
    expect(reconstructed).toEqual({ a: 1 })
  })

  it('preserves NaN, infinities, and -0', () => {
    expect(Object.is(expectReconstructed(Number.NaN), Number.NaN)).toBe(true)
    expect(expectReconstructed(Number.POSITIVE_INFINITY)).toBe(Number.POSITIVE_INFINITY)
    expect(expectReconstructed(Number.NEGATIVE_INFINITY)).toBe(Number.NEGATIVE_INFINITY)
    expect(Object.is(expectReconstructed(-0), -0)).toBe(true)
    expect(serializeValue(Number.NaN)).toBe('Number.NaN')
    expect(serializeValue(Number.POSITIVE_INFINITY)).toBe('Number.POSITIVE_INFINITY')
    expect(serializeValue(Number.NEGATIVE_INFINITY)).toBe('Number.NEGATIVE_INFINITY')
    expect(serializeValue(-0)).toBe('-0')
  })

  it('preserves __proto__ as an own data property', () => {
    const value = { ['__proto__']: 1, a: 2 }
    const reconstructed = expectReconstructed(value) as Record<string, unknown>
    expect(Object.getPrototypeOf(reconstructed)).toBe(Object.prototype)
    expect(Object.hasOwn(reconstructed, '__proto__')).toBe(true)
    expect(reconstructed['__proto__']).toBe(1)
    expect(reconstructed.a).toBe(2)
  })

  it('expands acyclic shared references by value', () => {
    const inner = { a: 1 }
    const value = { x: inner, y: inner }
    const reconstructed = expectReconstructed(value) as { x: { a: number }; y: { a: number } }
    expect(reconstructed).toEqual({ x: { a: 1 }, y: { a: 1 } })
    expect(reconstructed.x).not.toBe(reconstructed.y)
  })

  it('reconstructs Map keys and Date values with their runtime types', () => {
    const value = new Map([[1n, new Date(0)]])
    const reconstructed = expectReconstructed(value) as Map<bigint, Date>
    expect(reconstructed).toBeInstanceOf(Map)
    expect([...reconstructed.keys()]).toEqual([1n])
    const date = reconstructed.get(1n)
    expect(date).toBeInstanceOf(Date)
    expect(date!.getTime()).toBe(0)
  })

  it('serializes a DataView slice as a buffer of the viewed bytes', () => {
    const buffer = new Uint8Array([1, 2, 3, 4]).buffer
    const value = new DataView(buffer, 1, 2)
    const reconstructed = expectReconstructed(value) as DataView
    expect(reconstructed).toBeInstanceOf(DataView)
    expect(reconstructed.byteLength).toBe(2)
    expect(reconstructed.byteOffset).toBe(0)
    expect(reconstructed.getUint8(0)).toBe(2)
    expect(reconstructed.getUint8(1)).toBe(3)
  })

  describe.each([
    ['function', () => 1],
    ['symbol', Symbol('x')],
    ['class instance', new (class Foo {})()],
    ['invalid Date', new Date(Number.NaN)],
    ['Promise', Promise.resolve(1)],
    ['WeakMap', new WeakMap()],
    [
      'sparse array',
      (() => {
        const arr: unknown[] = [1]
        arr[2] = 3
        return arr
      })(),
    ],
  ])('rejects %s', (_label, value) => {
    it('is not a supported value and serializeValue throws', () => {
      expect(isPreevalValue(value)).toBe(false)
      expect(() => serializeValue(value)).toThrow(TypeError)
      expect(() => serializeValue(value)).toThrow(/supported pre-evaluation value/)
    })
  })

  it('rejects a RegExp with a non-zero lastIndex', () => {
    const value = /a/g
    value.lastIndex = 2
    expect(isPreevalValue(value)).toBe(false)
    expect(() => serializeValue(value)).toThrow(TypeError)
  })

  it('rejects objects with symbol keys, accessors, or non-enumerable own properties', () => {
    expect(isPreevalValue({ [Symbol('x')]: 1 })).toBe(false)

    let getterCalled = false
    const accessor = {
      get x() {
        getterCalled = true
        return 1
      },
    }
    expect(isPreevalValue(accessor)).toBe(false)
    expect(getterCalled).toBe(false)
    expect(() => serializeValue(accessor)).toThrow(TypeError)
    expect(getterCalled).toBe(false)

    const hidden = {}
    Object.defineProperty(hidden, 'x', { value: 1, enumerable: false })
    expect(isPreevalValue(hidden)).toBe(false)
    expect(() => serializeValue(hidden)).toThrow(TypeError)
  })

  it('rejects circular structures', () => {
    const obj: Record<string, unknown> = {}
    obj.self = obj
    expect(isPreevalValue(obj)).toBe(false)
    expect(() => serializeValue(obj)).toThrow(TypeError)

    const arr: unknown[] = [1]
    arr.push(arr)
    expect(isPreevalValue(arr)).toBe(false)
    expect(() => serializeValue(arr)).toThrow(TypeError)

    const map = new Map<string, unknown>()
    map.set('self', map)
    expect(isPreevalValue(map)).toBe(false)
    expect(() => serializeValue(map)).toThrow(TypeError)
  })

  it('emits embeddable expressions for accepted primitives and objects', () => {
    expect(serializeValue({ a: 1, b: [true, null, 'x'] })).toBe('{["a"]:1,["b"]:[true,null,"x"]}')
    expect(serializeValue(42)).toBe('42')
    expect(serializeValue('hi')).toBe('"hi"')
    expect(serializeValue(null)).toBe('null')
    expect(serializeValue(undefined)).toBe('undefined')
    expect(serializeValue(1n)).toBe('1n')
  })
})
