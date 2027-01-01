// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { LinkNode } from '../../core/types';
import { DeleteBookmarkDialog } from './DeleteBookmarkDialog';

afterEach(cleanup);

const link: LinkNode = {
  id: '1',
  title: '百度',
  url: 'https://www.baidu.com/',
  parentId: 'p',
  domain: 'baidu.com',
};

function renderDialog(deleting = false) {
  const onCancel = vi.fn();
  const onConfirm = vi.fn();
  const { container } = render(
    <DeleteBookmarkDialog
      link={link}
      deleting={deleting}
      undoHint="10 秒内可撤回"
      onCancel={onCancel}
      onConfirm={onConfirm}
    />,
  );
  return { onCancel, onConfirm, container };
}

describe('DeleteBookmarkDialog', () => {
  it('展示书名与撤回提示，默认聚焦取消按钮', () => {
    renderDialog();
    expect(screen.getByRole('alertdialog')).toBeTruthy();
    expect(screen.getByText(/「百度」/)).toBeTruthy();
    expect(screen.getByText(/10 秒内可撤回/)).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: '取消' }));
  });

  it('点击取消不会删除；点击删除才触发确认回调', () => {
    const { onCancel, onConfirm } = renderDialog();
    fireEvent.click(screen.getByRole('button', { name: '取消' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: '删除' }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('Escape 与遮罩点击都可取消', () => {
    const { onCancel, container } = renderDialog();
    fireEvent.keyDown(screen.getByRole('alertdialog'), { key: 'Escape' });
    expect(onCancel).toHaveBeenCalledTimes(1);
    fireEvent.mouseDown(container.querySelector('.edit-overlay')!);
    expect(onCancel).toHaveBeenCalledTimes(2);
  });

  it('删除中禁用按钮并显示「删除中…」', () => {
    const { onCancel, onConfirm } = renderDialog(true);
    const deletingButton = screen.getByRole('button', { name: '删除中…' }) as HTMLButtonElement;
    const cancelButton = screen.getByRole('button', { name: '取消' }) as HTMLButtonElement;
    expect(deletingButton.disabled).toBe(true);
    expect(cancelButton.disabled).toBe(true);
    fireEvent.click(deletingButton);
    fireEvent.click(cancelButton);
    fireEvent.keyDown(screen.getByRole('alertdialog'), { key: 'Escape' });
    expect(onConfirm).not.toHaveBeenCalled();
    expect(onCancel).not.toHaveBeenCalled();
  });
});
