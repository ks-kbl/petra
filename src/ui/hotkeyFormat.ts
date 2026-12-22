//! 快捷键按键归一化与 Tauri 加速器字符串拼装（纯函数）。

/** 把浏览器按键归一成 Tauri 全局快捷键加速器里的键名（字母/数字/功能键/常用命名键） */
export function normalizeShortcutKey(e: KeyboardEvent): string | null {
  const key = e.key;
  // 单个字母/数字直接可用（字母统一小写，加速器解析不区分大小写）
  if (key.length === 1 && /[a-zA-Z0-9]/.test(key)) {
    return /[a-zA-Z]/.test(key) ? key.toLowerCase() : key;
  }
  const named: Record<string, string> = {
    " ": "Space",
    Space: "Space",
    Enter: "Enter",
    Tab: "Tab",
    Escape: "Escape",
    Backspace: "Backspace",
    Delete: "Delete",
    Insert: "Insert",
    Home: "Home",
    End: "End",
    PageUp: "PageUp",
    PageDown: "PageDown",
    ArrowUp: "ArrowUp",
    ArrowDown: "ArrowDown",
    ArrowLeft: "ArrowLeft",
    ArrowRight: "ArrowRight",
    CapsLock: "CapsLock",
  };
  if (named[key]) return named[key];
  // 功能键 F1~F24
  if (/^F\d{1,2}$/.test(e.code)) return e.code;
  return null;
}

/** 由一次按键事件拼出 accelerator 字符串，如 "Ctrl+Shift+A" */
export function buildAccelerator(e: KeyboardEvent, key: string): string {
  const mods: string[] = [];
  if (e.ctrlKey) mods.push("Ctrl");
  if (e.altKey) mods.push("Alt");
  if (e.shiftKey) mods.push("Shift");
  if (e.metaKey) mods.push("Super");
  return [...mods, key].join("+");
}
