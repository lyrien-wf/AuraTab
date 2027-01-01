/**
 * chrome API 适配层：扩展环境透传 chrome.*；
 * 开发预览与测试环境降级为演示数据 / 内存存储；生产环境缺少 API 时显式抛错。
 */
import { BOOKMARKS_DIRTY } from './types';

/** chrome.bookmarks.BookmarkTreeNode 的最小结构镜像（避免非扩展环境依赖类型） */
export interface BookmarkTreeNode {
  id: string;
  parentId?: string;
  title: string;
  url?: string;
  index?: number;
  dateAdded?: number;
  children?: BookmarkTreeNode[];
}

type StorageArea = 'local' | 'sync';

function chromeGlobal(): typeof chrome | undefined {
  return typeof globalThis !== 'undefined' ? (globalThis as { chrome?: typeof chrome }).chrome : undefined;
}

function hasBookmarks(): boolean {
  const c = chromeGlobal();
  return !!c?.bookmarks?.getTree;
}

export function hasStorage(): boolean {
  const c = chromeGlobal();
  return !!c?.storage?.local && !!c?.storage?.sync;
}

/* ---------------------------------- 书签 ---------------------------------- */

/** 开发用演示书签树（仅在非扩展环境使用） */
const DEMO_TREE: BookmarkTreeNode[] = [
  {
    id: '0',
    title: '',
    children: [
      {
        id: '1',
        title: '收藏夹栏',
        children: [
          {
            id: '11',
            title: 'nas',
            children: [
              { id: '1101', title: 'NAS 管理面板', url: 'https://nas.example.com/admin', dateAdded: 1700000000000 },
              {
                id: '111',
                title: '本地',
                children: [
                  { id: '1111', title: '局域网影音', url: 'https://192.168.1.10:8096', dateAdded: 1700000001000 },
                  { id: '1112', title: '下载机', url: 'https://192.168.1.10:9091', dateAdded: 1700000002000 },
                ],
              },
              {
                id: '112',
                title: 'hk',
                children: [
                  { id: '1121', title: 'HK 节点监控', url: 'https://hk.example.com/status', dateAdded: 1700000003000 },
                ],
              },
            ],
          },
          {
            id: '12',
            title: 'AI',
            children: [
              { id: '1201', title: 'Claude', url: 'https://claude.ai', dateAdded: 1700000004000 },
              { id: '1202', title: 'Anthropic Docs', url: 'https://docs.anthropic.com', dateAdded: 1700000005000 },
              { id: '1203', title: 'Hugging Face', url: 'https://huggingface.co', dateAdded: 1700000006000 },
            ],
          },
          {
            id: '13',
            title: '邮件',
            children: [
              { id: '1301', title: 'Gmail', url: 'https://mail.google.com', dateAdded: 1700000007000 },
              { id: '1302', title: 'Outlook', url: 'https://outlook.live.com', dateAdded: 1700000008000 },
            ],
          },
          {
            id: '14',
            title: '交流版',
            children: [
              { id: '1401', title: 'V2EX', url: 'https://www.v2ex.com', dateAdded: 1700000009000 },
              { id: '1402', title: 'Hacker News', url: 'https://news.ycombinator.com', dateAdded: 1700000010000 },
              { id: '1403', title: 'Reddit', url: 'https://www.reddit.com', dateAdded: 1700000011000 },
            ],
          },
          { id: '15', title: 'GitHub', url: 'https://github.com', dateAdded: 1700000012000 },
          { id: '16', title: '空文件夹示例', children: [] },
        ],
      },
      {
        id: '2',
        title: '其他收藏夹',
        children: [{ id: '21', title: 'MDN Web Docs', url: 'https://developer.mozilla.org', dateAdded: 1700000013000 }],
      },
      { id: '3', title: '移动收藏夹', children: [] },
    ],
  },
];

export async function getTree(): Promise<BookmarkTreeNode[]> {
  if (hasBookmarks()) {
    const c = chromeGlobal()!;
    return (await c.bookmarks.getTree()) as unknown as BookmarkTreeNode[];
  }
  // 演示数据仅用于开发预览；生产环境缺少书签 API 属于真实故障，显式抛错交给 BootError
  if (import.meta.env.DEV) return DEMO_TREE;
  throw new Error('chrome.bookmarks API 不可用：请通过浏览器「加载解压缩的扩展」方式使用 AuraTab');
}

function findNodeInTree(nodes: BookmarkTreeNode[], id: string): BookmarkTreeNode | undefined {
  for (const node of nodes) {
    if (node.id === id) return node;
    if (node.children) {
      const hit = findNodeInTree(node.children, id);
      if (hit) return hit;
    }
  }
  return undefined;
}

