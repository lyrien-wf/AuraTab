import { afterEach, describe, expect, it } from 'vitest';
import { installChromeMock, type ChromeMock } from '../test/mock-chrome';
import { saveBookmarkEdit } from './bookmarkActions';
import type { BookmarkTreeNode } from './chrome';

const TREE: BookmarkTreeNode[] = [
  {
    id: '0',
    title: '',
    children: [
      {
        id: 'bar',
        title: '收藏夹栏',
        children: [
          { id: 'bookmark', title: '必应', url: 'https://www.bing.com', parentId: 'bar' },
          { id: 'target', title: '目标目录', children: [], parentId: 'bar' },
        ],
      },
    ],
  },
];

let mock: ChromeMock | null = null;

afterEach(() => {
  mock?.uninstall();
  mock = null;
});

describe('saveBookmarkEdit', () => {
  it('名称、URL 和文件夹都变化时分别调用 update 与 move，并返回已写入', async () => {
    mock = installChromeMock({ tree: TREE });
    const wrote = await saveBookmarkEdit('bookmark', {
      title: '必应搜索',
      url: 'https://cn.bing.com',
      moveToParentId: 'target',
    });
    expect(wrote).toBe(true);
    expect(mock.bookmarkCalls.update).toEqual([
      { id: 'bookmark', changes: { title: '必应搜索', url: 'https://cn.bing.com' } },
    ]);
    expect(mock.bookmarkCalls.move).toEqual([{ id: 'bookmark', destination: { parentId: 'target' } }]);
    const tree = await globalThis.chrome.bookmarks.getTree();
    const target = tree[0].children![0].children!.find((n) => n.id === 'target')!;
    const moved = target.children!.find((n) => n.id === 'bookmark')!;
    expect(moved).toMatchObject({ title: '必应搜索', url: 'https://cn.bing.com', parentId: 'target' });
  });

  it('仅改名称时不会提交 URL，不调用 move', async () => {
    mock = installChromeMock({ tree: TREE });
    await saveBookmarkEdit('bookmark', { title: '新名称' });
    expect(mock.bookmarkCalls.update).toEqual([{ id: 'bookmark', changes: { title: '新名称' } }]);
    expect(mock.bookmarkCalls.move).toEqual([]);
  });

  it('仅移动文件夹时不调用 update', async () => {
    mock = installChromeMock({ tree: TREE });
    await saveBookmarkEdit('bookmark', { moveToParentId: 'target' });
    expect(mock.bookmarkCalls.update).toEqual([]);
    expect(mock.bookmarkCalls.move).toEqual([{ id: 'bookmark', destination: { parentId: 'target' } }]);
  });

  it('没有任何变化时返回 false 且不调用任何写 API', async () => {
    mock = installChromeMock({ tree: TREE });
    const wrote = await saveBookmarkEdit('bookmark', {});
    expect(wrote).toBe(false);
    expect(mock.bookmarkCalls.update).toEqual([]);
    expect(mock.bookmarkCalls.move).toEqual([]);
  });
});
