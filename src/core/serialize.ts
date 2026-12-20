/**
 * Pre-evaluation value-domain checks and JavaScript expression serialization.
 *
 * Accepted values reconstruct without information loss: null, undefined,
 * booleans, strings, numbers (including NaN, ±Infinity, and -0), bigint, plain
 * objects (prototype `Object.prototype` or `null`), arrays, valid Date,
 * lastIndex-0 RegExp, Map, Set, ArrayBuffer, DataView, and the standard typed
 * arrays. Circular graphs, functions, symbols, class instances, invalid Date,
 * RegExp with a non-zero lastIndex, and objects with symbol keys, accessors, or
 * non-enumerable own properties are rejected. Acyclic shared references are
 * expanded by value.
 */

const TYPED_ARRAY_CTORS = [
  Int8Array,
  Uint8Array,
  Uint8ClampedArray,
  Int16Array,
  Uint16Array,
  Int32Array,
  Uint32Array,
  Float32Array,
  Float64Array,
  BigInt64Array,
  BigUint64Array,
] as const

type TypedArrayCtor = (typeof TYPED_ARRAY_CTORS)[number]

function hasSymbolKeys(value: object): boolean {
  return Object.getOwnPropertySymbols(value).length > 0
}

function hasEnumerableOwnKeys(value: object): boolean {
  return Object.keys(value).length > 0
}

function isEnumerableDataDescriptor(
  desc: PropertyDescriptor | undefined,
): desc is PropertyDescriptor & { value: unknown } {
  return (
    desc !== undefined &&
    desc.enumerable === true &&
    desc.get === undefined &&
    desc.set === undefined &&
    'value' in desc
  )
}

function typedArrayCtor(value: object): TypedArrayCtor | undefined {
  const proto = Object.getPrototypeOf(value)
  for (const ctor of TYPED_ARRAY_CTORS) {
    if (proto === ctor.prototype) return ctor
  }
  return undefined
}

function isDenseArray(value: unknown[]): boolean {
  if (hasSymbolKeys(value)) return false
  const names = Object.getOwnPropertyNames(value)
  if (names.length !== value.length + 1) return false
  const lengthDesc = Object.getOwnPropertyDescriptor(value, 'length')
  if (
    lengthDesc === undefined ||
    lengthDesc.enumerable ||
    lengthDesc.get !== undefined ||
    lengthDesc.set !== undefined
  ) {
    return false
  }
  for (let i = 0; i < value.length; i++) {
    if (!isEnumerableDataDescriptor(Object.getOwnPropertyDescriptor(value, i))) return false
  }
  return true
}

function isPlainOwnShape(value: object): boolean {
  if (hasSymbolKeys(value)) return false
  for (const key of Object.getOwnPropertyNames(value)) {
    if (!isEnumerableDataDescriptor(Object.getOwnPropertyDescriptor(value, key))) return false
  }
  return true
}

function check(value: unknown, stack: WeakSet<object>): boolean {
  if (value === null || value === undefined) return true
  const t = typeof value
  if (t === 'boolean' || t === 'string' || t === 'number' || t === 'bigint') return true
  if (t !== 'object') return false

  if (stack.has(value)) return false
  stack.add(value)
  try {
    if (Array.isArray(value)) {
      if (Object.getPrototypeOf(value) !== Array.prototype || !isDenseArray(value)) return false
      for (let i = 0; i < value.length; i++) {
        const desc = Object.getOwnPropertyDescriptor(value, i)
        if (!isEnumerableDataDescriptor(desc) || !check(desc.value, stack)) return false
      }
      return true
    }

    const proto = Object.getPrototypeOf(value)
    if (hasSymbolKeys(value)) return false

    if (proto === Date.prototype) {
      return value instanceof Date && !Number.isNaN(value.getTime()) && !hasEnumerableOwnKeys(value)
    }
    if (proto === RegExp.prototype) {
      return value instanceof RegExp && value.lastIndex === 0 && !hasEnumerableOwnKeys(value)
    }
    if (proto === Map.prototype) {
      if (!(value instanceof Map) || hasEnumerableOwnKeys(value)) return false
      for (const [key, item] of value) {
        if (!check(key, stack) || !check(item, stack)) return false
      }
      return true
    }
    if (proto === Set.prototype) {
      if (!(value instanceof Set) || hasEnumerableOwnKeys(value)) return false
      for (const item of value) {
        if (!check(item, stack)) return false
      }
      return true
    }
    if (proto === ArrayBuffer.prototype) return !hasEnumerableOwnKeys(value)
    if (proto === DataView.prototype) {
      return value instanceof DataView && !hasEnumerableOwnKeys(value)
    }

    const ctor = typedArrayCtor(value)
    if (ctor !== undefined) {
      const keys = Object.keys(value)
      const arrayLike = value as ArrayLike<unknown>
      if (keys.length !== arrayLike.length) return false
      for (let i = 0; i < arrayLike.length; i++) {
        if (keys[i] !== String(i)) return false
      }
      return true
    }

    if (proto !== Object.prototype && proto !== null) return false
    if (!isPlainOwnShape(value)) return false
    for (const key of Object.getOwnPropertyNames(value)) {
      const desc = Object.getOwnPropertyDescriptor(value, key)
      if (!isEnumerableDataDescriptor(desc) || !check(desc.value, stack)) return false
    }
    return true
  } finally {
    stack.delete(value)
  }
}

