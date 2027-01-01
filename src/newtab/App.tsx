import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from 'react';
import { saveBookmarkEdit } from '../core/bookmarkActions';
import type { BookmarkEditPlan } from '../core/bookmarkEdit';
import { loadModel } from '../core/bookmarks';
import {
  createBookmark,
  getBookmarkChildren,
  moveBookmark,
  onBookmarksDirty,
  openNewTab,
  openOptionsPage,
  removeBookmark,
} from '../core/chrome';
import { bookmarkMoveIndex, reorderLinks } from '../core/reorder';
import type { DropPosition } from '../core/reorder';
import { ENGINE_LABELS, buildSearchUrl, isEngineQuery, searchLinks, stripEnginePrefix } from '../core/search';
import { affectsBookmarkModel, loadSettings, onSettingsChanged, saveSettings } from '../core/settings';
import { loadSnapshot, loadUI, saveSnapshot, saveUI } from '../core/snapshot';
import { initTheme } from '../core/theme';
import type { BookmarkModel, LinkNode, Settings } from '../core/types';
import { isSafeUrl, navigateCurrent } from '../core/url';
import { BootError, describeError } from '../ui/BootError';
import { BookmarkGrid, type GridUndoSlot } from './components/BookmarkGrid';
import { Clock } from './components/Clock';
import { ContextMenu } from './components/ContextMenu';
import { DeleteBookmarkDialog } from './components/DeleteBookmarkDialog';
import { EditBookmarkModal } from './components/EditBookmarkModal';
import { FolderTree } from './components/FolderTree';
import { SearchBox } from './components/SearchBox';

const MIN_SIDEBAR = 240;
const MAX_SIDEBAR = 420;
const DEFAULT_SIDEBAR = 260;
/** 双击保护窗口：与浏览器双击判定时长对齐，窗口内的再次点击视为"展开"而非切换选中 */
const CLICK_GUARD_MS = 500;
/** 删除后原位撤回提示的保留时间 */
const UNDO_DELETE_TIMEOUT_MS = 10_000;
const UNDO_DELETE_HINT = '10 秒内可撤回';

interface PendingDelete {
  link: LinkNode;
  /** 删除前在当前网格中的下标（不含临时撤回占位） */
  index: number;
  /** 删除发生时的视图标识（当前目录或当前搜索词） */
  viewKey: string;
}

interface UndoDelete {
  key: number;
  link: LinkNode;
  /** 在原网格中的显示下标 */
  displayIndex: number;
  viewKey: string;
  /** 删除前在浏览器完整 children 中的下标（含子文件夹） */
  originalIndex: number;
  expiresAt: number;
}

function clampWidth(w: number): number {
  return Math.min(MAX_SIDEBAR, Math.max(MIN_SIDEBAR, Math.round(w)));
}

