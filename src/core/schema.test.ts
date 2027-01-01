import { describe, expect, it } from 'vitest'

import { isComponentSchemaNode, isTextSchemaNode } from './types'
import {
  cloneSchemaValue,
  createComponentNode,
  createPageSchema,
  createSchemaId,
  createTextNode,
  duplicateSchemaNode,
  findSchemaNode,
  isPageSchema,
  isSchemaValue,
  removeSchemaNode,
  updateSchemaNode,
} from './schema'

describe('schema helpers', () => {
  it('creates unique prefixed ids', () => {
    const a = createSchemaId('node')
    const b = createSchemaId('node')
    expect(a).toMatch(/^node-/)
    expect(a).not.toBe(b)
  })

  it('creates text and component nodes with cloned inputs', () => {
    const props = { type: 'primary' }
    const child = createTextNode('Hello')
    const node = createComponentNode('NButton', props, [child])
    props.type = 'error'
    if (child.type === 'text') child.value = 'Changed'
    expect(node.type).toBe('NButton')
    expect(node.props).toEqual({ type: 'primary' })
    expect(node.children[0]).toMatchObject({ type: 'text', value: 'Hello' })
  })

  it('creates a versioned page schema', () => {
    const page = createPageSchema('Home', [createTextNode('Hi')])
    expect(page.version).toBe(1)
    expect(page.name).toBe('Home')
    expect(page.children).toHaveLength(1)
  })

  it('finds, updates, and removes nested nodes', () => {
    const leaf = createTextNode('Leaf')
    const tree = [createComponentNode('NCard', {}, [leaf])]
    expect(findSchemaNode(tree, leaf.id)).toMatchObject({ value: 'Leaf' })
    expect(
      updateSchemaNode(tree, leaf.id, (node) => {
        if (isTextSchemaNode(node)) node.value = 'Updated'
      }),
    ).toBe(true)
    expect(findSchemaNode(tree, leaf.id)).toMatchObject({ value: 'Updated' })
    expect(removeSchemaNode(tree, leaf.id)).toBe(true)
    expect(findSchemaNode(tree, leaf.id)).toBeUndefined()
    expect(removeSchemaNode(tree, 'missing')).toBe(false)
  })

  it('duplicates a node after the original with fresh ids', () => {
    const leaf = createTextNode('Leaf')
    const card = createComponentNode('NCard', { title: 'A' }, [leaf])
    const tree = [card, createTextNode('Tail')]

    const copy = duplicateSchemaNode(tree, card.id)
    expect(copy).toBeDefined()
    expect(tree).toHaveLength(3)
    expect(tree[1]).toBe(copy)
    expect(copy?.id).not.toBe(card.id)
    if (copy && isComponentSchemaNode(copy)) {
      expect(copy.props).toEqual({ title: 'A' })
      expect(copy.children[0].id).not.toBe(leaf.id)
    }

    const nestedCopy = duplicateSchemaNode(tree, leaf.id)
    expect(nestedCopy).toBeDefined()
    expect(card.children).toHaveLength(2)
    expect(duplicateSchemaNode(tree, 'missing')).toBeUndefined()
  })

  it('validates persisted page schemas', () => {
    const page = createPageSchema('Home', [
      createComponentNode('NButton', { type: 'primary' }, [createTextNode('Go')]),
    ])
    expect(isPageSchema(JSON.parse(JSON.stringify(page)))).toBe(true)
    expect(isPageSchema(null)).toBe(false)
    expect(isPageSchema({ version: 2, id: 'x', name: 'y', children: [] })).toBe(false)
    expect(
      isPageSchema({ version: 1, id: 'x', name: 'y', children: [{ id: 'a', type: 'NCard' }] }),
    ).toBe(false)
    expect(
      isPageSchema({
        version: 1,
        id: 'x',
        name: 'y',
        children: [{ id: 'a', type: 'text', value: 3 }],
      }),
    ).toBe(false)
  })

  it('rejects malformed style, events, props, and duplicate ids', () => {
    const base = { version: 1, id: 'page-1', name: 'Home' }
    const node = {
      id: 'card-1',
      type: 'NCard',
      props: { title: 'A' },
      children: [{ id: 'text-1', type: 'text', value: 'Hi' }],
    }
    const withNode = (patch: Record<string, unknown>) => ({
      ...base,
      children: [{ ...node, ...patch }],
    })

    // Valid style/events/props still pass.
    expect(
      isPageSchema(
        withNode({
          style: { class: 'p-4', width: 320 },
          events: { click: 'handleClick' },
          props: { options: [{ label: 'A', value: 1 }], count: null },
        }),
      ),
    ).toBe(true)

    expect(isPageSchema(withNode({ style: 'p-4' }))).toBe(false)
    expect(isPageSchema(withNode({ style: { width: { px: 1 } } }))).toBe(false)
    // Non-finite style numbers (JSON.parse('1e999') is Infinity) would
    // persist as null and invalidate the whole page on reload.
    expect(isPageSchema(withNode({ style: { width: JSON.parse('1e999') } }))).toBe(false)
    expect(isPageSchema(withNode({ style: { width: Number.NaN } }))).toBe(false)
    // `class` must be a string; a numeric class crashes text export.
    expect(isPageSchema(withNode({ style: { class: 42 } }))).toBe(false)
    expect(
      isPageSchema({
        ...base,
        children: [{ id: 'text-1', type: 'text', value: 'Hi', style: { class: 42 } }],
      }),
    ).toBe(false)
    expect(
      isPageSchema({
        ...base,
        children: [
          { id: 'text-1', type: 'text', value: 'Hi', style: { width: Number.POSITIVE_INFINITY } },
        ],
      }),
    ).toBe(false)
    expect(isPageSchema(withNode({ events: { click: 42 } }))).toBe(false)
    expect(isPageSchema(withNode({ events: 'click' }))).toBe(false)
    expect(isPageSchema(withNode({ props: { onClick: () => {} } }))).toBe(false)
    expect(isPageSchema(withNode({ props: { ratio: Number.NaN } }))).toBe(false)
    expect(isPageSchema(withNode({ id: '' }))).toBe(false)
    // Duplicate node ids, and a node reusing the page id.
    expect(isPageSchema({ ...base, children: [node, { ...node }] })).toBe(false)
    expect(isPageSchema(withNode({ id: 'page-1' }))).toBe(false)
  })

  it('accepts only JSON-safe prop values', () => {
    expect(isSchemaValue(null)).toBe(true)
    expect(isSchemaValue('text')).toBe(true)
    expect(isSchemaValue(1.5)).toBe(true)
    expect(isSchemaValue({ options: [{ label: 'A', value: 1 }] })).toBe(true)
    expect(isSchemaValue(Object.create(null))).toBe(true)

    // JSON.parse('1e999') yields Infinity, which JSON.stringify would
    // silently persist as null.
    expect(isSchemaValue(JSON.parse('1e999'))).toBe(false)
    expect(isSchemaValue({ ratio: Number.POSITIVE_INFINITY })).toBe(false)
    expect(isSchemaValue([Number.NaN])).toBe(false)
    expect(isSchemaValue(undefined)).toBe(false)
    expect(isSchemaValue(() => {})).toBe(false)
    // Class instances do not survive a JSON round trip as themselves.
    expect(isSchemaValue(new Date(0))).toBe(false)
    expect(isSchemaValue(new Map())).toBe(false)
  })

  it('rejects values that a JSON round trip would silently rewrite', () => {
    // Holes persist as null and extra array properties are dropped, so
    // a sparse or decorated array would reload as a different value
    // than the one the canvas showed.
    expect(isSchemaValue([1, , 3])).toBe(false)
    expect(isSchemaValue({ options: [,] })).toBe(false)
    const decorated: unknown[] = [1, 2]
    Object.assign(decorated, { label: 'x' })
    expect(isSchemaValue(decorated)).toBe(false)
    // A hole masked by an extra property keeps the key count equal to
    // the length, so density must be checked per index.
    const masked: unknown[] = [1, ,]
    Object.assign(masked, { label: 'x' })
    expect(isSchemaValue(masked)).toBe(false)

    // Extra array properties vanish in JSON.stringify even when they
    // are symbol-keyed or non-enumerable, so the enumerable key count
    // alone cannot detect them.
    const symbolDecorated: unknown[] = [1, 2]
    Object.assign(symbolDecorated, { [Symbol('label')]: 'x' })
    expect(isSchemaValue(symbolDecorated)).toBe(false)
    const hiddenDecorated: unknown[] = [1, 2]
    Object.defineProperty(hiddenDecorated, 'label', { value: 'x', enumerable: false })
    expect(isSchemaValue(hiddenDecorated)).toBe(false)

    // Symbol-keyed and non-enumerable entries vanish in JSON.stringify.
    expect(isSchemaValue({ [Symbol('label')]: 'x', value: 1 })).toBe(false)
    const hidden: Record<string, unknown> = { value: 1 }
    Object.defineProperty(hidden, 'label', { value: 'x', enumerable: false })
    expect(isSchemaValue(hidden)).toBe(false)

    // Dense arrays and plain records still pass.
    expect(isSchemaValue([1, [2, null], { label: 'A' }])).toBe(true)
    expect(isSchemaValue([])).toBe(true)
  })

  it('rejects sparse or decorated children arrays', () => {
    // `every` skips holes, so a sparse children array used to pass
    // validation, persist as `[null]`, and then fail validation on
    // reload — losing the whole page. Decorated children likewise
    // lose their extra properties on persist.
    const base = { version: 1, id: 'page-1', name: 'Home' }
    const leaf = { id: 'text-1', type: 'text', value: 'Hi' }

    expect(isPageSchema({ ...base, children: [leaf, ,] })).toBe(false)
    expect(
      isPageSchema({
        ...base,
        children: [{ id: 'card-1', type: 'NCard', props: {}, children: [,] }],
      }),
    ).toBe(false)

    const decorated: unknown[] = [leaf]
    Object.assign(decorated, { label: 'x' })
    expect(isPageSchema({ ...base, children: decorated })).toBe(false)
    const symbolDecorated: unknown[] = [leaf]
    Object.assign(symbolDecorated, { [Symbol('label')]: 'x' })
    expect(isPageSchema({ ...base, children: symbolDecorated })).toBe(false)

    // Dense children at both levels still pass.
    expect(
      isPageSchema({
        ...base,
        children: [{ id: 'card-1', type: 'NCard', props: {}, children: [leaf] }],
      }),
    ).toBe(true)
  })

  it('rejects __proto__ keys in props, nested values, and styles', () => {
    // JSON.parse yields `__proto__` as an own property, but dynamic
    // assignment and exported JS object literals treat it as the
    // prototype setter, so the entry would silently disappear (or
    // swap an object's prototype) instead of round-tripping.
    const base = { version: 1, id: 'page-1', name: 'Home' }
    const node = { id: 'card-1', type: 'NCard', props: {}, children: [] }
    const withNode = (patch: Record<string, unknown>) => ({
      ...base,
      children: [{ ...node, ...patch }],
    })

    expect(isSchemaValue(JSON.parse('{"__proto__":{"polluted":true}}'))).toBe(false)
    expect(isSchemaValue({ options: [JSON.parse('{"__proto__":1}')] })).toBe(false)
    expect(isSchemaValue({ constructor: 'fine', prototype: 'fine' })).toBe(true)

    expect(isPageSchema(withNode({ props: JSON.parse('{"__proto__":{"x":1}}') }))).toBe(false)
    expect(
      isPageSchema(withNode({ props: { options: JSON.parse('{"__proto__":1}') } })),
    ).toBe(false)
    expect(isPageSchema(withNode({ style: JSON.parse('{"__proto__":"red"}') }))).toBe(false)
    expect(
      isPageSchema({
        ...base,
        children: [
          {
            id: 'text-1',
            type: 'text',
            value: 'Hi',
            style: JSON.parse('{"__proto__":"red"}'),
          },
        ],
      }),
    ).toBe(false)
    // Ordinary keys that merely look similar stay accepted.
    expect(isPageSchema(withNode({ props: { proto: 1 }, style: { width: '1px' } }))).toBe(true)
  })

  it('rejects cyclic and excessively nested values instead of overflowing', () => {
    // A guard must answer false, not throw: cyclic props can arrive from
    // plugin/custom editors, and deeply nested JSON parses fine but
    // recursing over it (validation, rendering, export) overflows.
    const cyclic: Record<string, unknown> = { label: 'A' }
    cyclic.self = cyclic
    expect(isSchemaValue(cyclic)).toBe(false)

    const cyclicArray: unknown[] = []
    cyclicArray.push(cyclicArray)
    expect(isSchemaValue(cyclicArray)).toBe(false)

    // Shared (non-cyclic) references are JSON-safe: stringify duplicates
    // them, so they must stay accepted.
    const shared = { label: 'A' }
    expect(isSchemaValue({ left: shared, right: shared })).toBe(true)

    let deepValue: unknown = 1
    for (let level = 0; level < 5000; level += 1) {
      deepValue = [deepValue]
    }
    expect(isSchemaValue(deepValue)).toBe(false)

    let nestedValue: unknown = 1
    for (let level = 0; level < 50; level += 1) {
      nestedValue = [nestedValue]
    }
    expect(isSchemaValue(nestedValue)).toBe(true)
  })

  it('rejects excessively nested node trees instead of overflowing', () => {
    const buildTree = (depth: number) => {
      let node: Record<string, unknown> = { id: 'text-0', type: 'text', value: 'Leaf' }
      for (let level = 1; level <= depth; level += 1) {
        node = {
          id: `card-${level}`,
          type: 'NCard',
          props: {},
          children: [node],
        }
      }
      return { version: 1, id: 'page-1', name: 'Home', children: [node] }
    }

    expect(isPageSchema(buildTree(50))).toBe(true)
    expect(isPageSchema(buildTree(5000))).toBe(false)
  })

  it('deep-clones schema values', () => {
    const source = { nested: { list: [1, 2] } }
    const copy = cloneSchemaValue(source)
    copy.nested.list.push(3)
    expect(source.nested.list).toEqual([1, 2])
  })
})
