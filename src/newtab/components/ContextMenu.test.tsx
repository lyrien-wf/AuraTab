// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { LinkNode } from '../../core/types';
import { ContextMenu } from './ContextMenu';

afterEach(cleanup);

const link: LinkNode = {
  id: '1',
  title: '示例',
  url: 'https://example.com',
  parentId: 'p',
  domain: 'example.com',
};

function renderMenu(target: LinkNode) {
  const onClose = vi.fn();
  const onEdit = vi.fn();
  render(
    <ContextMenu
      x={10}
      y={10}
      link={target}
      allowFileUrls={false}
      onClose={onClose}
      onToast={() => {}}
      onEdit={onEdit}
    />,
  );
  return { onClose, onEdit };
}

describe('ContextMenu 编辑入口', () => {
  it('点击「编辑」把当前书签交给编辑弹窗并关闭菜单', () => {
    const { onClose, onEdit } = renderMenu(link);
    const edit = screen.getByRole('menuitem', { name: '编辑' });
    expect(edit.hasAttribute('disabled')).toBe(false);
    fireEvent.click(edit);
    expect(onEdit).toHaveBeenCalledWith(link);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('被安全策略拦截的书签仍可进入编辑（方便修正 URL）', () => {
    const { onEdit } = renderMenu({ ...link, url: 'javascript:alert(1)' });
    const edit = screen.getByRole('menuitem', { name: '编辑' });
    expect(edit.hasAttribute('disabled')).toBe(false);
    fireEvent.click(edit);
    expect(onEdit).toHaveBeenCalledTimes(1);
  });
});
