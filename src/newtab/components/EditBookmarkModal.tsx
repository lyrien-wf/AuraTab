import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent, KeyboardEvent as ReactKeyboardEvent, ReactNode } from 'react';
import {
  buildFolderOptions,
  findFolderPath,
  planBookmarkEdit,
  type BookmarkEditDraft,
  type BookmarkEditErrors,
  type BookmarkEditPlan,
  type BookmarkFolderOption,
} from '../../core/bookmarkEdit';
import { createBookmarkFolder, getTree } from '../../core/chrome';
import type { LinkNode } from '../../core/types';
import { isSafeUrl } from '../../core/url';
import { describeError } from '../../ui/BootError';

interface EditBookmarkModalProps {
  link: LinkNode;
  allowFileUrls: boolean;
  onClose: () => void;
  /** 保存成功由父组件关闭弹窗；抛错时弹窗保留并展示原因 */
  onSave: (plan: BookmarkEditPlan) => Promise<void>;
  /** 标题与主按钮文案：独立编辑窗口在新增模式下会传入「添加书签 / 添加」 */
  heading?: string;
  saveLabel?: string;
}

/** 把刚创建的文件夹插入本地目录树，避免为了刷新列表再发一次 getTree */
function insertFolder(
  roots: BookmarkFolderOption[],
  parentId: string,
  child: BookmarkFolderOption,
): BookmarkFolderOption[] {
  return roots.map((folder) => {
    if (folder.id === parentId) {
      return { ...folder, children: [...folder.children, child] };
    }
    return { ...folder, children: insertFolder(folder.children, parentId, child) };
  });
}