function findParentInTree(nodes: BookmarkTreeNode[], id: string): BookmarkTreeNode | undefined {
  for (const node of nodes) {
    if (node.children?.some((child) => child.id === id)) return node;
    const hit = findParentInTree(node.children ?? [], id);
    if (hit) return hit;
  }
  return undefined;
}

/**
 * 读取某目录的真实子节点顺序（含子文件夹），排序时用于换算 move 的 index。
 * 真实扩展环境走 getChildren；只有 getTree 的降级环境（测试 / 旧实现）从树里查。
 */
export async function getBookmarkChildren(id: string): Promise<BookmarkTreeNode[]> {
  const c = chromeGlobal();
  if (c?.bookmarks?.getChildren) {
    return (await c.bookmarks.getChildren(id)) as unknown as BookmarkTreeNode[];
  }
  if (c?.bookmarks?.getTree) {
    const tree = (await c.bookmarks.getTree()) as unknown as BookmarkTreeNode[];
    return findNodeInTree(tree, id)?.children ?? [];
  }
  if (import.meta.env.DEV) return findNodeInTree(DEMO_TREE, id)?.children ?? [];
  throw new Error('chrome.bookmarks API 不可用：请通过浏览器「加载解压缩的扩展」方式使用 AuraTab');
}

/**
 * 把书签移动到同一父目录内的新位置（真正写回浏览器书签）。
 * destination.index 的语义与换算见 core/reorder.ts。
 */
export async function moveBookmark(
  id: string,
  destination: { parentId: string; index?: number },
): Promise<void> {
  const c = chromeGlobal();
  if (c?.bookmarks?.move) {
    await c.bookmarks.move(id, destination);
    return;
  }
  // 开发预览（无扩展 API）：在演示树上模拟 Chromium 的同父级移动语义
  if (import.meta.env.DEV && !c?.bookmarks?.getTree) {
    const sourceParent = findParentInTree(DEMO_TREE, id);
    const targetParent = findNodeInTree(DEMO_TREE, destination.parentId);
    if (!sourceParent?.children) throw new Error('演示书签树中找不到要移动的书签');
    if (!targetParent?.children) throw new Error('演示书签树中找不到目标目录');
    const from = sourceParent.children.findIndex((node) => node.id === id);
    if (from < 0) throw new Error('演示书签树中找不到要移动的书签');
    const [node] = sourceParent.children.splice(from, 1);
    if (!node) throw new Error('演示书签树中找不到要移动的书签');

    let insertAt = destination.index ?? targetParent.children.length;
    // 同父级下 Chromium 的 index 以「移动前完整 children」为基准，向下移动要先减一
    if (sourceParent === targetParent && destination.index !== undefined && insertAt > from) insertAt -= 1;
    insertAt = Math.min(Math.max(insertAt, 0), targetParent.children.length);
    targetParent.children.splice(insertAt, 0, node);
    node.parentId = targetParent.id;
    return;
  }
  throw new Error('chrome.bookmarks.move API 不可用：请通过浏览器「加载解压缩的扩展」方式使用 AuraTab');
}

export interface BookmarkChanges {
  title?: string;
  url?: string;
}

/** 更新书签名称 / URL（真正写回浏览器收藏夹） */
export async function updateBookmark(id: string, changes: BookmarkChanges): Promise<void> {
  const c = chromeGlobal();
  if (c?.bookmarks?.update) {
    await c.bookmarks.update(id, changes);
    return;
  }
  // 开发预览（无扩展 API）：在演示树上修改，便于直接验证弹窗保存后的效果
  if (import.meta.env.DEV && !c?.bookmarks?.getTree) {
    const node = findNodeInTree(DEMO_TREE, id);
    if (!node) throw new Error('演示书签树中找不到要编辑的书签');
    if (changes.title !== undefined) node.title = changes.title;
    if (changes.url !== undefined) node.url = changes.url;
    return;
  }
  throw new Error('chrome.bookmarks.update API 不可用：请通过浏览器「加载解压缩的扩展」方式使用 AuraTab');
}

let demoFolderSeq = 0;
let demoBookmarkSeq = 0;

