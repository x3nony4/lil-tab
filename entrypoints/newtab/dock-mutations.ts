import type { DockItem, DockItemInput } from './dock'

import { DOCK_ITEM_LIMIT } from './dock'

export type DockItemsUpdate
  = | DockItem[]
    | 'limit'
    | undefined

export function appendDockItem(
  items: readonly DockItem[],
  input: DockItemInput,
  createId: () => string,
): DockItemsUpdate {
  if (items.length >= DOCK_ITEM_LIMIT) {
    return 'limit'
  }

  return [
    ...items,
    {
      id: createUniqueDockItemId(items, createId),
      ...input,
    },
  ]
}

export function replaceDockItem(
  items: readonly DockItem[],
  itemId: string,
  input: DockItemInput,
): DockItemsUpdate {
  if (!items.some(item => item.id === itemId)) {
    return undefined
  }

  return items.map(item => item.id === itemId
    ? {
        ...item,
        ...input,
      }
    : item)
}

export function removeDockItem(
  items: readonly DockItem[],
  itemId: string,
): DockItemsUpdate {
  return items.some(item => item.id === itemId)
    ? items.filter(item => item.id !== itemId)
    : undefined
}

export function moveDockItem(
  items: readonly DockItem[],
  itemId: string,
  targetIndex: number,
): DockItemsUpdate {
  const sourceIndex = items.findIndex(item => item.id === itemId)
  if (
    sourceIndex < 0
    || targetIndex < 0
    || targetIndex >= items.length
    || sourceIndex === targetIndex
  ) {
    return undefined
  }

  const reordered = [...items]
  const [moved] = reordered.splice(sourceIndex, 1)
  if (!moved) {
    return undefined
  }
  reordered.splice(targetIndex, 0, moved)
  return reordered
}

function createUniqueDockItemId(
  items: readonly DockItem[],
  createId: () => string,
): string {
  const baseId = createId()
  let id = baseId
  let suffix = 2

  while (items.some(item => item.id === id)) {
    id = `${baseId}-${suffix}`
    suffix += 1
  }

  return id
}
