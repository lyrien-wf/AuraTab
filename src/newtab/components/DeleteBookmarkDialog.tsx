import { useEffect, useRef } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import type { LinkNode } from '../../core/types';

interface DeleteBookmarkDialogProps {
  link: LinkNode;
  deleting: boolean;
  /** 例如「10 秒内可撤回」；为空时不显示撤回提示 */
  undoHint: string;
  onCancel: () => void;
  onConfirm: () => void;
}

/**
 * 删除书签的二次确认弹窗：默认聚焦「取消」，Esc / 遮罩 / 取消按钮都可退出；
 * 删除中禁用全部操作，避免重复提交。
 */
export function DeleteBookmarkDialog({
  link,
  deleting,
  undoHint,
  onCancel,
  onConfirm,
}: DeleteBookmarkDialogProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const displayTitle = link.title || link.domain || link.url;

  useEffect(() => {
    previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    cancelRef.current?.focus();
    return () => {
      const previous = previousFocusRef.current;
      if (previous && document.contains(previous)) previous.focus();
    };
  }, []);

  const handleKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      if (deleting) return;
      e.preventDefault();
      e.stopPropagation();
      onCancel();
      return;
    }
    if (e.key !== 'Tab') return;
    const focusables = Array.from(
      dialogRef.current?.querySelectorAll<HTMLElement>('button:not(:disabled)') ?? [],
    );
    if (focusables.length === 0) {
      e.preventDefault();
      return;
    }
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };

  return (
    <div
      className="edit-overlay"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !deleting) onCancel();
      }}
    >
      <div
        className="confirm-dialog"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="delete-bookmark-title"
        aria-describedby="delete-bookmark-desc"
        ref={dialogRef}
        onKeyDown={handleKeyDown}
      >
        <h2 id="delete-bookmark-title">删除书签？</h2>
        <p id="delete-bookmark-desc" className="confirm-desc">
          将从浏览器收藏夹中删除 <strong>「{displayTitle}」</strong>。
        </p>
        <p className="confirm-note">
          {undoHint ? `${undoHint}；` : ''}删除会同步到已开启的浏览器账号书签同步。
        </p>
        <div className="confirm-actions">
          <button
            ref={cancelRef}
            type="button"
            className="btn ghost"
            disabled={deleting}
            onClick={onCancel}
          >
            取消
          </button>
          <button
            type="button"
            className="btn confirm-delete-btn"
            disabled={deleting}
            onClick={onConfirm}
          >
            {deleting ? '删除中…' : '删除'}
          </button>
        </div>
      </div>
    </div>
  );
}
