/**
 * 当前标签页与书签的匹配：工具栏弹窗用它判断「编辑已有书签」还是「新增书签」。
 * 只做纯数据遍历，不调用 chrome API，便于测试。
 */
import { parseDomain } from './bookmarks';
import type { BookmarkTreeNode } from './chrome';
import type { LinkNode } from './types';

export interface FoundBookmark {
  node: BookmarkTreeNode;
  parentId: string;
}

/** 浏览器会规范化 tab.url；比较书签 URL 时也做同样规范化，避免尾部斜杠导致漏匹配 */
export function normalizePageUrl(raw: string): string {
  try {
    return new URL(raw).href;
  } catch {
    return raw;
  }
}

function walkBookmarks(
  nodes: readonly BookmarkTreeNode[],
  parentId: string,
  match: (node: BookmarkTreeNode) => boolean,
): FoundBookmark | null {
  for (const node of nodes) {
    const nodeParent = node.parentId || parentId;
    if (node.url !== undefined && node.url !== null) {
      if (match(node)) return { node, parentId: nodeParent };
    } else if (node.children) {
      const hit = walkBookmarks(node.children, node.id, match);
      if (hit) return hit;
    }
  }
  return null;
}

/** 按 URL 查找当前页面已有的书签（同一 URL 多个书签时取书签树中最先出现的一个） */
export function findBookmarkByUrl(
  rootChildren: readonly BookmarkTreeNode[],
  url: string,
): FoundBookmark | null {
  const target = normalizePageUrl(url);
  return walkBookmarks(rootChildren, '', (node) => normalizePageUrl(node.url ?? '') === target);
}

export function findBookmarkById(
  rootChildren: readonly BookmarkTreeNode[],
  id: string,
): FoundBookmark | null {
  return walkBookmarks(rootChildren, '', (node) => node.id === id);
}

export function bookmarkToLink(found: FoundBookmark): LinkNode {
  const url = found.node.url ?? '';
  return {
    id: found.node.id,
    title: found.node.title || url,
    url,
    parentId: found.parentId,
    domain: parseDomain(url),
    dateAdded: found.node.dateAdded,
  };
}
