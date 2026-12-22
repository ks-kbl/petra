//! 窗口逻辑坐标与屏幕可见性辅助：恢复窗口位置时判断是否还在屏幕上、主屏居中。

import { getCurrentWindow, availableMonitors, primaryMonitor } from "@tauri-apps/api/window";

/** 窗口默认边长（逻辑像素）：模型窗口固定 700×700，恢复位置与主屏居中都用它 */
export const WIN = 700;

export async function currentLogicalPos(win: Awaited<ReturnType<typeof getCurrentWindow>>) {
  try {
    const scale = await win.scaleFactor();
    const p = await win.outerPosition();
    // outerPosition 返回物理像素 → 转逻辑（引擎内部全逻辑坐标）
    return { x: p.x / scale, y: p.y / scale };
  } catch {
    return { x: 100, y: 100 };
  }
}

/** 至少要有这么多逻辑像素同时落在某块屏上，才算"看得见" */
const MIN_VISIBLE_SPAN = 120;

export function monitorLogicalRect(m: { position: { x: number; y: number }; size: { width: number; height: number }; scaleFactor: number }) {
  const s = m.scaleFactor || 1;
  return {
    left: m.position.x / s,
    top: m.position.y / s,
    width: m.size.width / s,
    height: m.size.height / s,
  };
}

/**
 * 这个窗口位置还看得见吗？
 *
 * 恢复上次保存的位置时用。显示器被拔掉、分辨率/缩放改了、或者笔记本从扩展屏拔下来，
 * 保存的坐标就可能完全在金外 —— 窗口照常创建、托盘图标也在，但用户什么都看不到。
 * 混合 DPI 下 monitor.position/size 是物理像素，按各自 scaleFactor 换成逻辑再比。
 */
export async function isWindowPosOnScreen(p: { x: number; y: number }): Promise<boolean> {
  try {
    const monitors = await availableMonitors();
    if (!monitors.length) return true; // 拿不到信息时不要误判
    return monitors.some((m) => {
      const r = monitorLogicalRect(m);
      const overlapX = Math.min(p.x + WIN, r.left + r.width) - Math.max(p.x, r.left);
      const overlapY = Math.min(p.y + WIN, r.top + r.height) - Math.max(p.y, r.top);
      return overlapX >= MIN_VISIBLE_SPAN && overlapY >= MIN_VISIBLE_SPAN;
    });
  } catch {
    return true;
  }
}

/** 主屏工作区正中（拿不到信息时退回屏幕坐标 100,100） */
export async function centerOfPrimaryMonitor(): Promise<{ x: number; y: number }> {
  try {
    const m = (await primaryMonitor()) ?? (await availableMonitors())[0];
    if (!m) return { x: 100, y: 100 };
    const r = monitorLogicalRect(m);
    return {
      x: Math.round(r.left + (r.width - WIN) / 2),
      y: Math.round(r.top + (r.height - WIN) / 2),
    };
  } catch {
    return { x: 100, y: 100 };
  }
}
