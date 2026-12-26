// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { LinkNode } from '../../core/types';
import { BookmarkCard, type BookmarkCardDrag } from './BookmarkCard';

// vitest 未开 globals，RTL 不会自动清理，用例间手动 unmount
afterEach(cleanup);

const link = (url: string): LinkNode => ({
  id: '1',
  title: '示例',
  url,
  parentId: 'p',
  domain: 'example.com',
});

/** 被拦截卡片的可达性 */
describe('BookmarkCard 拦截态无障碍', () => {
  it('安全链接：有 href、无 aria-disabled', () => {
    render(
      <BookmarkCard link={link('https://example.com')} allowFileUrls={false} openInNewTab={false} onContextMenu={() => {}} />,
    );
    const a = screen.getByRole('link');
    expect(a.getAttribute('href')).toBe('https://example.com');
    expect(a.getAttribute('aria-disabled')).toBeNull();
    expect(a.getAttribute('target')).toBeNull();
  });

  it('开启新标签页设置：安全链接带 target=_blank', () => {
    render(
      <BookmarkCard link={link('https://example.com')} allowFileUrls={false} openInNewTab={true} onContextMenu={() => {}} />,
    );
    expect(screen.getByRole('link').getAttribute('target')).toBe('_blank');
  });

  it('被拦截链接：无 href 但键盘可达、读屏播报不可用', () => {
    render(
      <BookmarkCard link={link('javascript:alert(1)')} allowFileUrls={false} openInNewTab={true} onContextMenu={() => {}} />,
    );
    const a = screen.getByRole('link');
    expect(a.getAttribute('href')).toBeNull();
    expect(a.getAttribute('target')).toBeNull();
    expect(a.getAttribute('aria-disabled')).toBe('true');
    expect(a.tabIndex).toBe(0);
  });
});

const dragProps = (overrides: Partial<BookmarkCardDrag> = {}): BookmarkCardDrag => ({
  dragging: false,
  dropEdge: null,
  onDragStart: () => {},
  onDragOver: () => {},
  onDrop: () => {},
  onDragEnd: () => {},
  ...overrides,
});

/** 排序态：卡片可拖动、点击不跳转、落点标记 */
describe('BookmarkCard 排序态', () => {
  it('可拖动、落点标记落在 cell 上，点击被阻止默认跳转', () => {
    const { container } = render(
      <BookmarkCard
        link={link('https://example.com')}
        allowFileUrls={false}
        openInNewTab={false}
        onContextMenu={() => {}}
        drag={dragProps({ dropEdge: 'before' })}
      />,
    );
    const a = screen.getByRole('link');
    expect(a.getAttribute('draggable')).toBe('true');
    expect(a.className).not.toContain('dragging');
    expect(container.querySelector('.cell')?.className).toContain('drop-before');
    // fireEvent 返回 false 表示 defaultPrevented（链接不会跳转）
    expect(fireEvent.click(a)).toBe(false);
  });

  it('拖拽中的卡片带 dragging 标记', () => {
    render(
      <BookmarkCard
        link={link('https://example.com')}
        allowFileUrls={false}
        openInNewTab={false}
        onContextMenu={() => {}}
        drag={dragProps({ dragging: true })}
      />,
    );
    expect(screen.getByRole('link').className).toContain('dragging');
  });

  it('非排序态：没有 draggable 属性，点击不被阻止', () => {
    // 用同文档锚点避免 jsdom 真的尝试导航
    const samePage = `${window.location.origin}${window.location.pathname}#anchor`;
    render(
      <BookmarkCard link={link(samePage)} allowFileUrls={false} openInNewTab={false} onContextMenu={() => {}} />,
    );
    const a = screen.getByRole('link');
    expect(a.getAttribute('draggable')).toBeNull();
    expect(fireEvent.click(a)).toBe(true);
  });
});
