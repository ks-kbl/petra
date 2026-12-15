/**
 * 生活状态的运行时外壳：把纯逻辑（lifeState / dayPlan / anniversary / gate）
 * 接到 localStorage 上，并给界面层一个「一段文字」的接口。
 *
 * 为什么集中在一个模块：这些状态要被三处同时读到——问候 prompt、控制面板快照、
 * 60 秒 tick。散着放最容易出现"两处各算一次、结果不一致"。
 * 所有对外暴露的都是**文字**，不暴露数值（项目准则：AI 的内部机制不摊给用户）。
 */

import {
  advanceLifeState, defaultLifeState, lifeLine, noteInteraction, stageFor, type LifeState,
} from "./lifeState";
import { buildDayPlan, dayKey, planForPrompt, type PlanItem } from "./dayPlan";
import { upcomingAnniversaries } from "./anniversary";
import { habitsLine, learnHabits } from "./speechHabits";
import { keepTurnLocal, type TurnContext, type TurnIntent } from "./conversationTurn";
import { addLoop, loopLine, markAnswered, type PendingLoop } from "./openLoopReview";
import { evaluateGate, type GateResult } from "./proactiveGate";
import {
  addEvent, angerHalfLife, currentMood, isUpset, looksLikeApology, moodLine, pruneEvents, soften, insultStrength,
  type AffectEvent, type AffectKind,
} from "./affect";
import { countsAsQuarrel, countsAsWarm, isNegativeFeel, type FeelKind } from "./feelMark";
import { applyAffect, decay, defaultFavor, favorLine, toneLine, type Favor } from "./favor";
import { bondLine, loadBond, noteChat, noteQuarrel, noteReconcile, noteWarm, saveBond } from "./bond";
import { detectTraits, type RoutineTrait } from "./personaRoutine";
import { addressLine, addressTier, deriveAddressForms, type AddressForms } from "./address";
import { depthFor, depthLine, sharpnessLine } from "./depth";
import { voiceToneFor, type VoiceTone } from "./voiceTone";
import { deriveExpressionStyle, styleLine, type ExpressionStyle } from "./expressionStyle";
import { refusalBudget, refusalLine, refusalTendency, shouldRefuse, REFUSAL_DAILY_MAX } from "./refusal";

const STORE_KEY = "petra.life.v1";
/** 最近保留多少条用户原话用于学口头禅 */
const RECENT_USER_MAX = 200;

interface Deliveries {
  /** 当天日期键 */
  day: string;
  /** 当天已主动投递次数 */
  count: number;
  /** 上次投递时刻 */
  lastAt: number;
  /** 最近若干次投递的时刻（滑动窗口用，只留最近 12 条） */
  recent: number[];
}

interface Persisted {
  state: LifeState;
  /** 第一次见到用户（首次启动）的时刻，用于纪念日 */
  firstMetAt: number;
  deliveries: Deliveries;
  loops: PendingLoop[];
  habits: string[];
  recentUser: string[];
  /** 情绪事件表（有原因、有半衰期） */
  affect: AffectEvent[];
  /** 长期好感度 */
  favor: Favor;
  /** 从人设识别出的生活特征 */
  traits: RoutineTrait[];
  /** 三档称呼（人设推导） */
  address: AddressForms;
  /** 生气时的表达型（人设推导） */
  style: ExpressionStyle;
  /** 拒绝执行记账：今天拒了几次、拒过哪些请求、当天额度（人设给的，模型可覆盖） */
  refusals: { day: string; count: number; keys: string[]; cap: number };
}

let data: Persisted | null = null;
/** 同一天只重算一次节目单 */
let planCache: { day: string; plan: PlanItem[] } | null = null;

function storage(): Storage | null {
  try {
    if (typeof localStorage === "undefined") return null;
    return localStorage;
  } catch {
    return null;
  }
}

function fresh(now: number): Persisted {
  return {
    state: defaultLifeState(now),
    firstMetAt: now,
    deliveries: { day: dayKey(now), count: 0, lastAt: 0, recent: [] },
    loops: [],
    habits: [],
    recentUser: [],
    affect: [],
    favor: defaultFavor(now),
    traits: [],
    address: { close: "你", neutral: "你", cold: "喂" },
    style: "sarcastic",
    refusals: { day: dayKey(now), count: 0, keys: [], cap: 2 },
  };
}

