// @vitest-environment jsdom
import { useRef } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { FolderNode } from '../../core/types';
import { FolderTree } from './FolderTree';

afterEach(cleanup);

function folder(data: Pick<FolderNode, 'id' | 'title' | 'depth'> & Partial<FolderNode>): FolderNode {
  return { children: [], linkCount: 0, deepLinkCount: 0, ...data };
}

/** 快照形态：根下只有直接书签、还没有任何子目录 */
const emptyRoot = folder({ id: 'root', title: '收藏夹栏', depth: 0, linkCount: 2, deepLinkCount: 2 });
const childFolder = folder({ id: 'child', title: '新子目录', depth: 1, parentId: 'root', linkCount: 1, deepLinkCount: 1 });
const rootWithChild = { ...emptyRoot, children: [childFolder], deepLinkCount: 3 };

function Harness({ roots, expandDepth = 1 }: { roots: FolderNode[]; expandDepth?: number }) {
  const scrollRef = useRef<HTMLDivElement>(null);
  return (
    <div ref={scrollRef}>
      <FolderTree
        roots={roots}
        selectedId={null}
        expandDepth={expandDepth}
        scrollParentRef={scrollRef}
        onSelect={() => {}}
      />
    </div>
  );
}

describe('FolderTree 展开态对账', () => {
  it('快照先渲染空根、真实模型随后新增首个子目录时自动展开根（P2-15）', () => {
    const { rerender } = render(<Harness roots={[emptyRoot]} />);
    expect(screen.queryByText('新子目录')).toBeNull();

    rerender(<Harness roots={[rootWithChild]} />);
    expect(screen.getByText('新子目录')).toBeTruthy();
    expect(screen.getByText('收藏夹栏').closest('.tree-row')?.querySelector('.chevron')?.className).toContain('open');
  });

  it('手动折叠已有子目录的根后，模型刷新不会把它重新展开', () => {
    const { rerender } = render(<Harness roots={[rootWithChild]} />);
    expect(screen.getByText('新子目录')).toBeTruthy();

    const row = screen.getByText('收藏夹栏').closest('.tree-row') as HTMLElement;
    fireEvent.click(row.querySelector('.chevron') as HTMLElement);
    expect(screen.queryByText('新子目录')).toBeNull();

    // 模型刷新（新的对象引用、结构不变）仍保留用户的折叠选择
    rerender(<Harness roots={[{ ...rootWithChild, children: [{ ...childFolder }] }]} />);
    expect(screen.queryByText('新子目录')).toBeNull();
  });

  it('首次获得子目录但超过默认展开深度时仍不展开', () => {
    const { rerender } = render(<Harness roots={[emptyRoot]} expandDepth={0} />);
    rerender(<Harness roots={[rootWithChild]} expandDepth={0} />);
    expect(screen.queryByText('新子目录')).toBeNull();
  });
});
