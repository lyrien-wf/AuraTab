// @vitest-environment jsdom
import { useRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { DropPosition } from '../../core/reorder';
import type { LinkNode } from '../../core/types';
import { BookmarkGrid, type GridUndoSlot } from './BookmarkGrid';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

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
  items = links,
  undoSlot,
}: {
  reorderMode?: boolean;
  onReorder?: (draggedId: string, targetId: string, position: DropPosition) => void;
  items?: LinkNode[];
  undoSlot?: GridUndoSlot;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  return (
    <div ref={scrollRef}>
      <BookmarkGrid
        links={items}
        perRow="auto"
        allowFileUrls={false}
        openInNewTab={false}
        scrollParentRef={scrollRef}
        onCardContextMenu={() => {}}
        reorderMode={reorderMode}
        onReorder={onReorder}
        undoSlot={undoSlot}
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
  target: Element | Window,
  type: 'dragstart' | 'dragover' | 'drop' | 'dragend',
  dataTransfer: DataTransfer,
  clientX?: number,
  clientY?: number,
): void {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'dataTransfer', { value: dataTransfer });
  if (clientX !== undefined) Object.defineProperty(event, 'clientX', { value: clientX });
  if (clientY !== undefined) Object.defineProperty(event, 'clientY', { value: clientY });
  fireEvent(target, event);
}

/** 可手动逐帧推进的 requestAnimationFrame 测试替身 */
function mockAnimationFrames() {
  const queue = new Map<number, FrameRequestCallback>();
  let nextId = 1;
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
    const id = nextId++;
    queue.set(id, cb);
    return id;
  });
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => {
    queue.delete(id);
  });
  return {
    queue,
    runNext(timestamp: number) {
      const first = queue.entries().next();
      if (first.done) throw new Error('没有待执行的动画帧');
      const [id, cb] = first.value;
      queue.delete(id);
      cb(timestamp);
    },
  };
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

describe('BookmarkGrid 删除撤回占位', () => {
  it('按原下标插入撤回卡，点击撤回 / 关闭分别触发回调', () => {
    const onUndo = vi.fn();
    const onDismiss = vi.fn();
    render(
      <Harness
        undoSlot={{ index: 1, title: 'b', hint: '10 秒内可撤回', onUndo, onDismiss }}
      />,
    );
    const grid = document.querySelector('.grid')!;
    expect(grid.children).toHaveLength(4);
    expect(grid.children[0].querySelector('.card-title')?.textContent).toBe('a');
    expect(grid.children[1].classList.contains('undo-cell')).toBe(true);
    expect(grid.children[1].textContent).toContain('已删除「b」');
    expect(grid.children[1].textContent).toContain('10 秒内可撤回');
    // 占位之后的卡片保持原有顺序
    expect(grid.children[2].querySelector('.card-title')?.textContent).toBe('b');
    expect(grid.children[3].querySelector('.card-title')?.textContent).toBe('c');

    fireEvent.click(screen.getByRole('button', { name: '撤回删除「b」' }));
    expect(onUndo).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: '关闭撤回提示' }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('目录已空时仍显示撤回占位；撤回中禁用按钮并显示正在恢复', () => {
    render(
      <Harness
        items={[]}
        undoSlot={{
          index: 0,
          title: 'a',
          hint: '10 秒内可撤回',
          undoing: true,
          onUndo: () => {},
          onDismiss: () => {},
        }}
      />,
    );
    const grid = document.querySelector('.grid')!;
    expect(grid.children).toHaveLength(1);
    const undo = screen.getByRole('button', { name: '撤回删除「a」' }) as HTMLButtonElement;
    expect(undo.disabled).toBe(true);
    expect(undo.textContent).toBe('正在恢复…');
    expect(
      (screen.getByRole('button', { name: '关闭撤回提示' }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });
});

describe('BookmarkGrid 拖拽自动滚动', () => {
  it('拖到滚动容器底部时连续向下滚动，移出感应区后停止', () => {
    const frames = mockAnimationFrames();
    render(<Harness />);
    const anchor = screen.getAllByRole('link')[0];
    const scroller = anchor.closest('.grid')!.parentElement!;
    scroller.getBoundingClientRect = () =>
      ({
        left: 0,
        right: 800,
        top: 100,
        bottom: 700,
        width: 800,
        height: 600,
        x: 0,
        y: 100,
        toJSON: () => ({}),
      }) as DOMRect;
    const dt = makeDataTransfer();

    fireDrag(anchor, 'dragstart', dt);
    fireDrag(window, 'dragover', dt, 400, 690); // 距下沿 10px
    expect(frames.queue.size).toBe(1);

    frames.runNext(1000); // 首帧只记录时间基线
    expect(scroller.scrollTop).toBe(0);
    frames.runNext(1016); // 16ms 时间增量
    expect(scroller.scrollTop).toBeGreaterThan(0);

    // 指针移到中间 → 已排队的滚动帧被取消，不再继续滚动
    fireDrag(window, 'dragover', dt, 400, 400);
    expect(frames.queue.size).toBe(0);
    fireDrag(window, 'dragend', dt);
  });

  it('拖到顶部时向上滚动，拖拽结束后清理动画帧', () => {
    const frames = mockAnimationFrames();
    render(<Harness />);
    const anchor = screen.getAllByRole('link')[0];
    const scroller = anchor.closest('.grid')!.parentElement!;
    scroller.getBoundingClientRect = () =>
      ({
        left: 0,
        right: 800,
        top: 100,
        bottom: 700,
        width: 800,
        height: 600,
        x: 0,
        y: 100,
        toJSON: () => ({}),
      }) as DOMRect;
    scroller.scrollTop = 200;
    const dt = makeDataTransfer();

    fireDrag(anchor, 'dragstart', dt);
    fireDrag(window, 'dragover', dt, 400, 110); // 距上沿 10px
    frames.runNext(1000);
    frames.runNext(1016);
    expect(scroller.scrollTop).toBeLessThan(200);

    fireDrag(window, 'dragend', dt);
    expect(frames.queue.size).toBe(0);
  });
});
