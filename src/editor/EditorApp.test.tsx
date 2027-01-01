// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { BookmarkTreeNode } from '../core/chrome';
import { installChromeMock, type ChromeMock } from '../test/mock-chrome';
import EditorApp from './EditorApp';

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

const SETTINGS = {
  enabledRootIds: ['bar'],
  defaultFolderId: 'bar',
  theme: 'light',
};

let mock: ChromeMock | null = null;

beforeEach(() => {
  vi.spyOn(window, 'close').mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  mock?.uninstall();
  mock = null;
  vi.restoreAllMocks();
  window.history.replaceState({}, '', '/');
});

function openWithQuery(params: Record<string, string>): void {
  window.history.replaceState({}, '', `/editor.html?${new URLSearchParams(params).toString()}`);
}

async function waitForSaveEnabled(name: string): Promise<void> {
  await waitFor(() =>
    expect((screen.getByRole('button', { name }) as HTMLButtonElement).disabled).toBe(false),
  );
}

describe('EditorApp 独立书签窗口', () => {
  it('新增模式：预填当前页信息，保存后创建书签并关闭窗口', async () => {
    openWithQuery({ mode: 'add', title: '新页面', url: 'https://new.example/' });
    mock = installChromeMock({ tree: TREE, localData: { settings: SETTINGS } });
    render(<EditorApp />);

    await screen.findByRole('heading', { name: '添加书签' });
    await waitForSaveEnabled('添加');
    fireEvent.change(screen.getByLabelText('名称'), { target: { value: '新页面标题' } });
    fireEvent.click(screen.getByRole('button', { name: '添加' }));

    await waitFor(() =>
      expect(mock!.bookmarkCalls.create).toEqual([
        { parentId: 'bar', title: '新页面标题', url: 'https://new.example/' },
      ]),
    );
    expect(window.close).toHaveBeenCalledTimes(1);
  });

  it('编辑模式：按书签 ID 回填，保存后更新原书签并关闭窗口', async () => {
    openWithQuery({ mode: 'edit', bookmarkId: 'baidu' });
    mock = installChromeMock({ tree: TREE, localData: { settings: SETTINGS } });
    render(<EditorApp />);

    await screen.findByRole('heading', { name: '编辑收藏夹' });
    await waitForSaveEnabled('保存');
    expect((screen.getByLabelText('名称') as HTMLInputElement).value).toBe('百度');
    fireEvent.change(screen.getByLabelText('名称'), { target: { value: '百度搜索' } });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));

    await waitFor(() =>
      expect(mock!.bookmarkCalls.update).toEqual([
        { id: 'baidu', changes: { title: '百度搜索' } },
      ]),
    );
    expect(window.close).toHaveBeenCalledTimes(1);
  });
});
