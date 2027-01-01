// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { BookmarkTreeNode } from '../core/chrome';
import { installChromeMock, type ChromeMock } from '../test/mock-chrome';
import App from './App';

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

const SETTINGS = {
  enabledRootIds: ['bar'],
  defaultFolderId: 'bar',
  theme: 'light',
};

class MockIntersectionObserver {
  root = null;
  rootMargin = '';
  thresholds = [];
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords() {
    return [];
  }
}

let mock: ChromeMock | null = null;

beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'scrollTo', {
    configurable: true,
    writable: true,
    value: vi.fn(),
  });
});

beforeEach(() => {
  vi.stubGlobal('IntersectionObserver', MockIntersectionObserver);
});

afterEach(() => {
  cleanup();
  mock?.uninstall();
  mock = null;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('删除书签的确认与原位撤回', () => {
  it('确认前不删除；确认后原位出现撤回提示，撤回恢复原书签', async () => {
    mock = installChromeMock({ tree: TREE, localData: { settings: SETTINGS } });
    render(<App />);

    const baidu = await screen.findByRole('link', { name: '百度' });
    fireEvent.contextMenu(baidu);
    fireEvent.click(screen.getByRole('menuitem', { name: '删除' }));

    // 先打开确认框，此时浏览器书签还没有被删除
    expect(screen.getByRole('alertdialog')).toBeTruthy();
    expect(mock.bookmarkCalls.remove).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: '删除' }));

    await waitFor(() => expect(mock!.bookmarkCalls.remove).toEqual(['baidu']));
    const undo = await screen.findByRole('button', { name: '撤回删除「百度」' });
    expect(screen.queryByRole('link', { name: '百度' })).toBeNull();
    expect(screen.getByText('已删除「百度」')).toBeTruthy();

    fireEvent.click(undo);
    await waitFor(() => expect(mock!.bookmarkCalls.create).toHaveLength(1));
    expect(mock.bookmarkCalls.create[0]).toEqual({
      parentId: 'bar',
      title: '百度',
      url: 'https://www.baidu.com/',
      index: 0,
    });
    expect(await screen.findByRole('link', { name: '百度' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '撤回删除「百度」' })).toBeNull();
  });
});
