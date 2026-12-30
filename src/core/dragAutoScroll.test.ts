import { describe, expect, it } from 'vitest';
import {
  DRAG_AUTOSCROLL_EDGE_PX,
  DRAG_AUTOSCROLL_MAX_SPEED,
  dragAutoScrollVelocity,
} from './dragAutoScroll';

const TOP = 100;
const BOTTOM = 700;

describe('dragAutoScrollVelocity', () => {
  it('感应区外不滚动', () => {
    expect(dragAutoScrollVelocity(TOP + DRAG_AUTOSCROLL_EDGE_PX, TOP, BOTTOM)).toBe(0);
    expect(dragAutoScrollVelocity(400, TOP, BOTTOM)).toBe(0);
    expect(dragAutoScrollVelocity(BOTTOM - DRAG_AUTOSCROLL_EDGE_PX, TOP, BOTTOM)).toBe(0);
    expect(dragAutoScrollVelocity(TOP - 1, TOP, BOTTOM)).toBe(0);
    expect(dragAutoScrollVelocity(BOTTOM + 1, TOP, BOTTOM)).toBe(0);
  });

  it('贴近上沿向上滚动、贴近下沿向下滚动，最贴边时速度最大', () => {
    expect(dragAutoScrollVelocity(TOP, TOP, BOTTOM)).toBe(-DRAG_AUTOSCROLL_MAX_SPEED);
    expect(dragAutoScrollVelocity(BOTTOM, TOP, BOTTOM)).toBe(DRAG_AUTOSCROLL_MAX_SPEED);
  });

  it('感应区内按距边缘的距离线性衰减', () => {
    expect(dragAutoScrollVelocity(TOP + DRAG_AUTOSCROLL_EDGE_PX / 2, TOP, BOTTOM)).toBe(
      -DRAG_AUTOSCROLL_MAX_SPEED / 2,
    );
    expect(dragAutoScrollVelocity(BOTTOM - DRAG_AUTOSCROLL_EDGE_PX / 2, TOP, BOTTOM)).toBe(
      DRAG_AUTOSCROLL_MAX_SPEED / 2,
    );
  });

  it('容器很矮时上下感应区不重叠', () => {
    const top = 0;
    const bottom = 80;
    // 感应区被限制为高度的一半（40px），正中间速度恰好为 0
    expect(dragAutoScrollVelocity(40, top, bottom)).toBe(0);
    expect(dragAutoScrollVelocity(21, top, bottom)).toBeLessThan(0);
    expect(dragAutoScrollVelocity(59, top, bottom)).toBeGreaterThan(0);
  });

  it('容器高度或速度参数非法时返回 0', () => {
    expect(dragAutoScrollVelocity(TOP, TOP, TOP)).toBe(0);
    expect(dragAutoScrollVelocity(TOP, BOTTOM, TOP)).toBe(0);
    expect(dragAutoScrollVelocity(TOP, TOP, BOTTOM, 0)).toBe(0);
    expect(dragAutoScrollVelocity(TOP, TOP, BOTTOM, 72, 0)).toBe(0);
  });
});
