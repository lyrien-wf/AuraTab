import { useEffect, useRef, useState } from 'react';
import type { CSSProperties, DragEvent as ReactDragEvent, MouseEvent as ReactMouseEvent, RefObject } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  DRAG_AUTOSCROLL_EDGE_PX,
  DRAG_AUTOSCROLL_MAX_SPEED,
  dragAutoScrollVelocity,
} from '../../core/dragAutoScroll';
import type { DropPosition } from '../../core/reorder';
import type { LinkNode, Settings } from '../../core/types';
import { BookmarkCard, type BookmarkCardDrag } from './BookmarkCard';

/** 超过 300 条启用虚拟滚动 */
const VIRTUAL_THRESHOLD = 300;
const CARD_HEIGHT = 104;
const GAP = 12;
const ROW_HEIGHT = CARD_HEIGHT + GAP;
/** auto 模式的设计下限 */
const MIN_CARD_WIDTH = 148;
/** 固定列数时允许更密：过高的下限会让用户选定的列数被过早降列（如 1536px 窗口选 8 列变成 7 列） */
const MIN_FIXED_CARD_WIDTH = 120;
/** 自动滚动单帧最大时间增量：切回后台标签页再回来时不至于一次跳过头 */
const MAX_SCROLL_FRAME_MS = 50;

interface BookmarkGridProps {
  links: LinkNode[];
  perRow: Settings['cardsPerRowHint'];
  allowFileUrls: boolean;
  openInNewTab: boolean;
  scrollParentRef: RefObject<HTMLDivElement>;
  onCardContextMenu: (e: ReactMouseEvent, link: LinkNode) => void;
  /** 排序态：卡片可拖动（点击不跳转） */
  reorderMode?: boolean;
  /** 正在把新顺序写回浏览器书签：暂时禁止再次拖动 */
  reordering?: boolean;
  /** 松手时回调：把 draggedId 放到 targetId 的前 / 后（同一目录内） */
  onReorder?: (draggedId: string, targetId: string, position: DropPosition) => void;
  /** 删除后的原位置撤回占位；只在该位置插入一个格子，不参与排序 / 拖拽 */
  undoSlot?: GridUndoSlot;
}

export interface GridUndoSlot {
  /** 插入到当前书签列表的下标，超出范围时夹到末尾 */
  index: number;
  title: string;
  hint: string;
  undoing?: boolean;
  onUndo: () => void;
  onDismiss: () => void;
}

interface GridViewProps extends BookmarkGridProps {
  dragForLink: (link: LinkNode) => BookmarkCardDrag | undefined;
}

interface DragState {
  draggedId: string | null;
  overId: string | null;
  edge: DropPosition | null;
}
const NO_DRAG: DragState = { draggedId: null, overId: null, edge: null };

type GridEntry = { kind: 'link'; link: LinkNode } | { kind: 'undo' };

function gridEntries(links: LinkNode[], undoSlot: GridUndoSlot | undefined): GridEntry[] {
  const entries: GridEntry[] = links.map((link) => ({ kind: 'link', link }));
  if (undoSlot) {
    const at = Math.min(Math.max(undoSlot.index, 0), entries.length);
    entries.splice(at, 0, { kind: 'undo' });
  }
  return entries;
}

/** 删除后的原位撤回卡：与普通书签卡同高，保持网格位置稳定 */
function UndoCell({ slot }: { slot: GridUndoSlot }) {
  return (
    <div className="cell undo-cell" role="listitem">
      <div className="undo-card">
        <p className="undo-title" title={slot.title}>
          已删除「{slot.title}」
        </p>
        <p className="undo-hint">{slot.hint}</p>
        <div className="undo-actions">
          <button
            type="button"
            className="undo-btn"
            disabled={slot.undoing}
            aria-label={`撤回删除「${slot.title}」`}
            onClick={slot.onUndo}
          >
            {slot.undoing ? '正在恢复…' : '撤回'}
          </button>
          <button
            type="button"
            className="undo-dismiss"
            disabled={slot.undoing}
            aria-label="关闭撤回提示"
            onClick={slot.onDismiss}
          >
            ×
          </button>
        </div>
      </div>
    </div>
  );
}

function dropEdgeFromEvent(e: ReactDragEvent<HTMLAnchorElement>): DropPosition {
  const rect = e.currentTarget.getBoundingClientRect();
  return e.clientX < rect.left + rect.width / 2 ? 'before' : 'after';
}

