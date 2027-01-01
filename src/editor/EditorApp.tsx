import { useEffect, useState } from 'react';
import { saveBookmarkEdit } from '../core/bookmarkActions';
import { buildFolderOptions, pickDefaultFolderId, type BookmarkEditPlan } from '../core/bookmarkEdit';
import { parseDomain } from '../core/bookmarks';
import { createBookmark, getTree } from '../core/chrome';
import { bookmarkToLink, findBookmarkById, findBookmarkByUrl } from '../core/pageBookmark';
import { loadSettings } from '../core/settings';
import { initTheme } from '../core/theme';
import type { LinkNode, Settings } from '../core/types';
import { isSafeUrl } from '../core/url';
import { EditBookmarkModal } from '../newtab/components/EditBookmarkModal';
import { BootError, describeError } from '../ui/BootError';

interface EditorContext {
  mode: 'edit' | 'add';
  link: LinkNode;
  allowFileUrls: boolean;
}

interface LoadedEditor {
  context: EditorContext;
  theme: Settings['theme'];
}

function parseLaunchParams(search: string): {
  mode: 'edit' | 'add';
  bookmarkId: string;
  title: string;
  url: string;
} {
  const params = new URLSearchParams(search);
  const rawMode = params.get('mode');
  if (rawMode !== 'edit' && rawMode !== 'add') throw new Error('无效的书签编辑模式');
  return {
    mode: rawMode,
    bookmarkId: params.get('bookmarkId') ?? '',
    title: params.get('title') ?? '',
    url: params.get('url') ?? '',
  };
}

/**
 * 解析小窗口启动参数，并从浏览器书签树构建编辑上下文。
 * 新增模式下若同一 URL 已有书签（例如弹窗打开后页面刚被收藏），自动转为编辑。
 */
async function loadEditorContext(search: string): Promise<LoadedEditor> {
  const launch = parseLaunchParams(search);
  const settings = await loadSettings();
  const [root] = await getTree();
  const children = root?.children ?? [];

  if (launch.mode === 'add') {
    const url = launch.url.trim();
    if (!url) throw new Error('当前页面没有可保存的 URL');
    const existing = findBookmarkByUrl(children, url);
    if (existing?.node.url) {
      return {
        context: { mode: 'edit', link: bookmarkToLink(existing), allowFileUrls: settings.allowFileUrls },
        theme: settings.theme,
      };
    }
    if (!isSafeUrl(url, settings.allowFileUrls)) {
      throw new Error('当前页面不支持添加为书签');
    }
    const folders = buildFolderOptions(children);
    const parentId = pickDefaultFolderId(folders, settings.defaultFolderId);
    if (!parentId) throw new Error('没有可用的收藏夹文件夹');
    const title = launch.title.trim() || url;
    return {
      context: {
        mode: 'add',
        link: {
          id: '__new__',
          title,
          url,
          parentId,
          domain: parseDomain(url),
        },
        allowFileUrls: settings.allowFileUrls,
      },
      theme: settings.theme,
    };
  }

  if (!launch.bookmarkId) throw new Error('缺少要编辑的书签 ID');
  const found = findBookmarkById(children, launch.bookmarkId);
  if (!found?.node.url) throw new Error('书签不存在，可能已在浏览器中被删除');
  return {
    context: { mode: 'edit', link: bookmarkToLink(found), allowFileUrls: settings.allowFileUrls },
    theme: settings.theme,
  };
}

/** 独立书签编辑窗口：编辑已有书签，或为当前页面新增书签 */
export default function EditorApp() {
  const [editor, setEditor] = useState<EditorContext | null>(null);
  const [theme, setTheme] = useState<Settings['theme'] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [bootNonce, setBootNonce] = useState(0);

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const loaded = await loadEditorContext(window.location.search);
        if (!alive) return;
        setEditor(loaded.context);
        setTheme(loaded.theme);
        setLoadError(null);
      } catch (err) {
        if (!alive) return;
        console.error('[AuraTab] 书签编辑器加载失败：', err);
        setLoadError(describeError(err));
      }
    })();
    return () => {
      alive = false;
    };
  }, [bootNonce]);

  useEffect(() => (theme ? initTheme(theme) : undefined), [theme]);

  useEffect(() => {
    if (!editor) return;
    document.title = editor.mode === 'add' ? '添加书签 - AuraTab' : '编辑书签 - AuraTab';
  }, [editor]);

  if (loadError) {
    return (
      <div className="editor-window">
        <BootError
          title="无法打开书签编辑器"
          detail={loadError}
          onRetry={() => {
            setLoadError(null);
            setBootNonce((n) => n + 1);
          }}
        />
      </div>
    );
  }

  if (!editor) {
    return <div className="editor-window editor-loading">正在加载书签…</div>;
  }

  const handleSave = async (plan: BookmarkEditPlan) => {
    if (editor.mode === 'add') {
      await createBookmark({
        parentId: plan.moveToParentId ?? editor.link.parentId,
        title: plan.title ?? editor.link.title,
        url: plan.url ?? editor.link.url,
      });
    } else {
      await saveBookmarkEdit(editor.link.id, plan);
    }
    window.close();
  };

  return (
    <div className="editor-window">
      <EditBookmarkModal
        link={editor.link}
        allowFileUrls={editor.allowFileUrls}
        heading={editor.mode === 'add' ? '添加书签' : '编辑收藏夹'}
        saveLabel={editor.mode === 'add' ? '添加' : '保存'}
        onClose={() => window.close()}
        onSave={handleSave}
      />
    </div>
  );
}
