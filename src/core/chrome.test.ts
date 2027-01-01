import { afterEach, describe, expect, it } from 'vitest';
import { installChromeMock, type ChromeMock } from '../test/mock-chrome';
import type { BookmarkTreeNode } from './chrome';
import {
  createBookmark,
  getActiveTabInfo,
  openBookmarkEditorWindow,
  removeBookmark,
} from './chrome';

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

describe('getActiveTabInfo', () => {
  it('返回当前活动标签页的 url 与标题', async () => {
    mock = installChromeMock({
      activeTab: { id: 7, windowId: 3, url: 'https://example.com/', title: '示例' },
    });
    await expect(getActiveTabInfo()).resolves.toEqual({
      id: 7,
      windowId: 3,
      url: 'https://example.com/',
      title: '示例',
    });
  });

  it('没有活动标签页时返回 null', async () => {
    mock = installChromeMock();
    await expect(getActiveTabInfo()).resolves.toBeNull();
  });
});

describe('openBookmarkEditorWindow', () => {
  it('新增模式打开居中的 620×720 独立小窗口，并传入页面标题与 URL', async () => {
    mock = installChromeMock({ windowBounds: { left: 100, top: 50, width: 1420, height: 920 } });
    await openBookmarkEditorWindow({
      mode: 'add',
      title: '示例页面',
      url: 'https://example.com/?q=1',
    });

    expect(mock.openedWindows).toHaveLength(1);
    const win = mock.openedWindows[0];
    const url = new URL(String(win.url));
    expect(url.pathname).toBe('/editor.html');
    expect(url.searchParams.get('mode')).toBe('add');
    expect(url.searchParams.get('title')).toBe('示例页面');
    expect(url.searchParams.get('url')).toBe('https://example.com/?q=1');
    expect(win).toMatchObject({
      type: 'popup',
      width: 620,
      height: 720,
      left: 500,
      top: 150,
      focused: true,
    });
  });

  it('编辑模式只传书签 ID', async () => {
    mock = installChromeMock();
    await openBookmarkEditorWindow({ mode: 'edit', bookmarkId: 'baidu' });
    const url = new URL(String(mock.openedWindows[0].url));
    expect(url.searchParams.get('mode')).toBe('edit');
    expect(url.searchParams.get('bookmarkId')).toBe('baidu');
    expect(url.searchParams.get('url')).toBeNull();
    expect(mock.openedWindows[0]).toMatchObject({ type: 'popup', width: 620, height: 720 });
  });
});