export function BookmarkGrid(props: BookmarkGridProps) {
  const { links, reorderMode = false, reordering = false, onReorder, scrollParentRef } = props;
  const [drag, setDrag] = useState<DragState>(NO_DRAG);
  /** 拖拽中的书签 id（ref 供 dragover / drop 同步读取，不依赖 state 刷新时机） */
  const draggingRef = useRef<string | null>(null);
  /** 当前是否真的可拖：排序态、无写回操作、至少两条书签 */
  const canDrag = reorderMode && !reordering && !!onReorder && links.length > 1;

  const resetDrag = () => {
    draggingRef.current = null;
    setDrag(NO_DRAG);
  };

  // 退出排序态 / 进入写回中：清掉可能残留的拖拽状态
  useEffect(() => {
    if (!canDrag) resetDrag();
    // resetDrag 每次渲染都是新函数，依赖 canDrag 即可
  }, [canDrag]);

  // 拖拽被取消或源节点被虚拟列表卸载时兜底清理；正常流程由 onDrop / onDragEnd 收尾
  useEffect(() => {
    if (!drag.draggedId) return;
    const end = () => resetDrag();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') end();
    };
    window.addEventListener('dragend', end);
    window.addEventListener('drop', end);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('dragend', end);
      window.removeEventListener('drop', end);
      window.removeEventListener('keydown', onKey);
    };
  }, [drag.draggedId]);

  /* 排序拖拽期间：指针靠近滚动容器上 / 下沿时持续自动滚动（空白区与虚拟网格同样生效） */
  useEffect(() => {
    if (!drag.draggedId) return;
    const scroller = scrollParentRef.current;
    if (!scroller) return;

    let rafId: number | null = null;
    let lastTs: number | null = null;
    let velocity = 0;

    const stop = () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      lastTs = null;
    };

    const tick = (now: number) => {
      rafId = null;
      if (velocity === 0) return;
      if (lastTs !== null) {
        const dt = Math.min(Math.max(now - lastTs, 0), MAX_SCROLL_FRAME_MS);
        if (dt > 0) scroller.scrollTop += (velocity * dt) / 1000;
      }
      lastTs = now;
      rafId = window.requestAnimationFrame(tick);
    };

    const onDragOver = (e: DragEvent) => {
      const rect = scroller.getBoundingClientRect();
      const inside =
        e.clientX >= rect.left &&
        e.clientX <= rect.right &&
        e.clientY >= rect.top &&
        e.clientY <= rect.bottom;
      if (!inside) {
        velocity = 0;
        stop();
        return;
      }
      // 容器空白区也允许放置，拖拽才会持续触发 dragover（靠近底部时才能滚动）
      if (e.cancelable) e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
      velocity = dragAutoScrollVelocity(
        e.clientY,
        rect.top,
        rect.bottom,
        DRAG_AUTOSCROLL_EDGE_PX,
        DRAG_AUTOSCROLL_MAX_SPEED,
      );
      if (velocity === 0) {
        stop();
        return;
      }
      if (rafId === null) {
        lastTs = null;
        rafId = window.requestAnimationFrame(tick);
      }
    };

    window.addEventListener('dragover', onDragOver, true);
    return () => {
      window.removeEventListener('dragover', onDragOver, true);
      stop();
    };
  }, [drag.draggedId, scrollParentRef]);

  const dragForLink = (link: LinkNode): BookmarkCardDrag | undefined => {
    if (!canDrag) return undefined;
    const edge = drag.overId === link.id && drag.draggedId !== link.id ? drag.edge : null;
    return {
      dragging: drag.draggedId === link.id,
      dropEdge: edge,
      onDragStart: (e) => {
        if (draggingRef.current) return;
        draggingRef.current = link.id;
        setDrag({ draggedId: link.id, overId: null, edge: null });
        e.dataTransfer.effectAllowed = 'move';
        // 需要写入数据才能真正开始拖拽；具体内容不参与落点判断
        e.dataTransfer.setData('text/plain', link.id);
      },
      onDragOver: (e) => {
        const draggedId = draggingRef.current;
        if (!draggedId) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        if (draggedId === link.id) {
          setDrag((prev) => (prev.overId === null ? prev : { ...prev, overId: null, edge: null }));
          return;
        }
        const nextEdge = dropEdgeFromEvent(e);
        setDrag((prev) =>
          prev.draggedId === draggedId && prev.overId === link.id && prev.edge === nextEdge
            ? prev
            : { draggedId, overId: link.id, edge: nextEdge },
        );
      },
      onDrop: (e) => {
        const draggedId = draggingRef.current;
        if (!draggedId) return;
        e.preventDefault();
        const position = dropEdgeFromEvent(e);
        resetDrag();
        if (draggedId !== link.id) onReorder?.(draggedId, link.id, position);
      },
      onDragEnd: () => resetDrag(),
    };
  };

  if (links.length > VIRTUAL_THRESHOLD) return <VirtualGrid {...props} dragForLink={dragForLink} />;
  return <SimpleGrid {...props} dragForLink={dragForLink} />;
}

