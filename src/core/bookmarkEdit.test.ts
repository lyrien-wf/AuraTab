import { describe, expect, it } from 'vitest';
import type { BookmarkTreeNode } from './chrome';
import {
  buildFolderOptions,
  findFolderPath,
  pickDefaultFolderId,
  planBookmarkEdit,
  type BookmarkEditDraft,
} from './bookmarkEdit';

const ROOT_CHILDREN: BookmarkTreeNode[] = [
  {
    id: '1',
    title: '收藏夹栏',
    children: [
      {
        id: '11',
        title: 'AI',
        children: [{ id: '111', title: 'Claude', url: 'https://claude.ai' }],
      },
      { id: '12', title: '工作', children: [] },
      { id: '13', title: '', children: [] },
    ],
  },
  {
    id: '2',
    title: '其他收藏夹',
    children: [{ id: '21', title: 'MDN', url: 'https://developer.mozilla.org' }],
  },
  { id: '3', title: '移动收藏夹', children: [] },
  { id: '4', title: '直接书签', url: 'https://example.com' },
];

const ORIGINAL = { title: '必应', url: 'https://www.bing.com', parentId: '1' };

function draft(overrides: Partial<BookmarkEditDraft> = {}): BookmarkEditDraft {
  return { title: '必应', url: 'https://www.bing.com', parentId: '1', ...overrides };
}

describe('buildFolderOptions', () => {
  const options = buildFolderOptions(ROOT_CHILDREN);

  it('只保留目录节点，按原顺序返回所有根并给第一个根加星标', () => {
    expect(options.map((f) => f.id)).toEqual(['1', '2', '3']);
    expect(options.map((f) => f.favorites)).toEqual([true, false, false]);
    expect(options[0].children.map((f) => f.title)).toEqual(['AI', '工作', '未命名文件夹']);
    expect(options[0].children[0].children).toEqual([]);
    expect(options[0].children[0].parentId).toBe('1');
  });

  it('findFolderPath 返回从根到目标目录的路径，找不到返回 null', () => {
    expect(findFolderPath(options, '11')?.map((f) => f.id)).toEqual(['1', '11']);
    expect(findFolderPath(options, '3')?.map((f) => f.id)).toEqual(['3']);
    expect(findFolderPath(options, 'missing')).toBeNull();
    // 书签不是文件夹，不会出现在路径里
    expect(findFolderPath(options, '111')).toBeNull();
  });
});

describe('pickDefaultFolderId', () => {
  const options = buildFolderOptions(ROOT_CHILDREN);

  it('优先使用设置中的默认目录，不存在时回退到第一个根目录', () => {
    expect(pickDefaultFolderId(options, '12')).toBe('12');
    expect(pickDefaultFolderId(options, 'missing')).toBe('1');
    expect(pickDefaultFolderId(options)).toBe('1');
  });

  it('没有任何文件夹时返回 null', () => {
    expect(pickDefaultFolderId([])).toBeNull();
  });
});

describe('planBookmarkEdit', () => {
  it('只提交发生变化的字段，并修剪首尾空白', () => {
    const plan = planBookmarkEdit(
      ORIGINAL,
      draft({ title: ' 必应搜索 ', url: ' https://cn.bing.com ', parentId: '11' }),
      false,
    );
    expect(plan).toEqual({
      errors: {},
      title: '必应搜索',
      url: 'https://cn.bing.com',
      moveToParentId: '11',
    });
  });

  it('没有变化时计划为空，不触发任何写 API', () => {
    expect(planBookmarkEdit(ORIGINAL, draft(), false)).toEqual({ errors: {} });
  });

  it('名称为空、URL 为空或未选文件夹时给出字段错误', () => {
    const plan = planBookmarkEdit(ORIGINAL, draft({ title: '  ', url: '', parentId: '' }), false);
    expect(plan.errors.title).toBe('请输入名称');
    expect(plan.errors.url).toBe('请输入 URL');
    expect(plan.errors.folder).toBe('请选择文件夹');
    expect(plan.title).toBeUndefined();
    expect(plan.url).toBeUndefined();
    expect(plan.moveToParentId).toBeUndefined();
  });

  it('修改为不安全协议时拒绝保存', () => {
    const plan = planBookmarkEdit(ORIGINAL, draft({ url: 'javascript:alert(1)' }), false);
    expect(plan.errors.url).toContain('请输入有效链接');
    expect(plan.url).toBeUndefined();
  });

  it('原有被拦截 URL 保持不变时仍可保存名称 / 位置，但不会提交 URL', () => {
    const blocked = { ...ORIGINAL, url: 'javascript:alert(1)' };
    const plan = planBookmarkEdit(blocked, draft({ title: '改个名字', url: blocked.url }), false);
    expect(plan).toEqual({ errors: {}, title: '改个名字' });
  });

  it('file: 协议只在设置允许时接受', () => {
    const fileUrl = 'file:///D:/bookmark.html';
    expect(planBookmarkEdit(ORIGINAL, draft({ url: fileUrl }), false).errors.url).toBeTruthy();
    expect(planBookmarkEdit(ORIGINAL, draft({ url: fileUrl }), true).url).toBe(fileUrl);
  });
});
