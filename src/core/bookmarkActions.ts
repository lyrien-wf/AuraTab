/**
 * 把编辑计划写回浏览器书签：只提交发生变化的字段，成功后浏览器书签管理器与同步都会生效。
 */
import { moveBookmark, updateBookmark } from './chrome';
import type { BookmarkChanges } from './chrome';
import type { BookmarkEditPlan } from './bookmarkEdit';

/**
 * 返回是否真正调用了写 API；没有变化时直接返回 false。
 * 更新与移动不是一个事务：若移动失败，之前的更新可能已在浏览器生效，调用方应重新读取书签树。
 */
export async function saveBookmarkEdit(
  bookmarkId: string,
  plan: Pick<BookmarkEditPlan, 'title' | 'url' | 'moveToParentId'>,
): Promise<boolean> {
  let wrote = false;
  const changes: BookmarkChanges = {};
  if (plan.title !== undefined) changes.title = plan.title;
  if (plan.url !== undefined) changes.url = plan.url;
  if (Object.keys(changes).length > 0) {
    await updateBookmark(bookmarkId, changes);
    wrote = true;
  }
  if (plan.moveToParentId) {
    await moveBookmark(bookmarkId, { parentId: plan.moveToParentId });
    wrote = true;
  }
  return wrote;
}
