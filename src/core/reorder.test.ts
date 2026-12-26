import { describe, expect, it } from 'vitest';
import { bookmarkMoveIndex, reorderLinks, type DropPosition } from './reorder';
import type { LinkNode } from './types';

function link(id: string): LinkNode {
  return { id, title: id, url: `https://example.com/${id}`, parentId: 'p', domain: 'example.com' };
}

const ids = (links: LinkNode[]): string[] => links.map((l) => l.id);
const asNodes = (list: string[]) => list.map((id) => ({ id }));
const POSITIONS: DropPosition[] = ['before', 'after'];

/** 按 Chromium BookmarkModel::Move 的真实语义模拟同父级移动（见 reorder.ts 注释） */
function simulateChromeMove(children: string[], id: string, apiIndex: number): string[] {
  const oldIndex = children.indexOf(id);
  if (apiIndex === oldIndex || apiIndex === oldIndex + 1) return children.slice();
  let index = apiIndex;
  if (index > oldIndex) index -= 1;
  const rest = children.filter((child) => child !== id);
  rest.splice(index, 0, id);
  return rest;
}

describe('reorderLinks（右侧卡片顺序）', () => {
  const links = ['a', 'b', 'c', 'd'].map(link);

  it('向后拖：放到目标之后', () => {
    expect(ids(reorderLinks(links, 'a', 'c', 'after')!)).toEqual(['b', 'c', 'a', 'd']);
  });

  it('向前拖：放到目标之前', () => {
    expect(ids(reorderLinks(links, 'd', 'b', 'before')!)).toEqual(['a', 'd', 'b', 'c']);
  });

  it('相邻移动', () => {
    expect(ids(reorderLinks(links, 'b', 'a', 'before')!)).toEqual(['b', 'a', 'c', 'd']);
    expect(ids(reorderLinks(links, 'c', 'd', 'after')!)).toEqual(['a', 'b', 'd', 'c']);
  });

  it('拖到原位 / 输入无效返回 null', () => {
    expect(reorderLinks(links, 'a', 'b', 'before')).toBeNull(); // 本来就紧挨在 b 前
    expect(reorderLinks(links, 'b', 'a', 'after')).toBeNull(); // 本来就紧挨在 a 后
    expect(reorderLinks(links, 'c', 'b', 'after')).toBeNull();
    expect(reorderLinks(links, 'a', 'a', 'after')).toBeNull();
    expect(reorderLinks(links, 'a', 'missing', 'after')).toBeNull();
    expect(reorderLinks(links, 'missing', 'a', 'after')).toBeNull();
  });

  it('不修改原数组', () => {
    const before = ids(links);
    const next = reorderLinks(links, 'a', 'c', 'after')!;
    expect(next).not.toBe(links);
    expect(ids(links)).toEqual(before);
  });
});

describe('bookmarkMoveIndex（chrome.bookmarks.move 的 index）', () => {
  it('向下拖：接口按 Chromium 语义要传最终位置 + 1', () => {
    expect(bookmarkMoveIndex(asNodes(['a', 'b', 'c']), 'a', 'c', 'after')).toBe(3);
    expect(bookmarkMoveIndex(asNodes(['a', 'b', 'c']), 'a', 'c', 'before')).toBe(2);
    expect(bookmarkMoveIndex(asNodes(['a', 'b', 'c']), 'a', 'b', 'after')).toBe(2);
  });

  it('向上拖：直接传最终位置', () => {
    expect(bookmarkMoveIndex(asNodes(['a', 'b', 'c']), 'c', 'a', 'before')).toBe(0);
    expect(bookmarkMoveIndex(asNodes(['a', 'b', 'c']), 'c', 'a', 'after')).toBe(1);
  });

  it('换算时把未在右侧显示的子文件夹算进完整 children', () => {
    expect(bookmarkMoveIndex(asNodes(['a', 'F', 'b', 'c']), 'a', 'c', 'after')).toBe(4);
    expect(bookmarkMoveIndex(asNodes(['a', 'F', 'b', 'c']), 'c', 'a', 'before')).toBe(0);
  });

  it('拖到原位 / 无效输入返回 null', () => {
    const nodes = asNodes(['a', 'b', 'c']);
    expect(bookmarkMoveIndex(nodes, 'a', 'b', 'before')).toBeNull();
    expect(bookmarkMoveIndex(nodes, 'b', 'a', 'after')).toBeNull();
    expect(bookmarkMoveIndex(nodes, 'a', 'a', 'after')).toBeNull();
    expect(bookmarkMoveIndex(nodes, 'x', 'a', 'after')).toBeNull();
    expect(bookmarkMoveIndex(nodes, 'a', 'x', 'after')).toBeNull();
  });

  /**
   * 穷举多组「书签与子文件夹交错」的真实 children：
   * 只要 reorderLinks 认定界面顺序有变化（App 才会调用 API），
   * 用 bookmarkMoveIndex 得到的 index 按 Chromium 语义移动后，
   * 可见书签顺序必须与 reorderLinks 的预期完全一致，且子文件夹不被搅乱。
   */
  it('穷举验证：模拟 Chromium 移动后的可见顺序与 reorderLinks 一致，子文件夹相对顺序不变', () => {
    const layouts = [
      ['a', 'b', 'c', 'd'],
      ['F1', 'a', 'F2', 'b', 'c', 'F3', 'd'],
      ['a', 'F1', 'b', 'F2', 'c', 'd', 'F3', 'F4'],
    ];
    for (const layout of layouts) {
      const linkIds = layout.filter((id) => !id.startsWith('F'));
      const links = linkIds.map(link);
      const nodes = asNodes(layout);
      for (const draggedId of linkIds) {
        for (const targetId of linkIds) {
          if (draggedId === targetId) continue;
          for (const position of POSITIONS) {
            const expected = reorderLinks(links, draggedId, targetId, position);
            if (!expected) continue; // 界面顺序不变时 App 会跳过 API，不参与换算
            const index = bookmarkMoveIndex(nodes, draggedId, targetId, position);
            expect(index, `${layout.join(',')} | ${draggedId} ${position} ${targetId}`).not.toBeNull();
            const after = simulateChromeMove(layout, draggedId, index!);
            expect(after.filter((id) => !id.startsWith('F'))).toEqual(ids(expected));
            expect(after.filter((id) => id.startsWith('F'))).toEqual(layout.filter((id) => id.startsWith('F')));
          }
        }
      }
    }
  });
});
