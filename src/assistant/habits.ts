/**
 * 她自己的口癖：由 AI 自己设计，并且**说得出为什么**。
 *
 * 用户原话：「这个让AI自己设计，并且要解释为什么这样设计（不在软件界面显示），
 * 比如用户问她你怎么总是说 xxx，她要能说原因」。
 *
 * 所以口癖不是软编码的固定词表，而是模型在聊天里自己提出来的：
 * 回复末尾可以附 `[[habit:本鱼|自称，语气一下就活了]]`（用户看不到），
 * 我们收下、最多存 3 条、限制使用频率，并把"为什么"一起注入上下文，
 * 这样她被问起时能答出理由，而不是背一句"这是我的设定"。
 */

export interface Habit {
  word: string;
  /** 为什么用这个词（模型自己的解释，用户问起时用它回答） */
  reason: string;
  at: number;
}

export const HABIT_MAX = 3;
/** 同一个口癖至少隔这么多轮才允许再用一次（防每句都挂） */
export const HABIT_COOLDOWN_TURNS = 4;

const HABIT_RE = /\[\[\s*habit\s*:\s*([^|\]]{1,12}?)\s*\|\s*([^\]]{1,60}?)\s*\]\]/gi;
const PARTIAL_RE = /\[\[\s*habit[^\]]*$/i;

/** 剥掉口癖声明，返回正文与新提出的口癖 */
export function parseHabit(text: string): { plain: string; habit?: { word: string; reason: string } } {
  let habit: { word: string; reason: string } | undefined;
  const plain = (text ?? "")
    .replace(HABIT_RE, (_all, word: string, reason: string) => {
      const w = word.trim();
      const r = reason.trim();
      if (!habit && w && r) habit = { word: w, reason: r };
      return "";
    })
    .replace(PARTIAL_RE, "");
  return { plain: plain.replace(/\s+$/, ""), habit };
}

/** 收下一条新口癖：同样的话不重复存，超过 3 条挤掉最早的 */
export function addHabit(list: Habit[], habit: { word: string; reason: string }, now = Date.now()): Habit[] {
  const word = habit.word.trim();
  if (!word) return list;
  const rest = list.filter((h) => h.word !== word);
  return [...rest, { word, reason: habit.reason.trim(), at: now }].slice(-HABIT_MAX);
}

/**
 * 给模型看的口癖说明。
 *
 * `lastUsedAgo` 是"上一次用这个口癖隔了几轮"，太长没用的可以鼓励用一次，
 * 刚用过的明确要求别提——否则会变成每句都挂的口头禅。
 */
export function habitsPrompt(list: Habit[], lastUsedAgo: Record<string, number>): string {
  const items = list.filter((h) => h.word);
  if (!items.length) return "";
  const lines = items.map((h) => {
    const ago = lastUsedAgo[h.word];
    const state = ago === undefined ? "还没用过，可以自然地用一次"
      : ago < HABIT_COOLDOWN_TURNS ? "刚说过，这轮别再提" : "可以偶尔用";
    return `- 「${h.word}」——${h.reason}（${state}）`;
  });
  return "【你自己的口癖】这些是你自己挑的口癖，不是设定要求：\n" + lines.join("\n") +
    "\n用得随意一点，不需要每句都挂；如果主人问你为什么老说某个词，就按上面写的理由用你自己的话解释。";
}

/** 这一轮允许使用哪些口癖（刚用过的排除掉） */
export function allowedHabits(list: Habit[], lastUsedAgo: Record<string, number>): Habit[] {
  return list.filter((h) => (lastUsedAgo[h.word] ?? 99) >= HABIT_COOLDOWN_TURNS);
}
