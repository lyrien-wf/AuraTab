import { afterEach, describe, expect, it } from 'vitest';
import { installChromeMock, type ChromeMock } from '../test/mock-chrome';
import type { BookmarkTreeNode } from './chrome';
import { createBookmark, removeBookmark } from './chrome';

const TREE: BookmarkTreeNode[] = [
  {
    id: '0',
    title: '',
    children: [
      {
        id: 'bar',
        title: '收藏夹栏',
        children: [
          { id: 'baidu', title: '百度', url: 'https://www.baidu.com/', parentId: 'bar' },
          { id: 'google', title: 'Google', url: 'https://www.google.com/', parentId: 'bar' },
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

describe('removeBookmark', () => {
  it('调用 chrome.bookmarks.remove 从浏览器书签树删除该书签', async () => {
    mock = installChromeMock({ tree: TREE });
    await removeBookmark('baidu');

    expect(mock.bookmarkCalls.remove).toEqual(['baidu']);
    const tree = await globalThis.chrome.bookmarks.getTree();
    const ids = tree[0].children![0].children!.map((node) => node.id);
    expect(ids).toEqual(['google']);
  });

  it('浏览器删除失败时向上抛错，交给界面提示', async () => {
    mock = installChromeMock({ tree: TREE });
    await expect(removeBookmark('missing')).rejects.toThrow('无法删除不存在的书签');
  });
});

describe('createBookmark', () => {
  it('按原目录与原 index 重新创建书签（撤回删除）', async () => {
    mock = installChromeMock({ tree: TREE });
    await createBookmark({
      parentId: 'bar',
      title: '百度',
      url: 'https://www.baidu.com/',
      index: 1,
    });

    expect(mock.bookmarkCalls.create).toEqual([
      {
        parentId: 'bar',
        title: '百度',
        url: 'https://www.baidu.com/',
        index: 1,
      },
    ]);
    const tree = await globalThis.chrome.bookmarks.getTree();
    const children = tree[0].children![0].children!;
    expect(children.map((node) => node.title)).toEqual(['百度', '百度', 'Google']);
  });
});