/** 读盘；损坏就重建（宁可丢状态，也不能让启动崩掉） */
export function load(now = Date.now()): Persisted {
  if (data) return data;
  const s = storage();
  if (s) {
    try {
      const raw = s.getItem(STORE_KEY);
      if (raw) {
        const j = JSON.parse(raw) as Partial<Persisted>;
        const base = fresh(now);
        data = {
          state: { ...base.state, ...(j.state ?? {}) },
          firstMetAt: Number(j.firstMetAt) || now,
          deliveries: { ...base.deliveries, ...(j.deliveries ?? {}) },
          loops: Array.isArray(j.loops) ? (j.loops as PendingLoop[]).slice(-6) : [],
          habits: Array.isArray(j.habits) ? (j.habits as string[]).slice(0, 3) : [],
          recentUser: Array.isArray(j.recentUser) ? (j.recentUser as string[]).slice(-RECENT_USER_MAX) : [],
          affect: Array.isArray(j.affect) ? (j.affect as AffectEvent[]).slice(-8) : [],
          favor: j.favor && typeof j.favor.score === "number" ? (j.favor as Favor) : base.favor,
          traits: Array.isArray(j.traits) ? (j.traits as RoutineTrait[]) : [],
          address: (j.address as AddressForms) ?? base.address,
          style: (j.style as ExpressionStyle) ?? base.style,
          refusals: { ...base.refusals, ...(j.refusals ?? {}) },
        };
        return data;
      }
    } catch { /* 读坏了就重建 */ }
  }
  data = fresh(now);
  return data;
}

function save(): void {
  const s = storage();
  if (!s || !data) return;
  try { s.setItem(STORE_KEY, JSON.stringify(data)); } catch { /* 配额满了就算了 */ }
}

/** 60 秒 tick 调用：推进状态、跨天清零额度 */
export function tick(now = Date.now()): void {
  const d = load(now);
  d.state = advanceLifeState(d.state, now);
  d.affect = pruneEvents(d.affect, now);
  d.favor = decay(d.favor, now);
  const today = dayKey(now);
  if (d.deliveries.day !== today) {
    d.deliveries = { ...d.deliveries, day: today, count: 0 };
  }
  save();
}

/** 用户说了一句话：涨心情、掉精力、记原话、复核话头 */
export function noteUserMessage(text: string, now = Date.now(), turn?: TurnContext): void {
  const d = load(now);
  d.state = noteInteraction(d.state, now);
  const t = (text || "").trim();
  if (t) {
    d.recentUser.push(t.slice(0, 200));
    if (d.recentUser.length > RECENT_USER_MAX) d.recentUser = d.recentUser.slice(-RECENT_USER_MAX);
    d.habits = learnHabits(d.recentUser, d.habits);
  }
  d.loops = markAnswered(d.loops, now);
  // 关系账本：今天聊过（后面拌嘴/和好都写到同一份上）
  let bond = noteChat(loadBond(now), now);
  // 道歉/哄人：负面情绪的半衰期打折（心软），好感小涨
  if (turn?.repairReason) {
    // 只撤回被明确澄清的最近误会；不清掉其它负面情绪，也不凭空加好感。
    d.affect = d.affect.filter(e => e.intensity >= 0 || e.reason !== turn.repairReason || now - e.startedAt > 20 * 60_000);
  } else if (looksLikeApology(t)) {
    d.affect = soften(d.affect, 0.5);
    d.favor = applyAffect(d.favor, 0.3, now);
    bond = noteReconcile(bond);
  }
  // 可能伤人的话：先按启发式记一条，强度低的会在下一轮被自己冲淡；
  // **半衰期由人设决定**（懒散/爱吃的人设心软得快，其它人设记久一点）
  const hurt = insultStrength(t);
  if (hurt > 0 && turn?.intent !== "repair") {
    bond = noteQuarrel(bond, t.slice(0, 24), now);
    // 多久消气由人设决定（angryHalfLife），不再写死"软 70 分钟 / 硬 150 分钟"。
    d.affect = addEvent(d.affect, {
      id: `${now}:${t.slice(0, 10)}`,
      kind: hurt >= 0.6 ? "hurt" : "annoyed",
      reason: t.slice(0, 40),
      intensity: -hurt,
      startedAt: now,
      halfLifeMin: angerHalfLife(d.traits, hurt, hurt >= 0.6 ? 110 : 60),
    }, now);
    d.favor = applyAffect(d.favor, -hurt * 0.5, now);
  }
  saveBond(bond);
  save();
}

