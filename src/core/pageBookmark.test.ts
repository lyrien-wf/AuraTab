import { describe, expect, it } from 'vitest';
import type { BookmarkTreeNode } from './chrome';
import {
  bookmarkToLink,
  findBookmarkById,
  findBookmarkByUrl,
  normalizePageUrl,
} from './pageBookmark';

const ROOT_CHILDREN: BookmarkTreeNode[] = [
  {
    id: 'bar',
    title: '收藏夹栏',
    children: [
      { id: 'a', title: 'Example', url: 'https://example.com', parentId: 'bar' },
      {
        id: 'folder',
        title: '工作',
        children: [{ id: 'b', title: 'B', url: 'https://b.example.com', parentId: 'folder' }],
      },
      { id: 'c', title: 'Example with slash', url: 'https://example.com/', parentId: 'bar' },
    ],
  },
];

describe('pageBookmark', () => {
  it('规范化页面 URL：补齐尾部斜杠，非法 URL 原样返回', () => {
    expect(normalizePageUrl('https://example.com')).toBe('https://example.com/');
    expect(normalizePageUrl('not a url')).toBe('not a url');
  });

  it('按 URL 查找书签：忽略尾部斜杠差异，返回首个匹配及父目录', () => {
    const hit = findBookmarkByUrl(ROOT_CHILDREN, 'https://example.com/');
    expect(hit?.node.id).toBe('a');
    expect(hit?.parentId).toBe('bar');

    const nested = findBookmarkByUrl(ROOT_CHILDREN, 'https://b.example.com');
    expect(nested?.node.id).toBe('b');
    expect(nested?.parentId).toBe('folder');
    expect(findBookmarkByUrl(ROOT_CHILDREN, 'https://missing.example.com')).toBeNull();
  });

  it('按 id 查找书签并转换为 LinkNode；文件夹 id 不算书签', () => {
    const found = findBookmarkById(ROOT_CHILDREN, 'b');
    expect(found?.parentId).toBe('folder');
    expect(bookmarkToLink(found!)).toMatchObject({
      id: 'b',
      title: 'B',
      url: 'https://b.example.com',
      parentId: 'folder',
      domain: 'b.example.com',
    });
    expect(findBookmarkById(ROOT_CHILDREN, 'folder')).toBeNull();
  });
});
