import type { DragEvent, MouseEvent } from 'react';
import type { DropPosition } from '../../core/reorder';
import type { LinkNode } from '../../core/types';
import { isSafeUrl } from '../../core/url';
import { Favicon } from './Favicon';

/** 排序态下由 BookmarkGrid 注入的拖拽状态与回调 */
export interface BookmarkCardDrag {
  dragging: boolean;
  /** 落点指示：把当前拖拽项插到本卡片之前 / 之后 */
  dropEdge: DropPosition | null;
  onDragStart: (e: DragEvent<HTMLAnchorElement>) => void;
  onDragOver: (e: DragEvent<HTMLAnchorElement>) => void;
  onDrop: (e: DragEvent<HTMLAnchorElement>) => void;
  onDragEnd: (e: DragEvent<HTMLAnchorElement>) => void;
}

interface BookmarkCardProps {
  link: LinkNode;
  allowFileUrls: boolean;
  openInNewTab: boolean;
  onContextMenu: (e: MouseEvent, link: LinkNode) => void;
  /** 存在即处于排序态：卡片可拖动、点击不跳转 */
  drag?: BookmarkCardDrag;
}

/**
 * 书签卡片：<a href> 天然支持「点击当前页打开、Ctrl/Cmd+点击与中键后台新标签页」。
 * 不安全协议（javascript: 等）不渲染 href，标记「已拦截」。
 */
export function BookmarkCard({ link, allowFileUrls, openInNewTab, onContextMenu, drag }: BookmarkCardProps) {
  const safe = isSafeUrl(link.url, allowFileUrls);
  const displayTitle = link.title || link.domain || link.url;
  const dropEdge = drag?.dropEdge;

  return (
    <div className={`cell${dropEdge ? ` drop-${dropEdge}` : ''}`} role="listitem">
      <a
        className={`card${safe ? '' : ' blocked'}${drag?.dragging ? ' dragging' : ''}`}
        href={safe ? link.url : undefined}
        target={safe && openInNewTab ? '_blank' : undefined}
        /* 无 href 的 <a> 不可聚焦：补 link 语义与禁用状态，保证键盘和读屏可达 */
        role="link"
        tabIndex={safe ? undefined : 0}
        aria-disabled={safe ? undefined : true}
        title={drag ? `按住拖动调整顺序\n${link.title}` : `${link.title}\n${link.url}`}
        aria-label={displayTitle}
        draggable={drag ? true : undefined}
        onDragStart={drag?.onDragStart}
        onDragOver={drag?.onDragOver}
        onDrop={drag?.onDrop}
        onDragEnd={drag?.onDragEnd}
        onClick={(e) => {
          // 排序态下点击只用于拖动前的按压，不触发链接跳转
          if (!safe || drag) e.preventDefault();
        }}
        onAuxClick={(e) => {
          // 中键在非扩展页签中会打开新标签页；排序态下同样不响应
          if (drag) e.preventDefault();
        }}
        onContextMenu={(e) => onContextMenu(e, link)}
      >
        <Favicon link={link} />
        <span className="card-title">{displayTitle}</span>
        {!safe && <span className="card-blocked">已拦截</span>}
      </a>
    </div>
  );
}
