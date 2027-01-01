/**
 * 编辑书签的纯函数：文件夹选择树与编辑计划的校验 / 差异计算。
 *
 * 不直接调用 chrome API，便于测试；真正写回浏览器由 bookmarkActions.ts 完成。
 */
import type { BookmarkTreeNode } from './chrome';
import type { LinkNode } from './types';
import { isSafeUrl } from './url';

/** 编辑弹窗里的文件夹选项（只含目录，不含书签） */
export interface BookmarkFolderOption {
  id: string;
  title: string;
  parentId?: string;
  children: BookmarkFolderOption[];
  /** 顶层第一个根目录（Chromium 通常为收藏夹栏 / 书签栏），用于星标图标 */
  favorites: boolean;
}

export interface BookmarkEditDraft {
  title: string;
  url: string;
  parentId: string;
}

export interface BookmarkEditErrors {
  title?: string;
  url?: string;
  folder?: string;
}

/** 只包含真正发生变化的字段；没有变化的字段不提交给浏览器 */
export interface BookmarkEditPlan {
  errors: BookmarkEditErrors;
  title?: string;
  url?: string;
  moveToParentId?: string;
}

function isFolderNode(node: BookmarkTreeNode): boolean {
  return node.url === undefined || node.url === null;
}

function toFolderOption(
  node: BookmarkTreeNode,
  parentId: string | undefined,
): BookmarkFolderOption {
  return {
    id: node.id,
    title: node.title || '未命名文件夹',
    parentId,
    favorites: false,
    children: (node.children ?? []).filter(isFolderNode).map((child) => toFolderOption(child, node.id)),
  };
}

/**
 * 把浏览器书签根节点的 children 转成编辑弹窗里的目录树。
 * 保留所有根（不受主页「勾选根目录」设置限制），因为浏览器原生编辑也能移动到任意根。
 */
export function buildFolderOptions(rootChildren: readonly BookmarkTreeNode[]): BookmarkFolderOption[] {
  return rootChildren
    .filter(isFolderNode)
    .map((node, index) => ({ ...toFolderOption(node, undefined), favorites: index === 0 }));
}

/** 返回从根到目标目录的路径；找不到返回 null */
export function findFolderPath(
  roots: readonly BookmarkFolderOption[],
  folderId: string,
): BookmarkFolderOption[] | null {
  for (const root of roots) {
    if (root.id === folderId) return [root];
    const childPath = findFolderPath(root.children, folderId);
    if (childPath) return [root, ...childPath];
  }
  return null;
}

/** 新增书签的默认目标文件夹：优先设置中的默认目录，否则第一个根目录 */
export function pickDefaultFolderId(
  folders: readonly BookmarkFolderOption[],
  preferredId?: string,
): string | null {
  if (preferredId && findFolderPath(folders, preferredId)) return preferredId;
  return folders[0]?.id ?? null;
}

/**
 * 校验草稿并生成最小写入计划。
 *
 * 被现有安全策略拦截的 URL 保持不变时允许保存（只改名称 / 位置），
 * 但若修改了 URL，则必须改为当前设置允许的协议；这样不会新引入可执行伪协议。
 */
export function planBookmarkEdit(
  original: Pick<LinkNode, 'title' | 'url' | 'parentId'>,
  draft: BookmarkEditDraft,
  allowFileUrls: boolean,
): BookmarkEditPlan {
  const errors: BookmarkEditErrors = {};
  const title = draft.title.trim();
  const url = draft.url.trim();
  const parentId = draft.parentId.trim();

  if (!title) errors.title = '请输入名称';
  if (!url) {
    errors.url = '请输入 URL';
  } else if (!isSafeUrl(url, allowFileUrls) && url !== original.url.trim()) {
    errors.url = allowFileUrls
      ? '请输入有效链接（支持 http://、https://、ftp:// 或 file://）'
      : '请输入有效链接（支持 http://、https://、ftp://）';
  }
  if (!parentId) errors.folder = '请选择文件夹';

  const plan: BookmarkEditPlan = { errors };
  if (errors.title || errors.url || errors.folder) return plan;

  if (title !== original.title) plan.title = title;
  if (url !== original.url.trim()) plan.url = url;
  if (parentId !== original.parentId) plan.moveToParentId = parentId;
  return plan;
}
