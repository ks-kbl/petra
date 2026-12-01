/**
 * 回复的"变化"（纯函数，可单测）。
 *
 * 用户诉求：「回复的多样性和拟人性」。模型最容易出的问题是**每轮用同一个腔调**：
 * 永远「哦？」开头、永远先接话再吐槽。这里只做三件不花钱的事：
 * ①防复读（上一句怎么开的头，这轮换一个）；②形态轮盘（这轮只允许一种形态）；
 * ③由头池（挑一件你们之间的事当话头，只挑一条）。
 */

/** 这轮允许的回复形态：一次只给一种，避免"既要又要"变成四不像 */
export type ReplyShape = "quip" | "askBack" | "answerPlus" | "tiny" | "ownThing";

export const SHAPES: { id: ReplyShape; line: string }[] = [
  { id: "quip", line: "这轮就吐槽一句，别再接着解释。" },
  { id: "askBack", line: "这轮回一句，然后反问主人一个小问题，把话头递回去。" },
  { id: "answerPlus", line: "这轮先正面答完，再补一小句你自己的感受或补充。" },
  { id: "tiny", line: "这轮回得很短（两三个字到一句话），可以带个动作或表情。" },
  { id: "ownThing", line: "这轮先顺一句，然后主动说一件你自己这边的小事（别超过一句）。" },
];

/** 取开头几个字当"指纹"：标点、语气词、emoji 都算在内 */
export function openerOf(text: string): string {
  const t = (text || "").trim();
  if (!t) return "";
  // 取到第一处句末/停顿标点为止（含标点），这样「哦？」和「哦，」不会被当成同一个开头
  const m = /^[^，。、；;！!？?…\s]{1,4}[。！？!?…]?/.exec(t);
  return (m?.[0] ?? t.slice(0, 4)).replace(/^[“"'「『]+/, "");
}

/**
 * 防复读：如果这轮的开头和最近几轮重复，给一句"换个开头"的提醒。
 * 返回空串表示没有重复，不需要干预。
 */
export function repeatNote(recent: string[], current: string): string {
  const opener = openerOf(current);
  if (!opener) return "";
  // 第一次用这个开头不算复读；同一个开头第二次出现才提醒（连续两轮同腔调最刺眼）
  const hits = recent.map(openerOf).filter((o) => o && o === opener).length;
  if (hits < 2) return "";
  return `【换个说法】你最近已经用「${opener}」开过头了，这轮别再用同一个开头，也别用同一套句式。`;
}

/**
 * 只凭"她之前几轮怎么开口"，给下一轮一句约束。
 *
 * 不能拿"上一轮回复"当参数去调用 repeatNote——那是在拿旧话比旧话，
 * 真正要管的是**还没说出口的下一句**，所以这里直接列出用过的开头。
 */
export function recentRepeatNote(replies: string[]): string {
  const openers = recentOpeners(replies, 5);
  if (openers.length < 2) return "";
  const counts = new Map<string, number>();
  for (const o of openers) counts.set(o, (counts.get(o) ?? 0) + 1);
  const worst = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
  if (!worst || worst[1] < 2) return "";
  return `【换个说法】你最近已经连着用「${worst[0]}」开头了，这轮别再用同一个开头，也别用同一套句式。`;
}

/** 由历史回复算出"最近用过哪些开头"，给下一轮做参照 */
export function recentOpeners(replies: string[], keep = 6): string[] {
  return replies.slice(-keep).map(openerOf).filter(Boolean);
}

/**
 * 按轮次挑形态：轮着来 + 一点扰动，保证不会连着两轮同一种。
 * 用 index 而不是随机数，测试可断言。
 */
export function pickShape(index: number, lastShape?: ReplyShape, mood = 0): ReplyShape {
  // 按"她当时的心情"加权：气头上少主动讲自己的事、多顶一句或干脆短回；
  // 心情好的时候更愿意把话头递回去、说点自己的事。心情中性才走原来的轮盘。
  const pool: ReplyShape[] = mood <= -0.2
    ? ["quip", "tiny", "askBack"]
    : mood >= 0.3
      ? ["ownThing", "askBack", "answerPlus"]
      : SHAPES.map((s) => s.id);
  const base = pool[Math.max(0, index) % pool.length];
  if (!lastShape || base !== lastShape) return base;
  const i = pool.indexOf(base);
  return pool[(i + 1) % pool.length];
}

export function shapeLine(shape: ReplyShape): string {
  const found = SHAPES.find((s) => s.id === shape);
  return found ? `【这轮就这一种说法】${found.line}` : "";
}

/**
 * 由头池：从"一起经历过的事 / 今天在做的事"里挑一条当话头。
 *
 * 只挑一条，并明确"不要逐条念"——否则模型会把账本当清单朗读。
 */
export function hookLine(hooks: string[], index: number): string {
  const list = hooks.map((h) => (h || "").trim()).filter(Boolean);
  if (!list.length) return "";
  const pick = list[Math.abs(index) % list.length];
  return `【可以提的一件事（只提这一条，别逐条念）】${pick}`;
}

/**
 * 「连发两条」：模型用 `[[more]]` 把回复切成两条消息。
 *
 * 用户要求：补充的那句要**当成第二条消息**发出去——先出第一条，第二条紧跟着出现，
 * 第一条还没说完时两条同时在屏幕上，第一条说完再自己消失。
 */
const MORE_RE = /\[\[\s*more\s*\]\]/i;
const PARTIAL_MORE_RE = /\[\[\s*mo?r?e?[^\]]*$/i;

export function parseMore(text: string): { first: string; second: string } {
  const src = (text ?? "").replace(PARTIAL_MORE_RE, "");
  const m = MORE_RE.exec(src);
  if (!m) return { first: src.trim(), second: "" };
  return {
    first: src.slice(0, m.index).trim(),
    second: src.slice(m.index + m[0].length).trim(),
  };
}
