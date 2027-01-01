// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { BookmarkTreeNode } from '../core/chrome';
import { installChromeMock, type ChromeMock } from '../test/mock-chrome';
import PopupApp from './PopupApp';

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
        ],
      },
    ],
  },
];

const SETTINGS = { enabledRootIds: ['bar'], theme: 'light' };

let mock: ChromeMock | null = null;

afterEach(() => {
  cleanup();
  mock?.uninstall();
  mock = null;
});

describe('PopupApp 当前页面书签入口', () => {
  it('当前页面未收藏：显示添加入口，点击后打开新增小窗口', async () => {
    mock = installChromeMock({
      tree: TREE,
      localData: { settings: SETTINGS },
      activeTab: { url: 'https://new.example/page', title: '新页面' },
    });
    render(<PopupApp />);

    const button = await screen.findByRole('button', { name: '添加当前页面到书签' });
    fireEvent.click(button);
    await waitFor(() => expect(mock!.openedWindows).toHaveLength(1));
    const params = new URL(String(mock.openedWindows[0].url)).searchParams;
    expect(params.get('mode')).toBe('add');
    expect(params.get('title')).toBe('新页面');
    expect(params.get('url')).toBe('https://new.example/page');
  });

  it('当前页面已收藏：显示编辑入口，点击后以书签 ID 打开编辑器', async () => {
    mock = installChromeMock({
      tree: TREE,
      localData: { settings: SETTINGS },
      activeTab: { url: 'https://www.baidu.com/', title: '百度' },
    });
    render(<PopupApp />);

    const button = await screen.findByRole('button', { name: '编辑当前书签' });
    fireEvent.click(button);
    await waitFor(() => expect(mock!.openedWindows).toHaveLength(1));
    const params = new URL(String(mock.openedWindows[0].url)).searchParams;
    expect(params.get('mode')).toBe('edit');
    expect(params.get('bookmarkId')).toBe('baidu');
  });

  it('当前页面不支持添加时按钮禁用并说明原因', async () => {
    mock = installChromeMock({
      tree: TREE,
      localData: { settings: SETTINGS },
      activeTab: { url: 'chrome://settings/', title: '设置' },
    });
    render(<PopupApp />);

    const button = (await screen.findByRole('button', {
      name: '当前页面不可添加为书签',
    })) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(screen.getByText('当前页面不支持添加为书签')).toBeTruthy();
  });
});