/** 由人设推导生活特征（换人设会重算，并清掉当天的节目单缓存） */
export function setPersona(persona: string, now = Date.now()): void {
  const d = load(now);
  const traits = detectTraits(persona);
  const address = deriveAddressForms(persona);
  const style = deriveExpressionStyle(persona);
  const sameTraits = traits.join(",") === d.traits.join(",");
  const sameAddr = address.close === d.address.close && address.cold === d.address.cold;
  if (sameTraits && sameAddr && style === d.style) return;
  d.traits = traits;
  d.address = address;
  d.style = style;
  // 额度跟着人设走：傲娇多一次、温柔的几乎不拒
  d.refusals.cap = refusalBudget(style, traits);
  planCache = null;
  save();
}

/**
 * 生气时"不干活"：返回要说的拒绝台词；不拒绝返回 null。
 *
 * 所有边界都在 refusal.ts 里（只拒社交请求、第二次必做、每天最多 2 次、
 * 安全词立刻照做），这里只负责取状态、掷骰子、记账。
 */
export function maybeRefuse(text: string, now = Date.now()): string | null {
  const d = load(now);
  if (d.refusals.day !== dayKey(now)) d.refusals = { ...d.refusals, day: dayKey(now), count: 0, keys: [] };
  const key = (text || "").trim().slice(0, 40);
  const same = d.refusals.keys.filter((k) => k === key).length;
  const decision = shouldRefuse({
    text,
    mood: currentMood(d.affect, now).value,
    refusedToday: d.refusals.count,
    sameRequestRefused: same,
    roll: Math.random(),
    dailyCap: d.refusals.cap,
    tendency: refusalTendency(d.style),
  });
  if (!decision.refuse) return null;
  d.refusals.count += 1;
  d.refusals.keys = [...d.refusals.keys, key].slice(-10);
  save();
  return refusalLine(d.style, decision.reason ?? "还在气头上");
}

/** 情绪的中文提示，写进事件原因里（回答"你为什么生气"时用） */
const KIND_HINT: Record<string, string> = {
  angry: "你气的是：", hurt: "你被伤到的是：", sad: "你难过的是：", lonely: "你觉得被冷落的是：",
  jealous: "你吃醋的是：", guilty: "你内疚的是：", worried: "你担心的是：", tired: "你累的是：",
  bored: "你觉得无聊的是：",
};

/**
 * 应用 AI 自己判断出的情绪标记（feelMark）。
 *
 * 为什么以它为主、关键词表为辅：用户原话「应该让AI自己判断这一句话是否需要什么情绪」——
 * "不要你了"只是例子，真正要区分的是"开玩笑"和"真在伤人"，那是语感，只有模型读得出来。
 */
export function applyFeel(
  feel: { kind: FeelKind; intensity: number; halfLifeMin?: number },
  userText: string,
  now = Date.now(),
): void {
  const d = load(now);
  const t = (userText || "").trim();
  let bond = loadBond(now);
  if (isNegativeFeel(feel.kind)) {
    const intensity = Math.max(0.15, Math.min(1, feel.intensity));
    d.affect = addEvent(d.affect, {
      id: `${now}:${t.slice(0, 10)}`,
      kind: feel.kind === "hurt" ? "hurt" : "annoyed",
      reason: `${KIND_HINT[feel.kind] ?? ""}${t.slice(0, 40)}`.slice(0, 60),
      intensity: -intensity,
      startedAt: now,
      halfLifeMin: Math.max(20, Math.min(1440, Math.round(feel.halfLifeMin ?? angerHalfLife(d.traits, intensity)))),
    }, now);
    d.favor = applyAffect(d.favor, -intensity * 0.4, now);
    if (countsAsQuarrel(feel.kind)) bond = noteQuarrel(bond, t.slice(0, 24), now);
  } else {
    const intensity = Math.max(0.15, Math.min(1, feel.intensity));
    d.affect = addEvent(d.affect, {
      id: `${now}:${t.slice(0, 10)}`,
      kind: feel.kind === "warm" || feel.kind === "love" ? "warm" : feel.kind === "proud" ? "proud" : "happy",
      reason: `${KIND_HINT[feel.kind] ?? ""}${t.slice(0, 40)}`.slice(0, 60),
      intensity,
      startedAt: now,
      halfLifeMin: 60,
    }, now);
    d.favor = applyAffect(d.favor, intensity * 0.4, now);
    if (countsAsWarm(feel.kind)) bond = noteWarm(bond);
  }
  saveBond(bond);
  save();
}