function FolderIcon() {
  return (
    <svg className="edit-folder-icon" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
      <path
        d="M3.5 7.5A2.5 2.5 0 0 1 6 5h4l2 2h6.5A2.5 2.5 0 0 1 21 9.5v7A2.5 2.5 0 0 1 18.5 19h-12A2.5 2.5 0 0 1 4 16.5v-9Z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function StarIcon() {
  return (
    <svg className="edit-folder-icon" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
      <path
        d="m12 3.5 2.7 5.5 6 .9-4.35 4.24 1.03 5.98L12 17.3l-5.38 2.82 1.03-5.98L3.3 9.9l6-.9L12 3.5Z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function ChevronIcon({ open }: { open: boolean }) {
  return (
    <svg
      className={`edit-folder-chevron${open ? ' open' : ''}`}
      viewBox="0 0 24 24"
      width="13"
      height="13"
      aria-hidden="true"
    >
      <path d="m9 5 7 7-7 7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/**
 * 编辑书签弹窗（参照 Edge「编辑收藏夹」）：名称、URL、目标文件夹树、新建文件夹。
 * 只负责表单与校验；写回浏览器书签由父组件传入的 onSave 完成。
 */
export function EditBookmarkModal({
  link,
  allowFileUrls,
  onClose,
  onSave,
  heading = '编辑收藏夹',
  saveLabel = '保存',
}: EditBookmarkModalProps) {
  const [title, setTitle] = useState(link.title);
  const [url, setUrl] = useState(link.url);
  const [folders, setFolders] = useState<BookmarkFolderOption[] | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [selectedFolderId, setSelectedFolderId] = useState<string | null>(link.parentId);
  const [folderLoadError, setFolderLoadError] = useState<string | null>(null);
  const [folderError, setFolderError] = useState<string | null>(null);
  const [folderNonce, setFolderNonce] = useState(0);
  const [errors, setErrors] = useState<BookmarkEditErrors>({});
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [creating, setCreating] = useState(false);
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState('新建文件夹');

  const dialogRef = useRef<HTMLDivElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const newFolderRef = useRef<HTMLInputElement>(null);
  const loadedRef = useRef(false);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  // 打开时聚焦名称并全选；关闭时尽量把焦点还给打开前的元素
  useEffect(() => {
    previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    nameRef.current?.focus();
    nameRef.current?.select();
    return () => {
      const previous = previousFocusRef.current;
      if (previous && document.contains(previous)) previous.focus();
    };
  }, []);

  useEffect(() => {
    if (!creating) return;
    newFolderRef.current?.focus();
    newFolderRef.current?.select();
  }, [creating]);

  const applyFolders = useCallback(
    (next: BookmarkFolderOption[], preferId: string | null) => {
      const exists = (id: string | null | undefined): id is string =>
        !!id && findFolderPath(next, id) !== null;
      const initial = !loadedRef.current;
      loadedRef.current = true;
      if (!exists(link.parentId)) {
        setFolderError('原文件夹不存在，请重新选择一个文件夹');
      }

      setFolders(next);
      setSelectedFolderId((prev) => {
        if (exists(preferId)) return preferId;
        if (exists(prev)) return prev;
        return null;
      });
      setExpanded((prev) => {
        const nextExpanded = new Set<string>();
        if (initial) {
          // 只展开当前目录的祖先，让选中项可见；当前目录自身保持截图里的折叠观感
          const path = findFolderPath(next, link.parentId);
          for (const folder of path?.slice(0, -1) ?? []) nextExpanded.add(folder.id);
        } else {
          for (const id of prev) if (exists(id)) nextExpanded.add(id);
        }
        return nextExpanded;
      });
    },
    [link.parentId],
  );

  useEffect(() => {
    let alive = true;
    setFolders(null);
    setFolderLoadError(null);
    setFolderError(null);
    void (async () => {
      try {
        const [root] = await getTree();
        if (!alive) return;
        applyFolders(buildFolderOptions(root?.children ?? []), null);
      } catch (err) {
        if (!alive) return;
        console.error('[AuraTab] 加载编辑文件夹列表失败：', err);
        setFolderLoadError(describeError(err));
      }
    })();
    return () => {
      alive = false;
    };
  }, [applyFolders, folderNonce]);

  const requestClose = () => {
    if (!saving) onClose();
  };

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (saving || creating || creatingFolder || !folders || !selectedFolderId) return;
    const draft: BookmarkEditDraft = { title, url, parentId: selectedFolderId };
    const plan = planBookmarkEdit(link, draft, allowFileUrls);
    setErrors(plan.errors);
    setSaveError(null);
    if (plan.errors.title || plan.errors.url || plan.errors.folder) return;

    setSaving(true);
    try {
      await onSave(plan);
    } catch (err) {
      console.error('[AuraTab] 保存书签修改失败：', err);
      setSaveError(describeError(err));
    } finally {
      setSaving(false);
    }
  };

  const toggleFolder = (id: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleCreateFolder = async () => {
    if (!selectedFolderId || creatingFolder || saving) return;
    const name = newFolderName.trim();
    if (!name) {
      setFolderError('请输入文件夹名称');
      newFolderRef.current?.focus();
      return;
    }

    const parentId = selectedFolderId;
    setCreatingFolder(true);
    setFolderError(null);
    try {
      const created = await createBookmarkFolder(parentId, name);
      if (!created?.id) throw new Error('新建文件夹失败：浏览器未返回文件夹 ID');
      const newFolder: BookmarkFolderOption = {
        id: created.id,
        title: created.title || name,
        parentId,
        children: [],
        favorites: false,
      };
      setFolders((prev) => (prev ? insertFolder(prev, parentId, newFolder) : prev));
      setExpanded((prev) => new Set(prev).add(parentId));
      setSelectedFolderId(created.id);
      setCreating(false);
      setNewFolderName('新建文件夹');
      setErrors((prev) => ({ ...prev, folder: undefined }));
    } catch (err) {
      console.error('[AuraTab] 新建文件夹失败：', err);
      setFolderError(describeError(err));
    } finally {
      setCreatingFolder(false);
    }
  };

  const handleDialogKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      if (e.defaultPrevented || saving) return;
      e.preventDefault();
      e.stopPropagation();
      onClose();
      return;
    }
    if (e.key !== 'Tab') return;
    const focusables = Array.from(
      dialogRef.current?.querySelectorAll<HTMLElement>(
        'button:not(:disabled), input:not(:disabled), [href], [tabindex]:not([tabindex="-1"])',
      ) ?? [],
    ).filter((el) => el.getAttribute('aria-hidden') !== 'true');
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

  const renderFolderNodes = (nodes: BookmarkFolderOption[], depth: number): ReactNode[] => {
    const out: ReactNode[] = [];
    for (const folder of nodes) {
      const hasChildren = folder.children.length > 0;
      const isOpen = expanded.has(folder.id);
      const isSelected = selectedFolderId === folder.id;
      const locked = saving || creatingFolder;
      out.push(
        <div
          key={folder.id}
          role="treeitem"
          aria-level={depth + 1}
          aria-selected={isSelected}
          aria-expanded={hasChildren ? isOpen : undefined}
          className={`edit-folder-node${isSelected ? ' selected' : ''}`}
        >
          <div className="edit-folder-row" style={{ paddingLeft: 6 + depth * 18 }}>
            <button
              type="button"
              className={`edit-folder-toggle${hasChildren ? '' : ' empty'}`}
              disabled={!hasChildren || locked}
              aria-label={`${isOpen ? '折叠' : '展开'} ${folder.title}`}
              onClick={() => toggleFolder(folder.id)}
            >
              <ChevronIcon open={isOpen} />
            </button>
            <button
              type="button"
              className="edit-folder-pick"
              aria-pressed={isSelected}
              disabled={locked}
              title={folder.title}
              onClick={() => {
                setSelectedFolderId(folder.id);
                setErrors((prev) => ({ ...prev, folder: undefined }));
                if (folderError) setFolderError(null);
              }}
            >
              {folder.favorites ? <StarIcon /> : <FolderIcon />}
              <span>{folder.title}</span>
            </button>
          </div>
          {isSelected && creating && (
            <div className="edit-new-folder-row" style={{ paddingLeft: 6 + (depth + 1) * 18 + 26 }}>
              <input
                ref={newFolderRef}
                className="edit-input edit-new-folder-input"
                type="text"
                value={newFolderName}
                aria-label="新建文件夹名称"
                placeholder="文件夹名称"
                maxLength={120}
                disabled={creatingFolder}
                onChange={(e) => {
                  setNewFolderName(e.target.value);
                  if (folderError) setFolderError(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    e.stopPropagation();
                    void handleCreateFolder();
                  } else if (e.key === 'Escape') {
                    e.preventDefault();
                    e.stopPropagation();
                    if (!creatingFolder) {
                      setCreating(false);
                      setFolderError(null);
                    }
                  }
                }}
              />
            </div>
          )}
        </div>,
      );
      if (hasChildren && isOpen) out.push(...renderFolderNodes(folder.children, depth + 1));
    }
    return out;
  };

  const blockedUrl =
    !!url.trim() && url.trim() === link.url.trim() && !isSafeUrl(url, allowFileUrls);

  return (
    <div
      className="edit-overlay"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) requestClose();
      }}
    >
      <div
        className="edit-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="edit-bookmark-title"
        ref={dialogRef}
        onKeyDown={handleDialogKeyDown}
      >
        <form className="edit-form" onSubmit={handleSubmit} noValidate>
          <h2 id="edit-bookmark-title">{heading}</h2>

          <div className="edit-field">
            <label htmlFor="edit-bookmark-name">名称</label>
            <input
              ref={nameRef}
              id="edit-bookmark-name"
              className="edit-input"
              type="text"
              value={title}
              disabled={saving}
              autoComplete="off"
              aria-invalid={!!errors.title}
              onChange={(e) => {
                setTitle(e.target.value);
                if (errors.title) setErrors((prev) => ({ ...prev, title: undefined }));
              }}
            />
            {errors.title && <p className="edit-error" role="alert">{errors.title}</p>}
          </div>

          <div className="edit-field">
            <label htmlFor="edit-bookmark-url">URL</label>
            <input
              id="edit-bookmark-url"
              className="edit-input"
              type="text"
              inputMode="url"
              value={url}
              disabled={saving}
              autoComplete="off"
              spellCheck={false}
              aria-invalid={!!errors.url}
              onChange={(e) => {
                setUrl(e.target.value);
                if (errors.url) setErrors((prev) => ({ ...prev, url: undefined }));
              }}
            />
            {errors.url && <p className="edit-error" role="alert">{errors.url}</p>}
            {!errors.url && blockedUrl && (
              <p className="edit-hint">当前链接协议不受支持；保持不变时书签仍会显示为「已拦截」。</p>
            )}
          </div>

          <div className="edit-field edit-folder-field">
            <span className="edit-field-label" id="edit-folder-label">文件夹</span>
            <div className="edit-folder-box" role="tree" aria-labelledby="edit-folder-label">
              {folders === null && folderLoadError === null && (
                <p className="edit-folder-state">正在加载文件夹…</p>
              )}
              {folders === null && folderLoadError !== null && (
                <div className="edit-folder-state error-state" role="alert">
                  <span>文件夹加载失败：{folderLoadError}</span>
                  <button type="button" className="link-btn" onClick={() => setFolderNonce((n) => n + 1)}>
                    重试
                  </button>
                </div>
              )}
              {folders !== null && folders.length === 0 && (
                <p className="edit-folder-state">未检测到可用的文件夹。</p>
              )}
              {folders !== null && renderFolderNodes(folders, 0)}
            </div>
            {(errors.folder || folderError) && (
              <p className="edit-error" role="alert">{errors.folder ?? folderError}</p>
            )}
            {folders !== null && folderLoadError === null && (
              <p className="edit-hint">
                新建文件夹会创建在当前选中的文件夹下；取消编辑不会删除已经新建的文件夹。
              </p>
            )}
          </div>

          {saveError && <p className="edit-error" role="alert">保存失败：{saveError}</p>}

          <div className="edit-actions">
            <button
              type="button"
              className="btn ghost edit-new-folder"
              disabled={!folders || !!folderLoadError || saving || creating || creatingFolder}
              onClick={() => {
                setCreating(true);
                setFolderError(null);
              }}
            >
              新建文件夹
            </button>
            <div className="edit-action-buttons">
              <button
                type="submit"
                className="btn primary edit-save"
                disabled={!folders || !selectedFolderId || saving || creating || creatingFolder}
              >
                {saving ? `${saveLabel}中…` : saveLabel}
              </button>
              <button type="button" className="btn ghost" disabled={saving} onClick={requestClose}>
                取消
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
