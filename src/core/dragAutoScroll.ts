/**
 * 拖拽排序时的垂直自动滚动。
 *
 * 指针进入滚动容器上 / 下边缘的感应区后，返回按距离线性加速的速度（px/s）：
 * 负数向上、正数向下、感应区外为 0。调用方用 requestAnimationFrame 按时间增量滚动。
 */
export const DRAG_AUTOSCROLL_EDGE_PX = 72;
export const DRAG_AUTOSCROLL_MAX_SPEED = 1200;

export function dragAutoScrollVelocity(
  pointerY: number,
  top: number,
  bottom: number,
  edge = DRAG_AUTOSCROLL_EDGE_PX,
  maxSpeed = DRAG_AUTOSCROLL_MAX_SPEED,
): number {
  const height = bottom - top;
  if (!(height > 0) || !(edge > 0) || !(maxSpeed > 0)) return 0;

  // 容器很矮时把感应区限制在高度的一半，避免上下感应区重叠
  const zone = Math.min(edge, height / 2);
  const fromTop = pointerY - top;
  const fromBottom = bottom - pointerY;

  if (fromTop >= 0 && fromTop < zone) {
    return -maxSpeed * (1 - fromTop / zone);
  }
  if (fromBottom >= 0 && fromBottom <= zone) {
    return maxSpeed * (1 - fromBottom / zone);
  }
  return 0;
}
