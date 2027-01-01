import { useEffect, useState } from 'react';
import {
  getActiveTabInfo,
  getTree,
  openBookmarkEditorWindow,
  openNewTab,
  openOptionsPage,
} from '../core/chrome';
import { findBookmarkByUrl } from '../core/pageBookmark';
import { ENGINE_LABELS, buildSearchUrl, stripEnginePrefix } from '../core/search';
import { loadSettings, saveSettings } from '../core/settings';
import { initTheme } from '../core/theme';
import type { Settings } from '../core/types';
import { isSafeUrl } from '../core/url';
import { BootError, describeError } from '../ui/BootError';

const THEME_ORDER = ['system', 'light', 'dark'] as const;
const THEME_ICONS: Record<Settings['theme'], string> = { system: '🌗', light: '☀️', dark: '🌙' };
const THEME_LABELS: Record<Settings['theme'], string> = { system: '跟随系统', light: '浅色', dark: '深色' };

type PageContext =
  | { status: 'loading' }
  | { status: 'edit'; bookmarkId: string; url: string }
  | { status: 'add'; title: string; url: string }
  | { status: 'unavailable'; reason: string };

/** 工具栏弹窗：快捷网页搜索 + 当前页面书签编辑 / 新增 + 设置入口 + 主题切换 */
export default function PopupApp() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [query, setQuery] = useState('');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [pageContext, setPageContext] = useState<PageContext>({ status: 'loading' });
  const [actionError, setActionError] = useState<string | null>(null);
  /** 重试计数：变化即重新执行一次加载流程 */
  const [bootNonce, setBootNonce] = useState(0);

  /* 加载失败不能停在「正在加载…」上：捕获后交给 BootError 兜底界面 + 重试 */
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const s = await loadSettings();
        if (!alive) return;
        setSettings(s);
        setLoadError(null);
        try {
          const tab = await getActiveTabInfo();
          if (!alive) return;
          if (!tab?.url) {
            setPageContext({ status: 'unavailable', reason: '无法识别当前页面' });
            return;
          }
          const [root] = await getTree();
          if (!alive) return;
          const existing = findBookmarkByUrl(root?.children ?? [], tab.url);
          if (existing) {
            setPageContext({ status: 'edit', bookmarkId: existing.node.id, url: tab.url });
            return;
          }
          if (!isSafeUrl(tab.url, s.allowFileUrls)) {
            setPageContext({ status: 'unavailable', reason: '当前页面不支持添加为书签' });
            return;
          }
          setPageContext({ status: 'add', title: tab.title ?? '', url: tab.url });
        } catch (err) {
          console.error('[AuraTab] 识别当前页面失败：', err);
          if (alive) setPageContext({ status: 'unavailable', reason: '无法识别当前页面' });
        }
      } catch (err) {
        if (!alive) return;
        console.error('[AuraTab] 设置加载失败：', err);
        setLoadError(describeError(err));
      }
    })();
    return () => {
      alive = false;
    };
  }, [bootNonce]);

  // 主题：只在主题值变化时重新初始化（settings 对象身份变化频繁，不应重复初始化）
  useEffect(() => (settings ? initTheme(settings.theme) : undefined), [settings?.theme]);

  if (loadError) {
    return (
      <div className="popup">
        <BootError
          title="设置加载失败"
          detail={loadError}
          onRetry={() => {
            setLoadError(null);
            setBootNonce((n) => n + 1);
          }}
        />
      </div>
    );
  }

  if (!settings) {
    return <div className="popup popup-loading">正在加载…</div>;
  }

  const submit = () => {
    const q = stripEnginePrefix(query).trim();
    if (!q) return;
    openNewTab(buildSearchUrl(settings, q));
    setQuery('');
  };

  const cycleTheme = async () => {
    const next = THEME_ORDER[(THEME_ORDER.indexOf(settings.theme) + 1) % THEME_ORDER.length];
    const updated = { ...settings, theme: next };
    setSettings(updated);
    try {
      await saveSettings(updated);
      setSaveError(null);
    } catch (err) {
      // 写本地存储可能因配额/扩展上下文失效而失败，提示而不是静默丢弃
      console.error('[AuraTab] 主题保存失败：', err);
      setSaveError(describeError(err));
    }
  };

  const handleBookmarkAction = async () => {
    if (pageContext.status !== 'edit' && pageContext.status !== 'add') return;
    setActionError(null);
    try {
      if (pageContext.status === 'edit') {
        await openBookmarkEditorWindow({ mode: 'edit', bookmarkId: pageContext.bookmarkId });
      } else {
        await openBookmarkEditorWindow({
          mode: 'add',
          title: pageContext.title,
          url: pageContext.url,
        });
      }
    } catch (err) {
      console.error('[AuraTab] 打开书签编辑窗口失败：', err);
      setActionError(describeError(err));
    }
  };

  let bookmarkActionLabel = '正在识别当前页面…';
  if (pageContext.status === 'edit') bookmarkActionLabel = '编辑当前书签';
  else if (pageContext.status === 'add') bookmarkActionLabel = '添加当前页面到书签';
  else if (pageContext.status === 'unavailable') bookmarkActionLabel = '当前页面不可添加为书签';

  return (
    <div className="popup">
      <header className="popup-head">
        <span className="logo" aria-hidden="true" />
        <span>AuraTab</span>
      </header>

      <div className="searchbox compact">
        <input
          type="text"
          value={query}
          autoFocus
          placeholder={`用 ${ENGINE_LABELS[settings.searchEngine]} 搜索网页`}
          aria-label="网页搜索"
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              submit();
            }
          }}
        />
      </div>

      <div className="popup-bookmark">
        <button
          type="button"
          className="btn primary popup-bookmark-btn"
          disabled={pageContext.status !== 'edit' && pageContext.status !== 'add'}
          onClick={() => void handleBookmarkAction()}
        >
          <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
            <path
              d="M6 4.5A1.5 1.5 0 0 1 7.5 3h9A1.5 1.5 0 0 1 18 4.5V21l-6-3.8L6 21V4.5Z"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinejoin="round"
            />
          </svg>
          {bookmarkActionLabel}
        </button>
        {pageContext.status === 'unavailable' && (
          <p className="popup-bookmark-hint" role="status">{pageContext.reason}</p>
        )}
        {actionError && <p className="opt-warn">打开编辑窗口失败：{actionError}</p>}
      </div>

      <div className="popup-actions">
        <button className="btn ghost" onClick={() => openOptionsPage()}>
          ⚙ 设置
        </button>
        <button className="btn ghost" onClick={cycleTheme} title={`主题：${THEME_LABELS[settings.theme]}`}>
          {THEME_ICONS[settings.theme]} {THEME_LABELS[settings.theme]}
        </button>
      </div>

      {saveError && <p className="opt-warn">主题保存失败：{saveError}</p>}

      <p className="popup-note">
        在新标签页按 <kbd>/</kbd> 可搜索书签，<kbd>?</kbd> 前缀直接搜网页
      </p>
    </div>
  );
}