/**
 * 固定列数：轨道下限取「120px」与「均分 n 列宽度」的较大值，配合 auto-fill，
 * 空间足够时正好 n 列，只有真正放不下时才自动降列。
 */
function gridColumns(perRow: Settings['cardsPerRowHint']): CSSProperties {
  if (perRow === 'auto') return {};
  const minTrack = `max(${MIN_FIXED_CARD_WIDTH}px, calc((100% - ${(perRow - 1) * GAP}px) / ${perRow}))`;
  return { gridTemplateColumns: `repeat(auto-fill, minmax(${minTrack}, 1fr))` };
}

function SimpleGrid({
  links,
  perRow,
  allowFileUrls,
  openInNewTab,
  onCardContextMenu,
  reorderMode = false,
  dragForLink,
  undoSlot,
}: GridViewProps) {
  const entries = gridEntries(links, undoSlot);
  return (
    <div className={`grid${reorderMode ? ' reorder-mode' : ''}`} role="list" style={gridColumns(perRow)}>
      {entries.map((entry) => {
        if (entry.kind === 'undo') {
          return undoSlot ? <UndoCell key="undo-delete" slot={undoSlot} /> : null;
        }
        return (
          <BookmarkCard
            key={entry.link.id}
            link={entry.link}
            allowFileUrls={allowFileUrls}
            openInNewTab={openInNewTab}
            onContextMenu={onCardContextMenu}
            drag={dragForLink(entry.link)}
          />
        );
      })}
    </div>
  );
}

/**
 * 虚拟滚动网格：外层滚动容器是页面内容区（.content），
 * 用 scrollMargin 抵消网格在滚动容器内的偏移。
 */
function VirtualGrid({
  links,
  perRow,
  allowFileUrls,
  openInNewTab,
  scrollParentRef,
  onCardContextMenu,
  reorderMode = false,
  dragForLink,
  undoSlot,
}: GridViewProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  // 初值与固定列数设置一致，避免首帧用 6 列切分后再重算造成的闪动
  const [cols, setCols] = useState<number>(perRow === 'auto' ? 6 : perRow);
  const [scrollMargin, setScrollMargin] = useState(0);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const compute = () => {
      // 与 CSS 的 auto-fill 降列行为保持一致：auto 与固定列数使用不同的最小卡宽
      const fitAuto = Math.max(1, Math.floor((el.clientWidth + GAP) / (MIN_CARD_WIDTH + GAP)));
      const fitFixed = Math.max(1, Math.floor((el.clientWidth + GAP) / (MIN_FIXED_CARD_WIDTH + GAP)));
      setCols(perRow === 'auto' ? fitAuto : Math.min(perRow, fitFixed));
      setScrollMargin(el.offsetTop);
    };
    compute();
    const ro = new ResizeObserver(compute);
    ro.observe(el);
    // 窗口高度变化会改变网格 offsetTop，但自身尺寸不变，ResizeObserver 不触发，
    // 因此补 window.resize 兜底重算
    window.addEventListener('resize', compute);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', compute);
    };
  }, [perRow]);

  const entries = gridEntries(links, undoSlot);
  const rowCount = Math.ceil(entries.length / cols);
  const virtualizer = useVirtualizer({
    count: rowCount,
    getScrollElement: () => scrollParentRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 4,
    scrollMargin,
  });

  return (
    <div
      className={`grid vgrid${reorderMode ? ' reorder-mode' : ''}`}
      role="list"
      ref={wrapRef}
      style={{ height: virtualizer.getTotalSize() }}
    >
      {virtualizer.getVirtualItems().map((vRow) => {
        const start = vRow.index * cols;
        const slice = entries.slice(start, start + cols);
        return (
          <div
            key={vRow.key}
            className="vrow"
            role="presentation"
            style={{
              transform: `translateY(${vRow.start - scrollMargin}px)`,
              gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
            }}
          >
            {slice.map((entry) => {
              if (entry.kind === 'undo') {
                return undoSlot ? <UndoCell key="undo-delete" slot={undoSlot} /> : null;
              }
              return (
                <BookmarkCard
                  key={entry.link.id}
                  link={entry.link}
                  allowFileUrls={allowFileUrls}
                  openInNewTab={openInNewTab}
                  onContextMenu={onCardContextMenu}
                  drag={dragForLink(entry.link)}
                />
              );
            })}
          </div>
        );
      })}
    </div>
  );
}