/** 在目标目录下新建文件夹（编辑弹窗的「新建文件夹」使用），返回新建的节点 */
export async function createBookmarkFolder(parentId: string, title: string): Promise<BookmarkTreeNode> {
  const c = chromeGlobal();
  if (c?.bookmarks?.create) {
    const created = await c.bookmarks.create({ parentId, title });
    return created as unknown as BookmarkTreeNode;
  }
  // 开发预览（无扩展 API）：在演示树上追加空文件夹
  if (import.meta.env.DEV && !c?.bookmarks?.getTree) {
    const parent = findNodeInTree(DEMO_TREE, parentId);
    if (!parent?.children) throw new Error('演示书签树中找不到目标目录');
    demoFolderSeq += 1;
    const created: BookmarkTreeNode = {
      id: `demo-folder-${demoFolderSeq}`,
      parentId,
      title,
      children: [],
    };
    parent.children.push(created);
    return created;
  }
  throw new Error('chrome.bookmarks.create API 不可用：请通过浏览器「加载解压缩的扩展」方式使用 AuraTab');
}

/**
 * 重新创建书签（删除撤回用）。
 * 可按 index 插回原目录的原位置；浏览器会分配新 id，但名称、URL 与顺序保持一致。
 */
export async function createBookmark(details: {
  parentId: string;
  title: string;
  url: string;
  index?: number;
}): Promise<BookmarkTreeNode> {
  const c = chromeGlobal();
  if (c?.bookmarks?.create) {
    const payload =
      details.index === undefined
        ? { parentId: details.parentId, title: details.title, url: details.url }
        : { parentId: details.parentId, title: details.title, url: details.url, index: details.index };
    const created = await c.bookmarks.create(payload);
    return created as unknown as BookmarkTreeNode;
  }
  // 开发预览（无扩展 API）：按原 index 插回演示树
  if (import.meta.env.DEV && !c?.bookmarks?.getTree) {
    const parent = findNodeInTree(DEMO_TREE, details.parentId);
    if (!parent?.children) throw new Error('演示书签树中找不到目标目录');
    demoBookmarkSeq += 1;
    const created: BookmarkTreeNode = {
      id: `demo-bookmark-${demoBookmarkSeq}`,
      parentId: details.parentId,
      title: details.title,
      url: details.url,
      dateAdded: Date.now(),
    };
    const insertAt = Math.min(Math.max(details.index ?? parent.children.length, 0), parent.children.length);
    parent.children.splice(insertAt, 0, created);
    return created;
  }
  throw new Error('chrome.bookmarks.create API 不可用：请通过浏览器「加载解压缩的扩展」方式使用 AuraTab');
}

/** 删除书签（真正从浏览器收藏夹移除；书签同步由浏览器自身处理） */
export async function removeBookmark(id: string): Promise<void> {
  const c = chromeGlobal();
  if (c?.bookmarks?.remove) {
    await c.bookmarks.remove(id);
    return;
  }
  // 开发预览（无扩展 API）：从演示树上移除
  if (import.meta.env.DEV && !c?.bookmarks?.getTree) {
    const parent = findParentInTree(DEMO_TREE, id);
    const from = parent?.children?.findIndex((node) => node.id === id) ?? -1;
    if (!parent?.children || from < 0) throw new Error('演示书签树中找不到要删除的书签');
    parent.children.splice(from, 1);
    return;
  }
  throw new Error('chrome.bookmarks.remove API 不可用：请通过浏览器「加载解压缩的扩展」方式使用 AuraTab');
}

/* ---------------------------------- 存储 ---------------------------------- */

const memoryStore: Record<StorageArea, Map<string, unknown>> = {
  local: new Map(),
  sync: new Map(),
};

export async function storageGet<T>(area: StorageArea, key: string): Promise<T | undefined> {
  if (hasStorage()) {
    const res = await chromeGlobal()!.storage[area].get(key);
    return res?.[key] as T | undefined;
  }
  return memoryStore[area].get(key) as T | undefined;
}

export async function storageSet(area: StorageArea, key: string, value: unknown): Promise<void> {
  if (hasStorage()) {
    await chromeGlobal()!.storage[area].set({ [key]: value });
    return;
  }
  memoryStore[area].set(key, value);
}

/** 删除存储键（v1→v2 迁移清理用） */
export async function storageRemove(area: StorageArea, key: string): Promise<void> {
  if (hasStorage()) {
    await chromeGlobal()!.storage[area].remove(key);
    return;
  }
  memoryStore[area].delete(key);
}

/** 测试辅助：清空内存降级存储 */
export function resetMemoryStore(): void {
  memoryStore.local.clear();
  memoryStore.sync.clear();
}

/* ---------------------------------- 消息 ---------------------------------- */