function serializeNumber(value: number): string {
  if (Object.is(value, -0)) return '-0'
  if (Number.isNaN(value)) return 'Number.NaN'
  if (value === Number.POSITIVE_INFINITY) return 'Number.POSITIVE_INFINITY'
  if (value === Number.NEGATIVE_INFINITY) return 'Number.NEGATIVE_INFINITY'
  return JSON.stringify(value)
}

function serializeBytes(bytes: Uint8Array): string {
  const body: string[] = []
  for (let i = 0; i < bytes.length; i++) body.push(String(bytes[i]))
  return `new globalThis.Uint8Array([${body.join(',')}])`
}

function serialize(value: unknown): string {
  if (value === null) return 'null'
  if (value === undefined) return 'undefined'
  if (typeof value === 'boolean' || typeof value === 'string') return JSON.stringify(value)
  if (typeof value === 'number') return serializeNumber(value)
  if (typeof value === 'bigint') return `${value}n`

  if (Array.isArray(value)) {
    const parts: string[] = []
    for (let i = 0; i < value.length; i++) {
      const desc = Object.getOwnPropertyDescriptor(value, i)
      parts.push(serialize(desc!.value))
    }
    return `[${parts.join(',')}]`
  }

  const proto = Object.getPrototypeOf(value)
  if (proto === Date.prototype) {
    return `new globalThis.Date(${(value as Date).getTime()})`
  }
  if (proto === RegExp.prototype) {
    const re = value as RegExp
    return `new globalThis.RegExp(${JSON.stringify(re.source)},${JSON.stringify(re.flags)})`
  }
  if (proto === Map.prototype) {
    const entries: string[] = []
    for (const [key, item] of value as Map<unknown, unknown>) {
      entries.push(`[${serialize(key)},${serialize(item)}]`)
    }
    return `new globalThis.Map([${entries.join(',')}])`
  }
  if (proto === Set.prototype) {
    const items: string[] = []
    for (const item of value as Set<unknown>) items.push(serialize(item))
    return `new globalThis.Set([${items.join(',')}])`
  }
  if (proto === ArrayBuffer.prototype) {
    return `${serializeBytes(new Uint8Array(value as ArrayBuffer))}.buffer`
  }
  if (proto === DataView.prototype) {
    const view = value as DataView
    const bytes = new Uint8Array(view.buffer, view.byteOffset, view.byteLength)
    return `new globalThis.DataView(${serializeBytes(bytes)}.buffer)`
  }

  const ctor = typedArrayCtor(value as object)
  if (ctor !== undefined) {
    const items: string[] = []
    const arr = value as ArrayLike<unknown>
    for (let i = 0; i < arr.length; i++) items.push(serialize(arr[i]))
    return `new globalThis.${ctor.name}([${items.join(',')}])`
  }

  const keys = Object.getOwnPropertyNames(value as object)
  const props: string[] = []
  for (const key of keys) {
    const desc = Object.getOwnPropertyDescriptor(value as object, key)!
    props.push(`[${JSON.stringify(key)}]:${serialize(desc.value)}`)
  }
  const body = `{${props.join(',')}}`
  if (proto === null) {
    return keys.length === 0
      ? 'globalThis.Object.create(null)'
      : `globalThis.Object.assign(globalThis.Object.create(null),${body})`
  }
  return body
}

/** True when `value` is in the supported pre-evaluation value domain. */
export function isPreevalValue(value: unknown): boolean {
  return check(value, new WeakSet())
}

/**
 * Serialize `value` to a JavaScript expression. Throws when the value is not
 * in the supported domain (see {@link isPreevalValue}).
 */
export function serializeValue(value: unknown): string {
  if (!isPreevalValue(value)) {
    throw new TypeError('preeval: value is not a supported pre-evaluation value')
  }
  return serialize(value)
}
