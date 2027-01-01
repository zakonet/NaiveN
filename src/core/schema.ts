import { isComponentSchemaNode } from './types'
import type {
  ComponentSchemaNode,
  PageSchema,
  SchemaNode,
  SchemaProps,
  SchemaStyle,
  SchemaValue,
  TextSchemaNode,
} from './types'

let idSequence = 0

export function createSchemaId(prefix = 'node'): string {
  idSequence += 1

  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`
  }

  return `${prefix}-${Date.now().toString(36)}-${idSequence.toString(36)}`
}

export function createTextNode(value = 'Text', style?: SchemaStyle): TextSchemaNode {
  return {
    id: createSchemaId('text'),
    type: 'text',
    value,
    ...(style ? { style } : {}),
  }
}

export function createComponentNode(
  type: string,
  props: SchemaProps = {},
  children: SchemaNode[] = [],
): ComponentSchemaNode {
  return {
    id: createSchemaId(type.toLowerCase()),
    type,
    props: cloneSchemaValue(props),
    children: cloneSchemaValue(children),
  }
}

export function createPageSchema(
  name = 'Untitled page',
  children: SchemaNode[] = [],
): PageSchema {
  return {
    version: 1,
    id: createSchemaId('page'),
    name,
    children: cloneSchemaValue(children),
  }
}

export function cloneSchemaValue<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

export function findSchemaNode(
  nodes: readonly SchemaNode[],
  id: string,
): SchemaNode | undefined {
  for (const node of nodes) {
    if (node.id === id) {
      return node
    }

    if (isComponentSchemaNode(node)) {
      const child = findSchemaNode(node.children, id)
      if (child) {
        return child
      }
    }
  }

  return undefined
}

export function removeSchemaNode(nodes: SchemaNode[], id: string): boolean {
  const index = nodes.findIndex((node) => node.id === id)

  if (index >= 0) {
    nodes.splice(index, 1)
    return true
  }

  for (const node of nodes) {
    if (isComponentSchemaNode(node) && removeSchemaNode(node.children, id)) {
      return true
    }
  }

  return false
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0
}

/**
 * Only dense, undecorated arrays survive a JSON round trip unchanged:
 * holes persist as `null`, and extra own properties — enumerable,
 * non-enumerable, or symbol-keyed alike — are dropped outright, so the
 * reloaded page would silently differ from the one on the canvas (or
 * fail validation entirely, for `children`). `every`/`map` skip holes,
 * so density must be checked per index; a hole masked by an extra
 * property keeps the enumerable key count equal to the length.
 */
function isDensePlainArray(value: unknown): value is unknown[] {
  if (!Array.isArray(value)) {
    return false
  }
  if (
    Object.getOwnPropertySymbols(value).length > 0 ||
    // Own names are the indices plus `length`; anything beyond that is
    // an extra property JSON.stringify would drop.
    Object.getOwnPropertyNames(value).length !== value.length + 1 ||
    Object.keys(value).length !== value.length
  ) {
    return false
  }
  for (let index = 0; index < value.length; index += 1) {
    if (!Object.hasOwn(value, index)) {
      return false
    }
  }
  return true
}

/*
 * Nesting caps for validation. Real pages nest a handful of levels
 * (layout > card > space > button) and prop values are shallow, so 100
 * is generous — but validation, rendering, and export all recurse over
 * these structures, and JSON.parse happily produces values nested
 * thousands of levels deep that would overflow the stack in each of
 * them. A guard must answer false for such input, not throw.
 */
const MAX_SCHEMA_VALUE_DEPTH = 100
const MAX_SCHEMA_NODE_DEPTH = 100

/**
 * Props must stay JSON-safe so pages can persist and generate code.
 * Note JSON.parse can still produce non-finite numbers (e.g. `1e999`),
 * and class instances (Date, Map, ...) do not survive a JSON round
 * trip, so both are rejected here. Cyclic references (possible from
 * plugin/custom editors, never from JSON) and excessively nested
 * values are rejected instead of recursing until the stack overflows;
 * shared non-cyclic references stay accepted, as JSON.stringify
 * duplicates them.
 */
export function isSchemaValue(value: unknown): value is SchemaValue {
  return isSchemaValueWithin(value, 0, new Set())
}

function isSchemaValueWithin(
  value: unknown,
  depth: number,
  ancestors: Set<object>,
): value is SchemaValue {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') {
    return true
  }
  if (typeof value === 'number') {
    return Number.isFinite(value)
  }
  if (depth >= MAX_SCHEMA_VALUE_DEPTH) {
    return false
  }
  if (Array.isArray(value)) {
    if (ancestors.has(value)) {
      return false
    }
    if (!isDensePlainArray(value)) {
      return false
    }
    ancestors.add(value)
    let valid = true
    for (let index = 0; index < value.length; index += 1) {
      if (!isSchemaValueWithin(value[index], depth + 1, ancestors)) {
        valid = false
        break
      }
    }
    ancestors.delete(value)
    return valid
  }
  if (!isRecord(value)) {
    return false
  }
  const prototype: unknown = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null) {
    return false
  }
  if (ancestors.has(value)) {
    return false
  }
  // A `__proto__` key (JSON.parse produces it as an own property) does
  // not survive the paths schema values travel: dynamic assignment
  // (`next[name] = value`) invokes the prototype setter instead of
  // storing the entry, and export embeds values as JavaScript object
  // literals, where `__proto__` likewise sets the prototype and the
  // entry silently disappears. Reject it at any depth.
  if (Object.hasOwn(value, '__proto__')) {
    return false
  }
  // Symbol-keyed and non-enumerable entries are likewise dropped by
  // JSON.stringify, so accepting them would silently lose data on
  // persist/export instead of rejecting the value up front.
  if (
    Object.getOwnPropertySymbols(value).length > 0 ||
    Object.getOwnPropertyNames(value).length !== Object.keys(value).length
  ) {
    return false
  }
  ancestors.add(value)
  const valid = Object.values(value).every((entry) =>
    isSchemaValueWithin(entry, depth + 1, ancestors),
  )
  ancestors.delete(value)
  return valid
}

/**
 * Whether one style entry may enter the schema. `undefined` is allowed
 * here because updates use it to clear a property; persisted styles
 * simply omit such entries after a JSON round trip.
 */
export function isSchemaStyleEntry(name: string, entry: unknown): boolean {
  if (entry === undefined) {
    return true
  }
  // As with prop values, a `__proto__` style entry cannot be stored by
  // dynamic assignment (the prototype setter ignores string/number
  // values), so it would vanish silently instead of applying. Clearing
  // it (undefined, above) stays allowed.
  if (name === '__proto__') {
    return false
  }
  // `class` is consumed as a string (e.g. trimmed during export), so a
  // numeric class would crash text-node rendering instead of applying.
  if (name === 'class') {
    return typeof entry === 'string'
  }
  // Like prop numbers, style numbers must be finite: JSON.parse can
  // produce Infinity (`1e999`), which JSON.stringify would persist as
  // null and make the whole page fail validation on the next load.
  return typeof entry === 'string' || (typeof entry === 'number' && Number.isFinite(entry))
}

function isSchemaStyle(value: unknown): boolean {
  if (value === undefined) {
    return true
  }
  if (!isRecord(value)) {
    return false
  }
  return Object.entries(value).every(([name, entry]) => isSchemaStyleEntry(name, entry))
}

function isSchemaEvents(value: unknown): boolean {
  return (
    value === undefined ||
    (isRecord(value) &&
      Object.entries(value).every(
        ([name, handler]) => name.length > 0 && isNonEmptyString(handler),
      ))
  )
}

function isSchemaNode(
  value: unknown,
  seenIds: Set<string>,
  depth: number,
): value is SchemaNode {
  if (depth > MAX_SCHEMA_NODE_DEPTH) {
    return false
  }
  if (!isRecord(value) || !isNonEmptyString(value.id) || !isNonEmptyString(value.type)) {
    return false
  }
  // Selection, history, and duplicate/remove all address nodes by id, so a
  // persisted tree with repeated ids would behave unpredictably.
  if (seenIds.has(value.id)) {
    return false
  }
  seenIds.add(value.id)

  if (value.type === 'text') {
    return typeof value.value === 'string' && isSchemaStyle(value.style)
  }

  return (
    isRecord(value.props) &&
    // The prop name itself must not be `__proto__` either (see
    // isSchemaValueWithin); values are checked recursively below.
    !Object.hasOwn(value.props, '__proto__') &&
    Object.values(value.props).every(
      (entry) => entry === undefined || isSchemaValue(entry),
    ) &&
    isSchemaStyle(value.style) &&
    isSchemaEvents(value.events) &&
    isDensePlainArray(value.children) &&
    value.children.every((child) => isSchemaNode(child, seenIds, depth + 1))
  )
}

/** Runtime guard for persisted/imported page schemas. */
export function isPageSchema(value: unknown): value is PageSchema {
  if (
    !isRecord(value) ||
    value.version !== 1 ||
    !isNonEmptyString(value.id) ||
    typeof value.name !== 'string' ||
    !isDensePlainArray(value.children)
  ) {
    return false
  }

  const seenIds = new Set<string>([value.id])
  return value.children.every((child) => isSchemaNode(child, seenIds, 1))
}

function withFreshIds(node: SchemaNode): SchemaNode {
  const copy = cloneSchemaValue(node)

  const reassign = (current: SchemaNode): void => {
    current.id = createSchemaId(current.type.toLowerCase())
    if (isComponentSchemaNode(current)) {
      current.children.forEach(reassign)
    }
  }

  reassign(copy)
  return copy
}

/**
 * Duplicates a node in place, inserting the copy right after the
 * original (at any nesting level) with fresh ids throughout.
 * Returns the copy, or undefined when the id is not found.
 */
export function duplicateSchemaNode(
  nodes: SchemaNode[],
  id: string,
): SchemaNode | undefined {
  const index = nodes.findIndex((node) => node.id === id)

  if (index >= 0) {
    const copy = withFreshIds(nodes[index])
    nodes.splice(index + 1, 0, copy)
    return copy
  }

  for (const node of nodes) {
    if (isComponentSchemaNode(node)) {
      const copy = duplicateSchemaNode(node.children, id)
      if (copy) {
        return copy
      }
    }
  }

  return undefined
}

export function updateSchemaNode(
  nodes: readonly SchemaNode[],
  id: string,
  update: (node: SchemaNode) => void,
): boolean {
  const node = findSchemaNode(nodes, id)

  if (!node) {
    return false
  }

  update(node)
  return true
}
