// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { installChromeMock, type ChromeMock } from '../../test/mock-chrome';
import type { BookmarkEditPlan } from '../../core/bookmarkEdit';
import type { BookmarkTreeNode } from '../../core/chrome';
import type { LinkNode } from '../../core/types';
import { EditBookmarkModal } from './EditBookmarkModal';

const TREE: BookmarkTreeNode[] = [
  {
    id: '0',
    title: '',
    children: [
      {
        id: 'bar',
        title: '收藏夹栏',
        children: [
          {
            id: 'ai',
            title: 'AI',
            children: [{ id: 'claude', title: 'Claude', url: 'https://claude.ai' }],
          },
          {
            id: 'work',
            title: '工作',
            children: [
              {
                id: 'sub',
                title: '子目录',
                children: [{ id: 'bing', title: '必应', url: 'https://www.bing.com' }],
              },
            ],
          },
          { id: 'github', title: 'GitHub', url: 'https://github.com' },
        ],
      },
      { id: 'other', title: '其他收藏夹', children: [] },
      { id: 'mobile', title: '移动收藏夹', children: [] },
    ],
  },
];

const BING: LinkNode = {
  id: 'bing',
  title: '必应',
  url: 'https://www.bing.com',
  parentId: 'sub',
  domain: 'bing.com',
};

const GITHUB: LinkNode = {
  id: 'github',
  title: 'GitHub',
  url: 'https://github.com',
  parentId: 'bar',
  domain: 'github.com',
};

let mock: ChromeMock | null = null;

afterEach(() => {
  cleanup();
  mock?.uninstall();
  mock = null;
});

function renderModal(link: LinkNode = BING) {
  const onClose = vi.fn();
  const onSave = vi.fn(async (_plan: BookmarkEditPlan) => {});
  render(
    <EditBookmarkModal link={link} allowFileUrls={false} onClose={onClose} onSave={onSave} />,
  );
  return { onClose, onSave };
}

describe('EditBookmarkModal 基本编辑', () => {
  it('打开时回填名称 / URL / 当前文件夹，并展开当前文件夹的祖先', async () => {
    mock = installChromeMock({ tree: TREE });
    renderModal();

    expect(await screen.findByRole('button', { name: '子目录' })).toBeTruthy();
    expect((screen.getByLabelText('名称') as HTMLInputElement).value).toBe('必应');
    expect((screen.getByLabelText('URL') as HTMLInputElement).value).toBe('https://www.bing.com');
    expect(screen.getByRole('treeitem', { selected: true }).textContent).toContain('子目录');
    // 祖先目录已展开：能看到工作目录下的子目录
    expect(screen.getByRole('button', { name: '折叠 收藏夹栏' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '折叠 工作' })).toBeTruthy();
  });

  it('修改名称、URL 并选择新文件夹后提交完整编辑计划', async () => {
    mock = installChromeMock({ tree: TREE });
    const { onSave } = renderModal();

    await screen.findByRole('button', { name: '子目录' });
    fireEvent.change(screen.getByLabelText('名称'), { target: { value: '必应搜索' } });
    fireEvent.change(screen.getByLabelText('URL'), { target: { value: 'https://cn.bing.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'AI' }));
    fireEvent.click(screen.getByRole('button', { name: '保存' }));

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave.mock.calls[0][0]).toEqual({
      errors: {},
      title: '必应搜索',
      url: 'https://cn.bing.com',
      moveToParentId: 'ai',
    });
  });

  it('校验失败时展示字段错误且不提交', async () => {
    mock = installChromeMock({ tree: TREE });
    const { onSave } = renderModal();

    await screen.findByRole('button', { name: '子目录' });
    fireEvent.change(screen.getByLabelText('名称'), { target: { value: '   ' } });
    fireEvent.change(screen.getByLabelText('URL'), { target: { value: 'javascript:alert(1)' } });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));

    expect(screen.getByText('请输入名称')).toBeTruthy();
    expect(screen.getByText(/请输入有效链接/)).toBeTruthy();
    expect(onSave).not.toHaveBeenCalled();
  });

  it('按 Esc 关闭弹窗', async () => {
    mock = installChromeMock({ tree: TREE });
    const { onClose } = renderModal();
    await screen.findByRole('button', { name: '子目录' });
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('原文件夹已不存在时不自动改选，用户明确选择后才能保存', async () => {
    mock = installChromeMock({ tree: TREE });
    const { onSave } = renderModal({ ...BING, parentId: 'removed' });

    await screen.findByRole('button', { name: '收藏夹栏' });
    expect(screen.getByText(/原文件夹不存在/)).toBeTruthy();
    const save = screen.getByRole('button', { name: '保存' }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: '收藏夹栏' }));
    expect(save.disabled).toBe(false);
    fireEvent.click(save);
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave.mock.calls[0][0]).toEqual({ errors: {}, moveToParentId: 'bar' });
  });
});

describe('EditBookmarkModal 新建文件夹', () => {
  it('在当前选中文件夹下创建，自动选中新目录并按新目录保存', async () => {
    mock = installChromeMock({ tree: TREE });
    const { onSave } = renderModal(GITHUB);

    await screen.findByRole('button', { name: '收藏夹栏' });
    fireEvent.click(screen.getByRole('button', { name: '新建文件夹' }));
    const input = (await screen.findByLabelText('新建文件夹名称')) as HTMLInputElement;
    expect(input.value).toBe('新建文件夹');

    fireEvent.change(input, { target: { value: ' 临时目录 ' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    await waitFor(() =>
      expect(mock!.bookmarkCalls.create).toEqual([{ parentId: 'bar', title: '临时目录' }]),
    );
    expect(await screen.findByRole('button', { name: '临时目录' })).toBeTruthy();
    expect(screen.getByRole('treeitem', { selected: true }).textContent).toContain('临时目录');

    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave.mock.calls[0][0]).toEqual({ errors: {}, moveToParentId: 'created-1' });
  });
});
