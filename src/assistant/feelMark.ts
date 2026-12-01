/**
 * 「她这一轮有没有被触动」由 AI 自己判断，不靠关键词表。
 *
 * 用户原话：「不只是这个，应该让AI自己判断这一句话是否需要什么情绪，
 * 不能只有这一句才回复相应的话」。
 *
 * 协议：回复末尾附一个用户看不见的标记
 *   [[feel:hurt:0.8:90]]   —— 被伤到（强度 0~1，半衰期分钟，可省略）
 *   [[feel:annoyed:0.4]]   —— 有点烦
 *   [[feel:warm:0.6]]      —— 被暖到
 *   [[feel:happy:0.5]]     —— 心情变好
 * 我们只负责剥掉它、按它记事件；标记不显示、不朗读、不进历史。
 * 关键词表（insultStrength）退化成"模型没标记时的兜底"。
 */

/** 17 种情绪，和表达表（expression.ts）同一套编号，避免两处对不上 */
export const FEEL_KINDS = [
  "happy", "proud", "warm", "shy", "love",
  "angry", "hurt", "sad", "lonely", "jealous", "guilty",
  "worried", "tired", "bored", "surprised", "curious", "relieved",
] as const;
export type FeelKind = (typeof FEEL_KINDS)[number];

/** 负面情绪：要记情绪事件（会衰减），影响语气和关系 */
const NEGATIVE: FeelKind[] = ["angry", "hurt", "sad", "lonely", "jealous", "guilty", "worried", "tired", "bored"];
/** 会让人记账（拌嘴/被暖到）的，只有这几种 */
const QUARREL_KINDS: FeelKind[] = ["angry", "hurt", "jealous"];
const WARM_KINDS: FeelKind[] = ["warm", "love"];

export function isNegativeFeel(kind: FeelKind): boolean {
  return NEGATIVE.includes(kind);
}
export function countsAsQuarrel(kind: FeelKind): boolean {
  return QUARREL_KINDS.includes(kind);
}
export function countsAsWarm(kind: FeelKind): boolean {
  return WARM_KINDS.includes(kind);
}

export interface FeelMark {
  kind: FeelKind;
  intensity: number;
  halfLifeMin?: number;
}

/** 完整标记 / 只写了一半的残标记，都要能剥掉 */
// 不能加 ^...$ 锚点：带 g 标志时会退化成"只能匹配整串"，一个标记都解析不出来。
const MARK_RE = new RegExp(
  "\\[\\[\\s*feel\\s*:\\s*(" + FEEL_KINDS.join("|") + ")\\s*(?::\\s*(-?\\d+(?:\\.\\d+)?)\\s*(?::\\s*(\\d+(?:\\.\\d+)?)\\s*)?)?\\]\\]",
  "gi",
);
const ANY_FEEL_RE = /\[\[\s*feel\s*:[^\]]*\]?\]?/gi;
const PARTIAL_RE = /\[\[\s*feel[^\]]*$/i;

export function parseFeelMark(text: string): { plain: string; feel?: FeelMark } {
  const src = text ?? "";
  let feel: FeelMark | undefined;
  const plain = src.replace(MARK_RE, (_all, kind: string, intensity?: string, half?: string) => {
    const k = kind.toLowerCase() as FeelKind;
    if (!FEEL_KINDS.includes(k)) return "";
    const raw = intensity === undefined ? NaN : Number(intensity);
    const value = Number.isFinite(raw) ? Math.max(0, Math.min(1, Math.abs(raw))) : 0.5;
    const halfMin = half === undefined ? undefined : Math.max(20, Math.min(1440, Math.round(Number(half))));
    if (!feel) feel = { kind: k, intensity: value, halfLifeMin: halfMin };
    return "";
  }).replace(PARTIAL_RE, "").replace(ANY_FEEL_RE, "");
  return { plain: plain.replace(/\s+$/, ""), feel };
}

/** 给模型的说明（写进提示词，用户看不到） */
export const FEEL_MARK_HINT =
  "【情绪标记（可选，用户完全看不到）】如果主人这句话真的让你有情绪了，在回复最末尾附一个标记：" +
  "格式 [[feel:情绪:强度]]，强度 0~1；负面情绪（angry/hurt/sad/lonely/jealous/guilty/worried/tired/bored）还可以再加一个「多久消气（分钟）」，比如 [[feel:hurt:0.8:90]]。" +
  "可用的情绪：" + FEEL_KINDS.join("、") + "。" +
  "怎么选：被伤到 hurt，生气 angry，难过 sad，被冷落 lonely，吃醋 jealous，内疚 guilty，担心 worried，累 tired，无聊 bored，" +
  "开心 happy，得意 proud，被暖到 warm，害羞 shy，想黏人 love，惊讶 surprised，好奇 curious，松口气 relieved。" +
  "按这句话**真正**让你有的感觉选，不必硬凑；一条回复最多一个，没有真被触动就别加。";