/** 订阅后台广播的 BOOKMARKS_DIRTY 事件，返回取消订阅函数 */
export function onBookmarksDirty(cb: () => void): () => void {
  const c = chromeGlobal();
  if (!c?.runtime?.onMessage) return () => {};
  const listener = (msg: unknown) => {
    if (msg && typeof msg === 'object' && (msg as { type?: string }).type === BOOKMARKS_DIRTY) cb();
  };
  c.runtime.onMessage.addListener(listener);
  return () => c.runtime.onMessage.removeListener(listener);
}

/* ---------------------------------- 杂项 ---------------------------------- */

function runtimeGetURL(path: string): string | null {
  const c = chromeGlobal();
  return c?.runtime?.getURL ? c.runtime.getURL(path) : null;
}

export function openOptionsPage(): void {
  const c = chromeGlobal();
  if (c?.runtime?.openOptionsPage) {
    c.runtime.openOptionsPage();
    return;
  }
  globalThis.open?.('/options.html', '_blank');
}

export function openNewTab(url: string): void {
  const c = chromeGlobal();
  if (c?.tabs?.create) {
    c.tabs.create({ url });
    return;
  }
  globalThis.open?.(url, '_blank');
}

export interface ActiveTabInfo {
  id?: number;
  windowId?: number;
  url?: string;
  title?: string;
}

/** 读取当前窗口的活动标签页；url / title 依赖 activeTab 权限（用户点击扩展图标时临时授予） */
export async function getActiveTabInfo(): Promise<ActiveTabInfo | null> {
  const c = chromeGlobal();
  if (!c?.tabs?.query) return null;
  const tabs = await c.tabs.query({ active: true, currentWindow: true });
  const tab = tabs[0];
  if (!tab) return null;
  return {
    id: tab.id,
    windowId: tab.windowId,
    url: tab.url ?? tab.pendingUrl,
    title: tab.title,
  };
}

export type BookmarkEditorLaunch =
  | { mode: 'edit'; bookmarkId: string }
  | { mode: 'add'; title: string; url: string };

const EDITOR_WINDOW_WIDTH = 620;
const EDITOR_WINDOW_HEIGHT = 720;

/**
 * 打开独立的书签编辑小窗口（type=popup），不在 320px 的工具栏弹窗里硬塞表单。
 * 尽量以当前浏览器窗口为中心；取不到窗口位置时交给浏览器自然摆放。
 */
export async function openBookmarkEditorWindow(launch: BookmarkEditorLaunch): Promise<void> {
  const base = runtimeGetURL('/editor.html');
  if (!base) throw new Error('无法定位书签编辑页面');
  const params = new URLSearchParams();
  params.set('mode', launch.mode);
  if (launch.mode === 'edit') {
    params.set('bookmarkId', launch.bookmarkId);
  } else {
    params.set('title', launch.title);
    params.set('url', launch.url);
  }
  const target = `${base}?${params.toString()}`;
  const c = chromeGlobal();
  if (c?.windows?.create) {
    const placement: Pick<chrome.windows.CreateData, 'left' | 'top'> = {};
    try {
      const current = await c.windows.getLastFocused?.();
      const { left, top, width, height } = current ?? {};
      if (
        typeof left === 'number' &&
        typeof top === 'number' &&
        typeof width === 'number' &&
        typeof height === 'number'
      ) {
        placement.left = Math.max(0, Math.round(left + (width - EDITOR_WINDOW_WIDTH) / 2));
        placement.top = Math.max(0, Math.round(top + (height - EDITOR_WINDOW_HEIGHT) / 2));
      }
    } catch {
      // 取不到当前窗口位置时按浏览器默认位置打开
    }
    await c.windows.create({
      url: target,
      type: 'popup',
      width: EDITOR_WINDOW_WIDTH,
      height: EDITOR_WINDOW_HEIGHT,
      focused: true,
      ...placement,
    });
    return;
  }
  const opened = globalThis.open?.(
    target,
    '_blank',
    `popup=yes,width=${EDITOR_WINDOW_WIDTH},height=${EDITOR_WINDOW_HEIGHT}`,
  );
  if (!opened) throw new Error('无法打开书签编辑窗口，请检查浏览器是否拦截了弹出窗口');
}

/** 站点图标：MV3 下通过扩展自身 _favicon 端点读取本地缓存图标，不请求第三方服务 */
export function faviconUrl(pageUrl: string, size = 32): string | null {
  const base = runtimeGetURL('/_favicon/');
  if (!base || !pageUrl) return null;
  return `${base}?pageUrl=${encodeURIComponent(pageUrl)}&size=${size}`;
}
