// @vitest-environment jsdom
import { useRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { DropPosition } from '../../core/reorder';
import type { LinkNode } from '../../core/types';
import { BookmarkGrid } from './BookmarkGrid';

afterEach(cleanup);

const links: LinkNode[] = ['a', 'b', 'c'].map((id) => ({
  id,
  title: id,
  url: `https://example.com/${id}`,
  parentId: 'p',
  domain: 'example.com',
}));

function Harness({
  reorderMode = true,
  onReorder = () => {},
}: {
  reorderMode?: boolean;
  onReorder?: (draggedId: string, targetId: string, position: DropPosition) => void;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  return (
    <div ref={scrollRef}>
      <BookmarkGrid
        links={links}
        perRow="auto"
        allowFileUrls={false}
        openInNewTab={false}
        scrollParentRef={scrollRef}
        onCardContextMenu={() => {}}
        reorderMode={reorderMode}
        onReorder={onReorder}
      />
    </div>
  );
}

function makeDataTransfer(): DataTransfer {
  return {
    effectAllowed: 'none',
    dropEffect: 'none',
    setData: vi.fn(),
    getData: vi.fn(),
  } as unknown as DataTransfer;
}

function rect(left: number, width: number): DOMRect {
  return {
    left,
    right: left + width,
    top: 0,
    bottom: 104,
    width,
    height: 104,
    x: left,
    y: 0,
    toJSON: () => ({}),
  } as DOMRect;
}

/**
 * jsdom 没有 DragEvent / DataTransfer：用普通 Event 补上 React 拖拽处理读取的字段，
 * 否则 fireEvent.dragOver 会忽略 clientX（Event 构造器不接收鼠标坐标）。
 */
function fireDrag(
  target: Element,
  type: 'dragstart' | 'dragover' | 'drop' | 'dragend',
  dataTransfer: DataTransfer,
  clientX?: number,
): void {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'dataTransfer', { value: dataTransfer });
  if (clientX !== undefined) Object.defineProperty(event, 'clientX', { value: clientX });
  fireEvent(target, event);
}

describe('BookmarkGrid 拖拽排序', () => {
  it('拖动第一张到第三张左半侧：显示落点并回调 before', () => {
    const onReorder = vi.fn();
    render(<Harness onReorder={onReorder} />);
    const anchors = screen.getAllByRole('link');
    const dt = makeDataTransfer();

    fireDrag(anchors[0], 'dragstart', dt);
    expect(dt.setData).toHaveBeenCalledWith('text/plain', 'a');
    expect(anchors[0].className).toContain('dragging');

    const target = anchors[2];
    target.getBoundingClientRect = () => rect(100, 100);
    fireDrag(target, 'dragover', dt, 110); // 左半侧 → before
    expect(target.closest('.cell')?.className).toContain('drop-before');

    fireDrag(target, 'drop', dt, 110);
    expect(onReorder).toHaveBeenCalledTimes(1);
    expect(onReorder).toHaveBeenCalledWith('a', 'c', 'before');
    // 落点与拖拽态都已清理
    expect(target.closest('.cell')?.className).not.toContain('drop-');
    expect(screen.getAllByRole('link')[0].className).not.toContain('dragging');
  });

  it('右半侧落点 → after；拖到自身不触发回调', () => {
    const onReorder = vi.fn();
    render(<Harness onReorder={onReorder} />);
    const anchors = screen.getAllByRole('link');
    const dt = makeDataTransfer();

    fireDrag(anchors[0], 'dragstart', dt);
    const target = anchors[1];
    target.getBoundingClientRect = () => rect(100, 100);
    fireDrag(target, 'dragover', dt, 190); // 右半侧 → after
    expect(target.closest('.cell')?.className).toContain('drop-after');
    fireDrag(target, 'drop', dt, 190);
    expect(onReorder).toHaveBeenCalledWith('a', 'b', 'after');

    onReorder.mockClear();
    fireDrag(anchors[0], 'dragstart', dt);
    fireDrag(anchors[0], 'dragover', dt, 0);
    fireDrag(anchors[0], 'drop', dt, 0);
    expect(onReorder).not.toHaveBeenCalled();
  });

  it('非排序态：卡片不可拖动，drop 不会触发回调', () => {
    const onReorder = vi.fn();
    render(<Harness reorderMode={false} onReorder={onReorder} />);
    const anchors = screen.getAllByRole('link');
    const dt = makeDataTransfer();
    expect(anchors[0].getAttribute('draggable')).toBeNull();
    fireDrag(anchors[2], 'dragover', dt, 110);
    fireDrag(anchors[2], 'drop', dt, 110);
    expect(onReorder).not.toHaveBeenCalled();
  });
});
