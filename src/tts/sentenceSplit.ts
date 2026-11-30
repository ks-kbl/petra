/** 边界类型供播放器选择留白；实时合成只在句末接收完整一句。 */
export type SpeechBoundary = "sentence" | "ellipsis" | "newline" | "paragraph" | "soft" | "hard";

const STRONG_END = new Set(["。", "！", "？", "!", "?", "؟", "۔", "।", "॥"]);
const OPENERS = new Map([["（", "）"], ["(", ")"], ["「", "」"], ["『", "』"], ["“", "”"], ["‘", "’"], ["【", "】"], ["[", "]"], ["《", "》"]]);
const ABBREVIATION = /(?:^|\W)(?:mr|mrs|ms|dr|prof|sr|jr|st|vs|(?:[a-z]\.)+[a-z])\.$/i;

export function hasSentenceEnd(text: string): boolean {
  return /[。！？!?.…؟۔।॥][”’」』）)】\]》"']*$/u.test(text.trimEnd());
}

/** 不看字数：逗号、换行、省略号都不截断句子。英文点号须等下一个字符，避免切开小数和域名。 */
export function takeSpeechSentence(buffer: string, finished = false): { segment: string; rest: string } | null {
  // 网络分块可能把「？！」拆开；后到的标点不应成为下一次朗读的开头或单独请求。
  const text = buffer.replace(/^[\s。！？!?؟۔।॥]+/u, "");
  const closers: string[] = [];
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "`") {
      const fence = text.startsWith("```", i) ? "```" : "`";
      const end = text.indexOf(fence, i + fence.length);
      if (end < 0) return null;
      i = end + fence.length - 1;
      continue;
    }
    // 识别网址，保留紧跟网址的句末标点。网址里的问号、小数点等不算断句。
    if ((ch === "h" || ch === "w") && !closers.length) {
      const link = /^(?:https?:\/\/|www\.)[^\s，。！？、；：<>"“”「」]+/i.exec(text.slice(i));
      if (link) {
        if (i + link[0].length === text.length && !finished) return null;
        i += link[0].replace(/[.!?]+$/, "").length - 1;
        continue;
      }
    }
    const closer = OPENERS.get(ch);
    if (closer) { closers.push(closer); continue; }
    if (ch === closers[closers.length - 1]) { closers.pop(); continue; }
    if (closers.length) continue;
    if (ch === ".") {
      const next = text[i + 1];
      if (next === undefined && !finished) return null;
      if (next === "." || text[i - 1] === "." || /[a-z0-9]/i.test(next ?? "")) continue;
      const before = text.slice(0, i + 1);
      if (ABBREVIATION.test(before) || /(?:^|\n)\s*\d+\.$/.test(before)) continue;
    } else if (!STRONG_END.has(ch)) {
      continue;
    }
    let end = i + 1;
    while (STRONG_END.has(text[end])) end++;
    return { segment: text.slice(0, end).trim(), rest: text.slice(end) };
  }
  return null;
}
