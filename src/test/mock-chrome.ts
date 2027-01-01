/**
 * 单元测试用 chrome API mock（chrome.bookmarks / chrome.storage）。
 * 只在需要 chrome 环境的测试里安装；纯函数（buildModel/searchLinks 等）无需 mock。
 */
import type { BookmarkTreeNode } from '../core/chrome';

interface MockOptions {
  tree?: BookmarkTreeNode[];
  syncData?: Record<string, unknown>;
  localData?: Record<string, unknown>;
  /** 当前活动标签页；不传时 tabs.query 返回空数组 */
  activeTab?: { id?: number; windowId?: number; url?: string; title?: string };
  /** chrome.windows.getLastFocused 返回的窗口位置（用于校验小窗口居中） */
  windowBounds?: { left: number; top: number; width: number; height: number };
}

type StorageChange = { newValue?: unknown; oldValue?: unknown };
type ChangeListener = (changes: Record<string, StorageChange>, areaName: string) => void;
type BookmarkChange = { title?: string; url?: string };
type BookmarkDestination = { parentId?: string; index?: number };
export interface BookmarkCreateCall {
  parentId: string;
  title: string;
  url?: string;
  index?: number;
}

export interface BookmarkCalls {
  update: Array<{ id: string; changes: BookmarkChange }>;
  move: Array<{ id: string; destination: BookmarkDestination }>;
  create: BookmarkCreateCall[];
  remove: string[];
}

export interface OpenedWindowCall {
  url?: string | string[];
  type?: string;
  width?: number;
  height?: number;
  left?: number;
  top?: number;
  focused?: boolean;
}

export interface ChromeMock {
  store: { local: Map<string, unknown>; sync: Map<string, unknown> };
  listeners: ChangeListener[];
  bookmarkCalls: BookmarkCalls;
  openedWindows: OpenedWindowCall[];
  fireStorageChange(area: 'local' | 'sync', changes: Record<string, StorageChange>): void;
  uninstall(): void;
}

function findNode(nodes: BookmarkTreeNode[], id: string): BookmarkTreeNode | undefined {
  for (const node of nodes) {
    if (node.id === id) return node;
    const hit = findNode(node.children ?? [], id);
    if (hit) return hit;
  }
  return undefined;
}

function findParent(nodes: BookmarkTreeNode[], id: string): BookmarkTreeNode | undefined {
  for (const node of nodes) {
    if (node.children?.some((child) => child.id === id)) return node;
    const hit = findParent(node.children ?? [], id);
    if (hit) return hit;
  }
  return undefined;
}

export function installChromeMock(opts: MockOptions = {}): ChromeMock {
  const local = new Map<string, unknown>(Object.entries(opts.localData ?? {}));
  const sync = new Map<string, unknown>(Object.entries(opts.syncData ?? {}));
  const listeners: ChangeListener[] = [];
  const tree = structuredClone(opts.tree ?? []);
  const bookmarkCalls: BookmarkCalls = { update: [], move: [], create: [], remove: [] };
  const openedWindows: OpenedWindowCall[] = [];
  let createdSeq = 0;

  const makeArea = (store: Map<string, unknown>) => ({
    get: async (key: string) => (store.has(key) ? { [key]: store.get(key) } : {}),
    set: async (items: Record<string, unknown>) => {
      for (const [k, v] of Object.entries(items)) store.set(k, v);
    },
    remove: async (key: string) => {
      store.delete(key);
    },
  });

  const mock = {
    bookmarks: {
      getTree: async () => structuredClone(tree),
      update: async (id: string, changes: BookmarkChange) => {
        bookmarkCalls.update.push({ id, changes });
        const node = findNode(tree, id);
        if (!node) throw new Error(`无法更新不存在的书签 ${id}`);
        if (changes.title !== undefined) node.title = changes.title;
        if (changes.url !== undefined) node.url = changes.url;
        return structuredClone(node);
      },
      move: async (id: string, destination: BookmarkDestination) => {
        bookmarkCalls.move.push({ id, destination });
        const source = findParent(tree, id);
        if (!source?.children) throw new Error(`找不到书签 ${id} 的父目录`);
        const target = destination.parentId ? findNode(tree, destination.parentId) : source;
        if (!target?.children) throw new Error('找不到目标目录');
        const from = source.children.findIndex((node) => node.id === id);
        if (from < 0) throw new Error(`找不到要移动的书签 ${id}`);
        const [node] = source.children.splice(from, 1);
        if (!node) throw new Error(`找不到要移动的书签 ${id}`);
        let insertAt = destination.index ?? target.children.length;
        if (source === target && destination.index !== undefined && insertAt > from) insertAt -= 1;
        target.children.splice(Math.min(Math.max(insertAt, 0), target.children.length), 0, node);
        node.parentId = target.id;
        return node;
      },
      create: async ({
        parentId,
        title,
        url,
        index,
      }: {
        parentId: string;
        title: string;
        url?: string;
        index?: number;
      }) => {
        const call: BookmarkCreateCall = { parentId, title };
        if (url !== undefined) call.url = url;
        if (index !== undefined) call.index = index;
        bookmarkCalls.create.push(call);
        const parent = findNode(tree, parentId);
        if (!parent?.children) throw new Error('找不到目标目录');
        createdSeq += 1;
        const created: BookmarkTreeNode =
          url === undefined
            ? { id: `created-${createdSeq}`, parentId, title, children: [] }
            : { id: `created-${createdSeq}`, parentId, title, url };
        const insertAt = Math.min(Math.max(index ?? parent.children.length, 0), parent.children.length);
        parent.children.splice(insertAt, 0, created);
        return structuredClone(created);
      },
      remove: async (id: string) => {
        bookmarkCalls.remove.push(id);
        const parent = findParent(tree, id);
        const from = parent?.children?.findIndex((node) => node.id === id) ?? -1;
        if (!parent?.children || from < 0) throw new Error(`无法删除不存在的书签 ${id}`);
        parent.children.splice(from, 1);
      },
    },
    storage: {
      local: makeArea(local),
      sync: makeArea(sync),
      onChanged: {
        addListener: (l: ChangeListener) => listeners.push(l),
        removeListener: (l: ChangeListener) => {
          const i = listeners.indexOf(l);
          if (i >= 0) listeners.splice(i, 1);
        },
      },
    },
    runtime: {
      getURL: (path: string) => `chrome-extension://mock${path}`,
      sendMessage: () => {},
      onMessage: { addListener: () => {}, removeListener: () => {} },
    },
    tabs: {
      query: async () =>
        opts.activeTab
          ? [
              {
                id: opts.activeTab.id ?? 1,
                windowId: opts.activeTab.windowId ?? 1,
                url: opts.activeTab.url,
                title: opts.activeTab.title,
              },
            ]
          : [],
    },
    windows: {
      getLastFocused: async () => opts.windowBounds,
      create: async (data: OpenedWindowCall) => {
        openedWindows.push(data);
        return { id: openedWindows.length, ...data };
      },
    },
  };

  (globalThis as Record<string, unknown>).chrome = mock;

  return {
    store: { local, sync },
    listeners,
    bookmarkCalls,
    openedWindows,
    fireStorageChange(area, changes) {
      for (const l of [...listeners]) l(changes, area);
    },
    uninstall() {
      delete (globalThis as Record<string, unknown>).chrome;
    },
  };
}
