/**
 * 同目录内书签拖拽排序的纯函数。
 *
 * 注意 chrome.bookmarks.move 在同父级下对 index 的语义（Chromium BookmarkModel::Move）：
 * - 传入的 index 等于「移动前完整 children 列表里的插入位置」；
 * - 向下移动（index > oldIndex）时 Chromium 会先 index--，再在移除后的列表里插入；
 * - index === oldIndex 或 oldIndex + 1 都视为原地不动。
 *
 * 所以「移除被拖书签后的列表」里算出的最终位置 finalIndex，向下移动时要传 finalIndex + 1，
 * 向上移动直接传 finalIndex。子文件夹也在完整 children 里，必须按真实列表换算，
 * 不能直接用右侧卡片数组的下标。
 */
import type { LinkNode } from './types';

export type DropPosition = 'before' | 'after';

/**
 * 把 draggedId 移到 targetId 的前 / 后，返回新数组。
 * 顺序没有变化（拖到原位）或输入无效时返回 null，调用方据此跳过写回。
 */
export function reorderLinks(
  links: readonly LinkNode[],
  draggedId: string,
  targetId: string,
  position: DropPosition,
): LinkNode[] | null {
  if (draggedId === targetId) return null;
  const fromIndex = links.findIndex((link) => link.id === draggedId);
  if (fromIndex < 0 || !links.some((link) => link.id === targetId)) return null;

  const next = links.slice();
  const [moved] = next.splice(fromIndex, 1);
  const targetIndex = next.findIndex((link) => link.id === targetId);
  next.splice(position === 'before' ? targetIndex : targetIndex + 1, 0, moved);

  if (next.every((link, index) => link.id === links[index].id)) return null;
  return next;
}

/**
 * 计算 chrome.bookmarks.move 所需的 index。
 *
 * children 是浏览器返回的该目录「完整子节点」（含子文件夹），只使用 id。
 * 返回 null 表示无需移动 / 节点已不存在。
 * 调用前应先用 reorderLinks 判断 UI 顺序是否真的变化：即使 UI 顺序不变，
 * 这里也可能因为隐藏子文件夹的位置而算出实质移动，那种情况不应触发。
 */
export function bookmarkMoveIndex(
  children: readonly { id: string }[],
  draggedId: string,
  targetId: string,
  position: DropPosition,
): number | null {
  if (draggedId === targetId) return null;
  const oldIndex = children.findIndex((child) => child.id === draggedId);
  if (oldIndex < 0) return null;

  const remaining = children.filter((child) => child.id !== draggedId);
  const targetIndex = remaining.findIndex((child) => child.id === targetId);
  if (targetIndex < 0) return null;

  // 在「移除被拖节点后」的列表里的插入位置 = 移动完成后的最终下标
  const finalIndex = position === 'before' ? targetIndex : targetIndex + 1;
  if (finalIndex === oldIndex) return null;

  return finalIndex > oldIndex ? finalIndex + 1 : finalIndex;
}