/** 记一条模型判断出来的情绪（半衰期由模型给，界面不暴露） */
/**
 * 让模型自己决定"今天能甩几次脸色"（0~4，硬顶 4）。
 *
 * 用户的原话是"别那么死，按人设让 AI 自己判断"——所以给这么个入口，
 * 模型可以在对话里自己调（比如被连续冒犯后决定今天不再配合）。
 */
export function setRefusalCap(cap: number, now = Date.now()): void {
  const d = load(now);
  d.refusals.cap = Math.max(0, Math.min(REFUSAL_DAILY_MAX, Math.round(cap)));
  save();
}

export function recordAffect(
  kind: AffectKind,
  reason: string,
  intensity: number,
  halfLifeMin: number,
  now = Date.now(),
): void {
  const d = load(now);
  d.affect = addEvent(d.affect, {
    id: `${now}:${reason.slice(0, 10)}`,
    kind,
    reason: reason.slice(0, 40),
    intensity: Math.max(-1, Math.min(1, intensity)),
    startedAt: now,
    halfLifeMin: Math.max(5, Math.min(1440, halfLifeMin)),
  }, now);
  d.favor = applyAffect(d.favor, intensity, now);
  save();
}

/** 主动问候发出去了：记额度、记时间；如果以问句结尾，登记成待复核话头 */
export function markDelivered(text: string, now = Date.now()): void {
  const d = load(now);
  if (d.deliveries.day !== dayKey(now)) d.deliveries = { ...d.deliveries, day: dayKey(now), count: 0 };
  d.deliveries.count += 1;
  d.deliveries.lastAt = now;
  d.deliveries.recent = [...(d.deliveries.recent ?? []), now].slice(-12);
  d.loops = addLoop(d.loops, text, now);
  save();
}

/** 主动消息的闸门：把运行时状态塞进纯函数 */
export function gate(
  now: number,
  cfg: { cooldownMs: number; userBusy: boolean; idleSeconds: number; idleMode: boolean },
): GateResult {
  const d = load(now);
  return evaluateGate({
    now,
    lastDeliveryAt: d.deliveries.lastAt,
    cooldownMs: cfg.cooldownMs,
    userBusy: cfg.userBusy,
    idleSeconds: cfg.idleSeconds,
    idleMode: cfg.idleMode,
  });
}

/** 当天的节目单（按日期缓存） */
export function plan(now = Date.now()): PlanItem[] {
  const key = dayKey(now);
  if (!planCache || planCache.day !== key) planCache = { day: key, plan: buildDayPlan(key, load(now).traits) };
  return planCache.plan;
}

/**
 * 给模型看的「生活上下文」：状态 + 在做什么 + 纪念日 + 话头 + 口头禅。
 * 全部为空时返回空串（调用方据此不加任何东西）。
 */
