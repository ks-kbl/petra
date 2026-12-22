//! 前端日志与错误上报：把未捕获异常、资源加载失败、console.error/warn 写进 lasted.log，并在界面顶部提示。
import { invoke } from "@tauri-apps/api/core";

// ---------- 前端日志：把"看不见的"错误也写进 lasted.log ----------
// 只弹提示不记日志的话，用户遇到问题时日志里一行都没有，事后完全无法排查。
// 这里统一收三类：未捕获异常、资源加载失败、console.error/warn。
const FRONTEND_ERROR_CLASS = "fe-error-banner";

/** 一分钟内最多写多少行前端日志（防止某个报错在循环里把日志刷爆） */
const FE_LOG_MAX_PER_MIN = 40;
let feLogWindowStart = Date.now();
let feLogCount = 0;
let feLogLast = "";

function feFormat(value: unknown): string {
  if (value instanceof Error) return `${value.name}: ${value.message}\n${value.stack ?? ""}`;
  if (typeof value === "string") return value;
  try {
    const s = JSON.stringify(value);
    return s && s.length < 600 ? s : String(value);
  } catch {
    return String(value);
  }
}

/** 写一行前端日志到 lasted.log（带限流 + 连续重复合并） */
export function logFrontend(tag: string, text: string): void {
  const now = Date.now();
  if (now - feLogWindowStart > 60_000) {
    feLogWindowStart = now;
    feLogCount = 0;
  }
  if (feLogCount++ > FE_LOG_MAX_PER_MIN) return;
  // 换行压成 |，免得日志被一条异常撕成十几行
  const line = text.replace(/\s*\n\s*/g, " | ").slice(0, 1500);
  if (line === feLogLast) return; // 连续重复只记一次
  feLogLast = line;
  void invoke("debug_mark", { msg: `[frontend:${tag}] ${line}` }).catch(() => {});
}

export function showFrontendError(label: string, detail: string, background: string): void {
  logFrontend("exception", `${label}: ${detail}`);
  // 连环报错时最多留 3 条，避免把整个窗口刷满
  if (document.querySelectorAll(`.${FRONTEND_ERROR_CLASS}`).length >= 3) return;
  const div = document.createElement("div");
  div.className = FRONTEND_ERROR_CLASS;
  div.style.cssText = `position:fixed;top:10px;left:10px;right:10px;background:${background};color:#fff;padding:10px 34px 10px 10px;font-size:12px;z-index:99999;white-space:pre-wrap;border-radius:6px;`;
  div.textContent = `${label}: ${detail}`;
  const close = document.createElement("button");
  close.textContent = "✕";
  close.title = "关闭（完整信息已写入日志 lasted.log）";
  close.style.cssText = "position:absolute;top:6px;right:8px;background:transparent;border:0;color:#fff;font-size:14px;cursor:pointer;padding:2px 4px;";
  close.addEventListener("click", () => div.remove());
  div.appendChild(close);
  document.body?.appendChild(div);
}

/** 安装全局错误监听与 console 拦截（启动时调用一次） */
export function installFrontendLogging(): void {
  window.addEventListener("error", (e) => {
    showFrontendError("启动错误", `${e.message}\n${e.error?.stack || ""}`, "#ff0000");
  });
  window.addEventListener("unhandledrejection", (e) => {
    const reason = e.reason as { message?: string; stack?: string } | undefined;
    showFrontendError("Promise错误", reason?.stack || reason?.message || String(e.reason), "#ff6600");
  });
  // 资源加载失败（图片/音频/脚本 404）不会冒泡到 window，只能在捕获阶段拿到；
  // 这类错误以前完全无感（表现为"没声音/没图"），现在至少日志里有记录。
  window.addEventListener(
    "error",
    (e) => {
      const el = e.target as (HTMLElement & { src?: string; href?: string }) | null;
      if (!el || typeof el.tagName !== "string") return; // 普通 JS 异常已在上面处理
      const url = el.src || el.href || "";
      logFrontend("resource", `<${el.tagName.toLowerCase()}> 加载失败：${url || "(无地址)"}`);
    },
    true,
  );
  // console.error / console.warn 也进日志：库和第三方代码往往只打控制台不抛异常
  for (const level of ["error", "warn"] as const) {
    const original = console[level].bind(console);
    console[level] = (...args: unknown[]) => {
      try {
        logFrontend(`console.${level}`, args.map(feFormat).join(" "));
      } catch {
        /* 日志本身不能影响主流程 */
      }
      original(...args);
    };
  }}
