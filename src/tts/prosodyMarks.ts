/**
 * 韵律标记（让 AI 自己决定"哪个词该拖、哪个词该重"）。
 *
 * 为什么要有标记而不是让模型直接调参数：模型只擅长判断"哪里该强调"，不擅长算毫秒和赫兹。
 * 所以分工是——AI 在台词里写 `[拖]要得[/拖]`、`[重]真的[/重]`，我们按字级时间戳
 * 把这段字映射成时间窗，再交给确定性 DSP 执行。用户看到的是干净的文字，标记在显示前就被剥掉。
 */

export type ProsodyMarkKind = "stretch" | "stress";

export interface ProsodyMark {
  kind: ProsodyMarkKind;
  /** 被标记的那段文字（用来在字级时间戳里定位） */
  text: string;
}

export interface ParsedProsody {
  /** 去掉标记后的正文（给显示、历史、朗读用） */
  plain: string;
  marks: ProsodyMark[];
}

const MARK_RE = /\[(拖|重)\]([\s\S]*?)\[\/\1\]/g;
/** 模型写残的单边标记：不能念出来，也不能显示 */
const STRAY_RE = /\[\/?[拖动重]\]/g;

/** 解析台词里的韵律标记；没有标记时原样返回（纯函数，可单测） */
export function parseProsodyMarks(input: string): ParsedProsody {
  const raw = input ?? "";
  const marks: ProsodyMark[] = [];
  let plain = "";
  let last = 0;
  for (const m of raw.matchAll(MARK_RE)) {
    const idx = m.index ?? 0;
    plain += raw.slice(last, idx);
    const text = (m[2] ?? "").trim();
    if (text) {
      plain += text;
      marks.push({ kind: m[1] === "拖" ? "stretch" : "stress", text });
    }
    last = idx + m[0].length;
  }
  plain += raw.slice(last);
  return { plain: plain.replace(STRAY_RE, ""), marks };
}

export interface WordTiming {
  text: string;
  beginMs: number;
  endMs: number;
}

/**
 * 把"被标记的那段文字"映射成毫秒窗口。
 *
 * 用**文字匹配**而不是字符下标：文本在送去合成前会被 sanitize（去括号旁白、去 Markdown），
 * 下标会整体错位；而字级时间戳是按字给的，按文字找更稳。找不到就返回 null（宁可不处理）。
 */
export function windowForMark(
  words: WordTiming[] | undefined,
  text: string,
): { startMs: number; endMs: number } | null {
  if (!words?.length || !text) return null;
  const chars: { ch: string; b: number; e: number }[] = [];
  for (const w of words) {
    for (const ch of w.text) chars.push({ ch, b: w.beginMs, e: w.endMs });
  }
  const target = [...text].filter((c) => !/\s/.test(c));
  if (!target.length) return null;
  for (let i = 0; i + target.length <= chars.length; i++) {
    let ok = true;
    for (let k = 0; k < target.length; k++) {
      if (chars[i + k].ch !== target[k]) { ok = false; break; }
    }
    if (ok) {
      return { startMs: chars[i].b, endMs: chars[i + target.length - 1].e };
    }
  }
  return null;
}

/** 标记 → 拉伸倍数（拖音拉长、重音略压短） */
export function factorForMark(kind: ProsodyMarkKind): number {
  return kind === "stretch" ? 1.35 : 0.9;
}