export function promptBlock(now = Date.now(), userText = "", intent?: TurnIntent): string {
  if (intent === "progress") return ""; // 不让生活状态抢走用户刚报告的进度
  const d = load(now);
  const parts: string[] = [];
  const life = intent === "close" ? "" : lifeLine({ ...d.state, sleep: stageFor(now) }, now);
  if (life) parts.push(`【你现在的状态】${life}`);
  const mood = moodLine(d.affect, now);
  if (mood) parts.push(`【你的情绪】${mood}`);
  const moodValue = currentMood(d.affect, now).value;
  const tier = addressTier(moodValue, d.favor.score);
  parts.push(`【称呼】${addressLine(tier, d.address).replace(/^称呼：/, "")}`);
  if (moodValue < -0.2) parts.push(`【生气的样子】${styleLine(d.style)}`);
  const tone = toneLine(d.favor, moodValue);
  if (tone) parts.push(`【语气】${tone}`);
  const fav = favorLine(d.favor);
  if (fav) parts.push(`【关系】${fav}`);
  // 具体发生过的事（认识多久、拌过几次嘴、和好过几回）——"聊出感情"就是这些细节堆出来的
  parts.push(bondLine(loadBond(now), now, d.favor.score));
  // 手动聊天的任务深度不被心情截断；问候保留原来的深浅策略。
  parts.push(`【说话的深浅】${depthLine(depthFor({ text: userText, mood: intent ? 0 : moodValue }))}`);
  const sharp = intent === "close" || intent === "repair" ? "" : sharpnessLine(moodValue);
  if (sharp) parts.push(`【锋锐度】${sharp}`);
  if (intent && keepTurnLocal(intent)) return parts.join("\n\n");
  const p = planForPrompt(plan(now), now);
  if (p) parts.push(`【你今天在做的事】\n${p}`);
  const ann = upcomingAnniversaries(d.firstMetAt, now, 7);
  if (ann.length) {
    const today = ann.find((a) => a.daysUntil === 0);
    parts.push(today ? `【今天是个特别的日子】${today.line}` : `【快到的日子】${ann[0].line}`);
  }
  const loops = loopLine(d.loops, now);
  if (loops) parts.push(`【话头】${loops}`);
  const habits = habitsLine(d.habits);
  if (habits) parts.push(`【说话习惯】${habits}`);
  return parts.join("\n\n");
}

/** 控制面板/调试用快照：只有文字，没有数字 */
export function snapshot(now = Date.now()): Record<string, string> {
  const d = load(now);
  return {
    状态: lifeLine({ ...d.state, sleep: stageFor(now) }, now),
    在做: planForPrompt(plan(now), now) || "（今天没有安排）",
    今天已问候: String(d.deliveries.day === dayKey(now) ? d.deliveries.count : 0),
    口头禅: d.habits.join("、") || "（还没学到）",
  };
}

/** 测试/重载用：清掉内存缓存（不动 localStorage） */
export function _resetForTest(): void {
  data = null;
  planCache = null;
}

/**
 * 给界面层用的单例门面。
 *
 * 模块里那些函数是纯的/带缓存的，界面层不想关心缓存，也不想为了一个 tick
 * 引入八个 import，所以统一从这里进。
 */
/** 情绪决定的语音参数（语速/音调/音量），推给 TTSPlayer */
export function voiceTone(now = Date.now()): VoiceTone {
  const d = load(now);
  return voiceToneFor({
    mood: currentMood(d.affect, now).value,
    energy: d.state.energy,
    sleep: stageFor(now),
    style: d.style,
  });
}

export const lifeRuntime = {
  tick,
  load,
  plan,
  gate,
  promptBlock,
  snapshot,
  markDelivered,
  noteUserMessage,
  setPersona,
  maybeRefuse,
  setRefusalCap,
  voiceTone,
  recordAffect,
  applyFeel,
  /**
   * 当前主导情绪过去了多久（1 = 半衰期满）。
   *
   * 表达用哪一段语气靠它推：刚起 / 还在 / 快消 / 快好了 / 余波。
   */
  affectAgeRatio: (now = Date.now()) => {
    const { dominant } = currentMood(load(now).affect, now);
    if (!dominant) return 0;
    const half = Math.max(5, Math.min(1440, dominant.halfLifeMin));
    return Math.max(0, (now - dominant.startedAt) / 60000) / half;
  },
  /** 当前心情值（-1~1），只给内部过滤用，不进 UI */
  promptMood: (now = Date.now()) => currentMood(load(now).affect, now).value,
  /** 正在气头上：问候要走"短、冲、不主动开新话题"分支 */
  upset: (now = Date.now()) => isUpset(load(now).affect, now),
};