export default function App() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [model, setModel] = useState<BookmarkModel | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [sidebarWidth, setSidebarWidth] = useState(DEFAULT_SIDEBAR);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [menu, setMenu] = useState<{ x: number; y: number; link: LinkNode } | null>(null);
  const [editingLink, setEditingLink] = useState<LinkNode | null>(null);
  const [pendingDelete, setPendingDelete] = useState<PendingDelete | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [undoDelete, setUndoDelete] = useState<UndoDelete | null>(null);
  const [undoingDelete, setUndoingDelete] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [bootError, setBootError] = useState<string | null>(null);
  /** 取消选中瞬间冻结的书签网格快照，用于向下淡出 */
  const [exitingGrid, setExitingGrid] = useState<{
    links: LinkNode[];
    left: number;
    top: number;
    width: number;
  } | null>(null);
  /** 重试计数：变化即重新执行一次启动流程 */
  const [bootNonce, setBootNonce] = useState(0);
  /** 排序态：侧栏「调整顺序」开启后，右侧书签卡片可拖动 */
  const [reorderMode, setReorderMode] = useState(false);
  /** 正在把拖拽后的新顺序写回浏览器书签（期间不允许再次拖动） */
  const [reordering, setReordering] = useState(false);

  const searchRef = useRef<HTMLInputElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const dockRef = useRef<HTMLDivElement>(null);
  const heroRef = useRef<HTMLDivElement>(null);
  const treeScrollRef = useRef<HTMLDivElement>(null);
  /** 切换前时钟 / 搜索框的视口位置，用于滑动过渡 */
  const flipFromRef = useRef<{ hero: number; dock: number } | null>(null);
  /** 目录点击守卫：记录上次点击用于双击保护 */
  const clickGuardRef = useRef<{ id: string; at: number; timer?: number } | null>(null);
  /** 排序写回的重入保护（state 更新前的同步锁） */
  const reorderingRef = useRef(false);
  const undoSeqRef = useRef(0);
  const settingsRef = useRef<Settings | null>(null);
  settingsRef.current = settings;

  /** 重新加载模型，尽量保留当前选中目录；失败时保留旧模型并提示，不打断已渲染的界面 */
  const reloadModel = useCallback(async (s: Settings) => {
    try {
      const m = await loadModel(s);
      setModel(m);
      void saveSnapshot(m, s);
      setSelectedId((prev) => {
        if (prev && m.folderIndex.has(prev)) return prev;
        // 默认目录不存在时不自动选中第一个根，回到「未选中」的居中搜索状态
        return [s.defaultFolderId].find((id) => id && m.folderIndex.has(id)) ?? null;
      });
    } catch (err) {
      console.error('[AuraTab] 书签刷新失败：', err);
      setToast('书签刷新失败，请稍后重试');
    }
  }, []);

  /* 启动：设置 → 上次 UI 状态 → 快照先渲染 → 真实模型替换（消除白屏）。
     任何一步失败都不能停在「正在加载」上：捕获后交给 BootError 兜底界面 + 重试。 */
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const s = await loadSettings();
        if (!alive) return;
        setSettings(s);

        const ui = await loadUI();
        if (!alive) return;
        if (ui.sidebarWidth) setSidebarWidth(clampWidth(ui.sidebarWidth));

        const snapshot = await loadSnapshot(s);
        if (alive && snapshot) setModel(snapshot);

        const m = await loadModel(s);
        if (!alive) return;
        setModel(m);
        void saveSnapshot(m, s);

        // 无默认目录、也无上次浏览目录时保持未选中：主页只显示居中的搜索框
        const initial = [s.defaultFolderId, ui.lastFolderId].find((id) => id && m.folderIndex.has(id)) ?? null;
        setSelectedId(initial);
      } catch (err) {
        if (!alive) return;
        console.error('[AuraTab] 初始化失败：', err);
        setBootError(describeError(err));
      }
    })();
    return () => {
      alive = false;
    };
  }, [bootNonce]);

  /* 订阅：后台书签失效广播 + 设置页保存 */
  useEffect(() => {
    const offDirty = onBookmarksDirty(() => {
      const s = settingsRef.current;
      if (s) void reloadModel(s);
    });
    const offSettings = onSettingsChanged((s) => {
      const prev = settingsRef.current;
      setSettings(s);
      settingsRef.current = s;
      // 仅当影响书签模型的字段变化时才重载全树；其余设置与自身写入的回声只更新状态
      if (!prev || affectsBookmarkModel(prev, s)) void reloadModel(s);
    });
    return () => {
      offDirty();
      offSettings();
    };
  }, [reloadModel]);

  /* 主题：只在主题值变化时重新初始化（settings 对象身份变化频繁，不应重复初始化） */
  useEffect(() => (settings ? initTheme(settings.theme) : undefined), [settings?.theme]);

  /* 选中目录持久化 + 切换时回到顶部 */
  useEffect(() => {
    if (selectedId) void saveUI({ lastFolderId: selectedId });
    contentRef.current?.scrollTo({ top: 0 });
  }, [selectedId]);

  /* 全局快捷键：/ 聚焦搜索，Esc 关菜单/抽屉 */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (editingLink || pendingDelete) return;
      const t = e.target as HTMLElement | null;
      const typing = !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable);
      if (e.key === '/' && !typing) {
        e.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
      } else if (e.key === 'Escape') {
        if (menu) setMenu(null);
        else if (drawerOpen) setDrawerOpen(false);
        else if (reorderMode) setReorderMode(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [menu, drawerOpen, reorderMode, editingLink, pendingDelete]);

  /* toast 自动消失 */
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 1600);
    return () => clearTimeout(timer);
  }, [toast]);

  /* 删除后的原位撤回占位：到时间自动收起；撤回提示被替换时旧定时器随之清理 */
  useEffect(() => {
    if (!undoDelete) return;
    const remaining = undoDelete.expiresAt - Date.now();
    if (remaining <= 0) {
      setUndoDelete(null);
      return;
    }
    const timer = window.setTimeout(() => {
      setUndoDelete((current) => (current?.key === undoDelete.key ? null : current));
    }, remaining);
    return () => window.clearTimeout(timer);
  }, [undoDelete]);

  /* 搜索派生状态 */
  const engineMode = isEngineQuery(query);
  const results = useMemo(() => {
    if (!model || !query.trim() || engineMode) return null;
    return searchLinks(model, query, {
      scope: settings?.searchScope ?? 'all',
      selectedFolderId: selectedId,
    });
  }, [model, query, engineMode, settings?.searchScope, selectedId]);
  const searching = results !== null;
  /** 未选中任何目录且未在搜索：主页只显示居中的搜索框 */
  const landing = !searching && !selectedId;
  const visibleLinks = searching
    ? results!
    : model && selectedId
      ? (model.linksByFolder.get(selectedId) ?? [])
      : [];
  /** 当前网格视图标识：删除后的撤回占位只在同一目录 / 同一搜索词下显示 */
  const viewKey = searching
    ? `search:${query.trim().toLowerCase()}`
    : selectedId
      ? `folder:${selectedId}`
      : null;
  /** 可进入 / 保持排序态：已选中目录、未在搜索、当前目录至少两条直接书签 */
  const canReorder = !!selectedId && !searching && !query.trim() && visibleLinks.length > 1;

  /* 搜索 / 取消选中 / 目录内书签不足两条时，自动退出排序态 */
  useEffect(() => {
    if (reorderMode && !canReorder) setReorderMode(false);
  }, [reorderMode, canReorder]);

  /* 选中 / 取消选中时，让时钟与搜索框从原位置平滑滑动到新位置（可配置，尊重减少动效偏好） */
  useLayoutEffect(() => {
    const from = flipFromRef.current;
    flipFromRef.current = null;
    if (!from || !settings?.landingAnimation) return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const moving: HTMLElement[] = [];
    const pairs: [HTMLElement | null, number][] = [
      [heroRef.current, from.hero],
      [dockRef.current, from.dock],
    ];
    for (const [el, fromTop] of pairs) {
      if (!el) continue;
      const dy = fromTop - el.getBoundingClientRect().top;
      if (Math.abs(dy) < 1) continue;
      el.style.transition = 'none';
      el.style.transform = `translateY(${dy}px)`;
      moving.push(el);
    }
    if (!moving.length) return;
    requestAnimationFrame(() => {
      for (const el of moving) {
        el.style.transition = 'transform 200ms cubic-bezier(0.22, 0.61, 0.36, 1)';
        el.style.transform = '';
      }
      window.setTimeout(() => {
        for (const el of moving) el.style.transition = '';
      }, 240);
    });
  }, [landing, settings?.landingAnimation]);

  const captureTopPositions = () => ({
    hero: heroRef.current?.getBoundingClientRect().top ?? 0,
    dock: dockRef.current?.getBoundingClientRect().top ?? 0,
  });

  /** 目录点击：含双击保护与取消选中的延迟，避免双击展开时右侧来回切换 */
  const handleFolderClick = (id: string) => {
    setQuery('');
    setDrawerOpen(false);
    const now = Date.now();
    const last = clickGuardRef.current;
    // 窗口内再次点击同一目录：视为双击展开，取消挂起的取消选中，不改变右侧选中态
    if (last && last.id === id && now - last.at < CLICK_GUARD_MS) {
      if (last.timer) clearTimeout(last.timer);
      clickGuardRef.current = { id, at: now };
      return;
    }
    if (last?.timer) clearTimeout(last.timer);
    if (id === selectedId) {
      // 取消选中延迟到双击窗口之后：双击展开时可以有取消的机会
      const timer = window.setTimeout(() => {
        // 冻结当前网格位置做向下淡出（超大目录直接切换，避免瞬时创建大量节点）
        const gridEl = contentRef.current?.querySelector<HTMLElement>(':scope > .grid');
        if (settings?.bookmarkFade && gridEl && visibleLinks.length > 0 && visibleLinks.length <= 300) {
          const rect = gridEl.getBoundingClientRect();
          setExitingGrid({ links: visibleLinks, left: rect.left, top: rect.top, width: rect.width });
          window.setTimeout(() => setExitingGrid(null), 100);
        }
        flipFromRef.current = captureTopPositions();
        setSelectedId(null);
        void saveUI({ lastFolderId: undefined });
        clickGuardRef.current = null;
      }, CLICK_GUARD_MS);
      clickGuardRef.current = { id, at: now, timer };
      return;
    }
    // 从居中态进入书签视图才需要滑动过渡
    setExitingGrid(null);
    flipFromRef.current = selectedId ? null : captureTopPositions();
    setSelectedId(id);
    clickGuardRef.current = { id, at: now };
  };

  /* 卸载时清理双击守卫的挂起定时器 */
  useEffect(
    () => () => {
      if (clickGuardRef.current?.timer) clearTimeout(clickGuardRef.current.timer);
    },
    [],
  );

  /* 搜索框置顶：时钟区完全滚出视口后给 dock 加 .stuck（窄屏避开悬浮控件 + 悬浮阴影） */
  useEffect(() => {
    const dock = dockRef.current;
    const scroller = contentRef.current;
    const hero = scroller?.querySelector('.hero');
    if (!dock || !scroller || !hero) return;
    const io = new IntersectionObserver(([entry]) => dock.classList.toggle('stuck', !entry.isIntersecting), {
      root: scroller,
    });
    io.observe(hero);
    return () => io.disconnect();
  }, [settings, model, landing]);

  /* 搜索态进入 / 结果更新 / 退出搜索都回到顶部，避免结果被滚动位置顶出视口 */
  const wasSearching = useRef(false);
  useEffect(() => {
    const searchingNow = results !== null;
    if (searchingNow || wasSearching.current) contentRef.current?.scrollTo({ top: 0 });
    wasSearching.current = searchingNow;
  }, [results]);

  /** 联网搜索：按设置决定当前标签页跳转或新标签页打开 */
  const goWebSearch = (q: string) => {
    if (!settings) return;
    const url = buildSearchUrl(settings, q);
    if (settings.searchInNewTab) openNewTab(url);
    else location.href = url;
  };

  const handleSearchEnter = () => {
    if (!settings) return;
    const raw = query.trim();
    if (!raw) return;
    if (engineMode) {
      const q = stripEnginePrefix(raw);
      if (q) goWebSearch(q);
      return;
    }
    // 有结果 → 打开第一条（遵循"新标签页打开书签"设置）；无结果 → 走搜索引擎
    if (results && results.length > 0) {
      const url = results[0].url;
      if (settings.openInNewTab && isSafeUrl(url, settings.allowFileUrls)) openNewTab(url);
      else navigateCurrent(url, settings.allowFileUrls);
      return;
    }
    goWebSearch(raw);
  };

  /* 侧栏拖拽调宽（240–420）。用 Pointer Capture 保证指针移出窗口或被中断时也能正常收尾 */
  const startResize = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const startX = e.clientX;
    const startW = sidebarWidth;
    let latest = startW;
    const onMove = (ev: PointerEvent) => {
      latest = clampWidth(startW + ev.clientX - startX);
      setSidebarWidth(latest);
    };
    const onUp = (ev: PointerEvent) => {
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', onUp);
      el.removeEventListener('pointercancel', onUp);
      if (el.hasPointerCapture(ev.pointerId)) el.releasePointerCapture(ev.pointerId);
      document.body.style.userSelect = '';
      void saveUI({ sidebarWidth: latest });
    };
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerup', onUp);
    el.addEventListener('pointercancel', onUp);
    document.body.style.userSelect = 'none';
  };

  const handleCardContextMenu = useCallback((e: ReactMouseEvent, link: LinkNode) => {
    e.preventDefault();
    setMenu({ x: e.clientX, y: e.clientY, link });
  }, []);

  /** 右键「编辑」：退出排序态并打开编辑弹窗 */
  const handleEditBookmark = useCallback((link: LinkNode) => {
    setMenu(null);
    setReorderMode(false);
    setExitingGrid(null);
    setEditingLink(link);
  }, []);

  /**
   * 把编辑结果写回浏览器书签并立即重载模型。
   * 更新与移动不是浏览器事务：失败也可能已经写入一部分，所以 catch 里同样重读真实书签树。
   */
  const handleSaveEdit = useCallback(
    async (plan: BookmarkEditPlan) => {
      const s = settingsRef.current;
      const link = editingLink;
      if (!s || !link) throw new Error('书签编辑状态已失效，请重新打开编辑窗口');
      let wrote = false;
      try {
        wrote = await saveBookmarkEdit(link.id, plan);
      } catch (err) {
        await reloadModel(s);
        throw err;
      }
      if (wrote) await reloadModel(s);
      setEditingLink(null);
      if (wrote) setToast('书签已更新');
    },
    [editingLink, reloadModel],
  );

  /** 右键「删除」：先记录当前网格位置，弹出二次确认，不直接删除 */
  const handleRequestDelete = (link: LinkNode) => {
    const index = visibleLinks.findIndex((item) => item.id === link.id);
    if (!viewKey || index < 0) return;
    setMenu(null);
    setReorderMode(false);
    setExitingGrid(null);
    setPendingDelete({ link, index, viewKey });
  };

  /**
   * 确认删除：先记录书签在原目录完整 children 中的下标，再调用浏览器删除；
   * 成功后在当前网格的原下标处放置撤回占位。
   */
  const handleConfirmDelete = useCallback(
    async () => {
      const s = settingsRef.current;
      const pending = pendingDelete;
      if (!s || !pending || deleting) return;
      setDeleting(true);
      try {
        const children = await getBookmarkChildren(pending.link.parentId);
        const originalIndex = children.findIndex((node) => node.id === pending.link.id);
        if (originalIndex < 0) {
          await reloadModel(s);
          setPendingDelete(null);
          setToast('书签已不存在');
          return;
        }
        await removeBookmark(pending.link.id);
        await reloadModel(s);
        undoSeqRef.current += 1;
        setUndoDelete({
          key: undoSeqRef.current,
          link: pending.link,
          displayIndex: pending.index,
          viewKey: pending.viewKey,
          originalIndex,
          expiresAt: Date.now() + UNDO_DELETE_TIMEOUT_MS,
        });
        setPendingDelete(null);
      } catch (err) {
        console.error('[AuraTab] 删除书签失败：', err);
        await reloadModel(s);
        setPendingDelete(null);
        setToast('删除失败，请重试');
      } finally {
        setDeleting(false);
      }
    },
    [deleting, pendingDelete, reloadModel],
  );

  /** 撤回删除：按原目录、原 children 下标重新创建书签 */
  const handleUndoDelete = useCallback(
    async () => {
      const s = settingsRef.current;
      const deleted = undoDelete;
      if (!s || !deleted || undoingDelete) return;
      setUndoingDelete(true);
      try {
        const children = await getBookmarkChildren(deleted.link.parentId);
        const index = Math.min(deleted.originalIndex, children.length);
        await createBookmark({
          parentId: deleted.link.parentId,
          title: deleted.link.title,
          url: deleted.link.url,
          index,
        });
        await reloadModel(s);
        setUndoDelete(null);
        setToast('已撤回删除');
      } catch (err) {
        console.error('[AuraTab] 撤回删除失败：', err);
        await reloadModel(s);
        setToast('撤回失败，请重试');
      } finally {
        setUndoingDelete(false);
      }
    },
    [reloadModel, undoDelete, undoingDelete],
  );

  const handleDismissUndo = () => {
    if (!undoingDelete) setUndoDelete(null);
  };

  /** 仅在原来的目录 / 搜索词视图中显示原位撤回占位，切走再回来仍可在时限内撤回 */
  const activeUndoSlot: GridUndoSlot | undefined =
    undoDelete && viewKey === undoDelete.viewKey && undoDelete.expiresAt > Date.now()
      ? {
          index: undoDelete.displayIndex,
          title: undoDelete.link.title || undoDelete.link.domain || undoDelete.link.url,
          hint: UNDO_DELETE_HINT,
          undoing: undoingDelete,
          onUndo: () => void handleUndoDelete(),
          onDismiss: handleDismissUndo,
        }
      : undefined;

  /** 页面上的快捷设置修改（搜索引擎）：本地立即生效并保存到本机存储 */
  const updateSetting = useCallback(async (patch: Partial<Settings>) => {
    const current = settingsRef.current;
    if (!current) return;
    const next = { ...current, ...patch };
    setSettings(next);
    settingsRef.current = next;
    await saveSettings(next);
  }, []);

  /**
   * 把拖拽结果写回浏览器书签（仅同目录内排序）。
   * 入参来自 BookmarkGrid：目标卡片 + 松手位置在其左 / 右半侧。
   */
  const handleReorder = async (draggedId: string, targetId: string, position: DropPosition) => {
    const s = settingsRef.current;
    const folderId = selectedId;
    if (!s || !folderId || reorderingRef.current) return;
    const links = model?.linksByFolder.get(folderId);
    if (!links) return;
    // UI 顺序没有变化（拖回原位等）时什么都不做，不触发书签 API
    if (!reorderLinks(links, draggedId, targetId, position)) return;

    reorderingRef.current = true;
    setReordering(true);
    try {
      // 真实子节点含未在右侧显示的子文件夹，必须在完整 children 上换算 index
      const children = await getBookmarkChildren(folderId);
      const index = bookmarkMoveIndex(children, draggedId, targetId, position);
      if (index === null) {
        // 书签树已经变化（书签被删 / 移动）：重读让界面回到真实状态
        await reloadModel(s);
        return;
      }
      await moveBookmark(draggedId, { parentId: folderId, index });
      // 立即以浏览器书签树为准刷新（SW 广播还会在 300ms 后再触发一次，结果相同）
      await reloadModel(s);
    } catch (err) {
      console.error('[AuraTab] 调整书签顺序失败：', err);
      setToast('顺序调整失败，请重试');
      void reloadModel(s);
    } finally {
      reorderingRef.current = false;
      setReordering(false);
    }
  };

  if (bootError) {
    return (
      <BootError
        title="书签加载失败"
        detail={bootError}
        onRetry={() => {
          setBootError(null);
          setBootNonce((n) => n + 1);
        }}
      />
    );
  }

  if (!settings || !model) {
    return (
      <div className="boot">
        <div className="boot-logo" aria-hidden="true" />
        <p>正在加载书签…</p>
      </div>
    );
  }

  const engineLabel = ENGINE_LABELS[settings.searchEngine];

  const renderEmptyState = () => {
    if (model.roots.length === 0) {
      return (
        <div className="empty-state">
          <p>尚未选择收藏夹根目录</p>
          <p className="empty-sub">在设置中勾选「收藏夹栏 / 书签栏」等根目录后，这里会展示你的书签。</p>
          <button className="btn primary" onClick={openOptionsPage}>
            打开设置
          </button>
        </div>
      );
    }
    if (searching) {
      return (
        <div className="empty-state">
          <p>没有找到匹配的书签</p>
          <p className="empty-sub">
            按 Enter 使用 {engineLabel} 搜索「{query.trim()}」
          </p>
        </div>
      );
    }
    const folder = selectedId ? model.folderIndex.get(selectedId) : undefined;
    if (folder && folder.children.length > 0) {
      return (
        <div className="empty-state">
          <p>该目录下没有书签</p>
          <p className="empty-sub">请从左侧选择子目录，或点击下方快捷跳转：</p>
          <div className="empty-children">
            {folder.children.map((child) => (
              <button key={child.id} className="chip" onClick={() => setSelectedId(child.id)}>
                {child.title}
                <span className="chip-count">{child.deepLinkCount}</span>
              </button>
            ))}
          </div>
        </div>
      );
    }
    return (
      <div className="empty-state">
        <p>{folder ? '该目录下没有书签' : '从左侧选择一个目录'}</p>
      </div>
    );
  };

  let reorderTitle = '调整书签顺序';
  if (reorderMode) reorderTitle = '完成书签顺序调整';
  else if (!selectedId) reorderTitle = '先选择一个目录，再调整书签顺序';
  else if (searching || query.trim()) reorderTitle = '清空搜索后再调整书签顺序';
  else if (visibleLinks.length <= 1) reorderTitle = '当前目录没有可调整顺序的书签';

  return (
    <div className="layout" data-drawer={drawerOpen ? 'open' : 'closed'}>
      <aside className="sidebar" style={{ width: sidebarWidth }} aria-label="收藏夹">
        <div className="sidebar-head">
          <span className="logo" aria-hidden="true" />
          <span className="app-name">AuraTab</span>
          <button className="icon-btn drawer-only" aria-label="关闭目录" onClick={() => setDrawerOpen(false)}>
            ✕
          </button>
        </div>
        <div className="sidebar-scroll" ref={treeScrollRef}>
          <FolderTree
            roots={model.roots}
            selectedId={selectedId}
            expandDepth={settings.treeDefaultExpandDepth}
            scrollParentRef={treeScrollRef}
            onSelect={handleFolderClick}
          />
        </div>
        <div className="sidebar-foot">
          <button className="btn ghost settings-btn" onClick={openOptionsPage}>
            <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true">
              <path
                d="M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Zm9 4-2 .3a7 7 0 0 1-.7 1.7l1.2 1.6-1.4 1.4-1.6-1.2a7 7 0 0 1-1.7.7L15 21h-2l-.3-2a7 7 0 0 1-1.7-.7l-1.6 1.2-1.4-1.4L9.2 16a7 7 0 0 1-.7-1.7L6 14v-2l2.5-.3a7 7 0 0 1 .7-1.7L8 8.4 9.4 7l1.6 1.2a7 7 0 0 1 1.7-.7L13 5h2l.3 2.5c.6.2 1.2.4 1.7.7L18.6 7 20 8.4l-1.2 1.6c.3.5.5 1.1.7 1.7L22 12Z"
                fill="currentColor"
              />
            </svg>
            设置
          </button>
          <button
            type="button"
            className={`btn ghost reorder-btn${reorderMode ? ' active' : ''}`}
            aria-pressed={reorderMode}
            aria-label={reorderMode ? '完成调整' : '调整顺序'}
            disabled={!canReorder || reordering}
            title={reorderTitle}
            onClick={() => {
              if (reorderMode) {
                setReorderMode(false);
              } else if (canReorder) {
                setDrawerOpen(false);
                setMenu(null);
                setExitingGrid(null);
                setReorderMode(true);
              }
            }}
          >
            <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true">
              <path
                d="M8 4v16m0 0-3-3m3 3 3-3m5-13v16m0 0-3-3m3 3 3-3"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
        </div>
      </aside>

      <div className="resizer" onPointerDown={startResize} role="separator" aria-orientation="vertical" />
      <div className="drawer-overlay" onClick={() => setDrawerOpen(false)} />

      <main className="main">
        <button className="icon-btn hamburger drawer-only" aria-label="打开目录" onClick={() => setDrawerOpen(true)}>
          <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
            <path d="M3 6h18v2H3V6Zm0 5h18v2H3v-2Zm0 5h18v2H3v-2Z" fill="currentColor" />
          </svg>
        </button>

        <div
          className={`content${landing ? ' landing' : ''}${settings.bookmarkFade ? ' bookmark-anim' : ''}`}
          ref={contentRef}
        >
          <div className="hero" ref={heroRef}>
            <Clock cfg={settings.clock} />
          </div>

          {/* 独立于时钟的 sticky 容器：下滑时搜索框固定在内容区顶部 */}
          <div className={`search-dock${settings.searchDockGlass ? ' glass' : ''}`} ref={dockRef}>
            <SearchBox
              query={query}
              onChange={setQuery}
              onEnter={handleSearchEnter}
              onEsc={() => {
                setQuery('');
                searchRef.current?.blur();
              }}
              engineMode={engineMode}
              engine={settings.searchEngine}
              onSelectEngine={(engine) => void updateSetting({ searchEngine: engine })}
              inputRef={searchRef}
            />
            {searching && (
              <div className="result-meta" aria-live="polite">
                共 {results!.length} 条结果
                <button className="link-btn" onClick={() => setQuery('')}>
                  清空
                </button>
              </div>
            )}
          </div>

          {/* 取消选中时向下淡出的网格快照（固定定位，不参与居中布局） */}
          {exitingGrid && landing && (
            <div
              className="grid-exit"
              aria-hidden="true"
              style={{ left: exitingGrid.left, top: exitingGrid.top, width: exitingGrid.width }}
            >
              <BookmarkGrid
                links={exitingGrid.links}
                perRow={settings.cardsPerRowHint}
                allowFileUrls={settings.allowFileUrls}
                openInNewTab={settings.openInNewTab}
                scrollParentRef={contentRef}
                onCardContextMenu={handleCardContextMenu}
              />
            </div>
          )}

          {reorderMode && canReorder && (
            <div className="reorder-hint" role="status">
              拖动书签卡片调整顺序（仅当前文件夹）；完成后再次点击排序按钮或按 Esc 退出
            </div>
          )}

          {!landing &&
            (visibleLinks.length > 0 || activeUndoSlot ? (
              <BookmarkGrid
                links={visibleLinks}
                perRow={settings.cardsPerRowHint}
                allowFileUrls={settings.allowFileUrls}
                openInNewTab={settings.openInNewTab}
                scrollParentRef={contentRef}
                onCardContextMenu={handleCardContextMenu}
                reorderMode={reorderMode}
                reordering={reordering}
                onReorder={handleReorder}
                undoSlot={activeUndoSlot}
              />
            ) : (
              renderEmptyState()
            ))}
        </div>
      </main>

      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          link={menu.link}
          allowFileUrls={settings.allowFileUrls}
          onClose={() => setMenu(null)}
          onToast={setToast}
          onEdit={handleEditBookmark}
          onDelete={handleRequestDelete}
        />
      )}
      {editingLink && (
        <EditBookmarkModal
          link={editingLink}
          allowFileUrls={settings.allowFileUrls}
          onClose={() => setEditingLink(null)}
          onSave={handleSaveEdit}
        />
      )}
      {pendingDelete && (
        <DeleteBookmarkDialog
          link={pendingDelete.link}
          deleting={deleting}
          undoHint={UNDO_DELETE_HINT}
          onCancel={() => {
            if (!deleting) setPendingDelete(null);
          }}
          onConfirm={() => void handleConfirmDelete()}
        />
      )}
      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </div>
  );
}
