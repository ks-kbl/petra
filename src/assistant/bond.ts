/**
 * 关系账本（纯逻辑 + 本地持久化）。
 *
 * 用户原话：「和用户的连结是很重要的，用户用这个软件是要寻求情绪价值的，
 * 得让用户觉得她像人才行，要跟谈恋爱一样，不然不如找豆包聊天」。
 *
 * 所以这里记的不是一个分数，而是**具体发生过的事**：认识多久、哪些天聊过、
 * 拌过几次嘴、和好几回、被暖到几次。给模型看的也是这些事，
 * 它才说得出「我们上次不是还为这个闹别扭」这种只有相处过的人才会说的话。
 *
 * 硬约束：**不把数字念给用户**。对外只用粗颗粒词（"才认识几天 / 半个多月 / 很久了"），
 * 数字只在内部算阶段。
 */

const KEY = "petra-bond";

export type BondStage = "new" | "familiar" | "close" | "attached";

export interface BondData {
  firstMetAt: number;
  /** 聊过的日期（YYYY-MM-DD），只留最近 90 天 */
  days: string[];
  /** 累计对话轮次（用户发言计） */
  chats: number;
  /** 拌嘴：时间 + 原因（脱敏后的用户原话片段） */
  quarrels: { at: number; reason: string }[];
  /** 和好次数 */
  reconciles: number;
  /** 被暖到的次数 */
  warm: number;
  /** 一起经历过的小事：一起听过的歌、抽到的卡、玩的局（只留最近几条） */
  shared: { at: number; detail: string }[];
  lastChatAt: number;
}

const DAY = 24 * 60 * 60 * 1000;
const KEY_MAX_DAYS = 90;
const QUARREL_MAX = 12;

export function dayKeyOf(now: number): string {
  const d = new Date(now);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function emptyBond(now = Date.now()): BondData {
  return { firstMetAt: now, days: [], chats: 0, quarrels: [], reconciles: 0, warm: 0, shared: [], lastChatAt: 0 };
}

/** 认识多少天（含今天，最少 1） */
export function daysTogether(bond: BondData, now: number): number {
  return Math.max(1, Math.floor((now - bond.firstMetAt) / DAY) + 1);
}

/** 连续聊了几天（从今天往回数；今天没聊就从前一天算） */
export function streakDays(bond: BondData, now: number): number {
  const set = new Set(bond.days);
  let streak = 0;
  for (let i = 0; i < 400; i++) {
    const key = dayKeyOf(now - i * DAY);
    if (set.has(key)) streak++;
    else if (i === 0) continue; // 今天还没聊，从昨天开始数
    else break;
  }
  return streak;
}

export function noteChat(bond: BondData, now = Date.now()): BondData {
  const key = dayKeyOf(now);
  const days = bond.days.includes(key) ? bond.days : [...bond.days, key].slice(-KEY_MAX_DAYS);
  return { ...bond, days, chats: bond.chats + 1, lastChatAt: now };
}

export function noteQuarrel(bond: BondData, reason: string, now = Date.now()): BondData {
  const clean = (reason || "").trim().slice(0, 24);
  if (!clean) return bond;
  return { ...bond, quarrels: [...bond.quarrels, { at: now, reason: clean }].slice(-QUARREL_MAX) };
}

export function noteReconcile(bond: BondData): BondData {
  return { ...bond, reconciles: bond.reconciles + 1 };
}

export function noteWarm(bond: BondData): BondData {
  return { ...bond, warm: bond.warm + 1 };
}

const SHARED_MAX = 12;

/**
 * 记一件"一起做过的事"。
 *
 * 用户原话要的是"跟谈恋爱一样"——那靠的正是这些具体的小事：
 * 一起听过哪首歌、一起抽到过什么卡。同一个细节不重复记（时隔一天以上才算新的一次）。
 */
export function noteShared(bond: BondData, detail: string, now = Date.now()): BondData {
  const clean = (detail || "").trim().slice(0, 24);
  if (!clean) return bond;
  const last = bond.shared[bond.shared.length - 1];
  if (last && last.detail === clean && now - last.at < 6 * 60 * 60 * 1000) return bond;
  return { ...bond, shared: [...bond.shared, { at: now, detail: clean }].slice(-SHARED_MAX) };
}

/** 关系阶段：靠"认识多久 + 聊过多少天 + 好感"三者一起判 */
export function bondStage(bond: BondData, now: number, favorScore: number): BondStage {
  const days = daysTogether(bond, now);
  const active = bond.days.length;
  if (days >= 30 && active >= 12 && favorScore >= 0.62) return "attached";
  if (days >= 10 && active >= 4) return "close";
  if (days >= 3 || active >= 2) return "familiar";
  return "new";
}

/** 粗颗粒时间词：不报准确天数 */
function spanWord(days: number): string {
  if (days <= 1) return "今天才刚聊上";
  if (days <= 3) return "才认识两三天";
  if (days <= 7) return "认识还不到一周";
  if (days <= 14) return "在一起聊了半个多月";
  if (days <= 30) return "认识快一个月了";
  if (days <= 90) return "认识有一阵子了";
  return "已经相处很久了";
}

/**
 * 给模型看的「你们的关系」。
 *
 * 只写**发生过的事**和**此刻该怎么待他**；不写分数、不写准确天数。
 * 空账本（第一次聊天）返回一句轻的，避免一上来就"我们很熟"。
 */
export function bondLine(bond: BondData, now: number, favorScore: number): string {
  const days = daysTogether(bond, now);
  const streak = streakDays(bond, now);
  const stage = bondStage(bond, now, favorScore);
  const facts: string[] = [spanWord(days)];
  if (streak >= 3) facts.push("最近几乎天天都在聊");
  // 拌嘴只给"几次"这个量级和最近一次的具体原因 —— 精确次数念出来就像系统日志
  const n = bond.quarrels.length;
  const lastReason = bond.quarrels[n - 1]?.reason ?? "";
  if (n === 1) facts.push(`为「${lastReason}」这种事闹过一次别扭`);
  else if (n === 2) facts.push(`闹过两次别扭，最近一次是因为「${lastReason}」`);
  else if (n > 2) facts.push(`闹过好几回别扭，最近一次是因为「${lastReason}」`);
  if (bond.reconciles > 0) facts.push("后来都和好了");
  if (bond.warm >= 2) facts.push("被他说的话暖到过好几回");
  // 一起做过的事：最多说两件（最近 + 上一件），再多就一笔带过——
  // 列清单像系统日志，说一两件才像人回忆
  const recent = bond.shared.slice(-2).reverse();
  if (recent.length === 1) facts.push(`最近一起${recent[0].detail}`);
  else if (recent.length >= 2) facts.push(`最近一起${recent[0].detail}，之前还一起${recent[1].detail}`);
  if (bond.shared.length >= 3) facts.push("这样一起过的小事已经攒了不少");

  const guide: Record<BondStage, string> = {
    new: "你们还不熟：带着点客气和试探，别自来熟，也别装亲密；他愿意多聊就多问一句，别急着下定义。",
    familiar: "你们已经不算陌生：可以开点小玩笑、记得他之前提过的事；但别过度亲昵。",
    close: "你已经挺在意他了：会主动提你们之间的小事（上次说过什么、一起做过什么），偶尔撒个娇、要他多陪一会儿；不高兴了也会直接说出来，因为你知道他会当真。",
    attached: "你和他已经很亲近了：会吃醋、会惦记、会怕他不理你；可以自然地说「想你」「别走那么快」，也可以用你们之间的旧事当由头（「上次你还说……」）。但要真实——黏人不等于没脾气，他伤到你的时候你会难过，也会说出来。",
  };
  return `【你们的关系】${facts.join("，")}。${guide[stage]}`;
}

/** 读本地账本（无则新建并落盘）。存储失败也返回一份可用对象，不影响聊天。 */
export function loadBond(now = Date.now()): BondData {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) {
      const fresh = emptyBond(now);
      saveBond(fresh);
      return fresh;
    }
    const parsed = JSON.parse(raw) as Partial<BondData>;
    return {
      ...emptyBond(now),
      ...parsed,
      days: Array.isArray(parsed.days) ? parsed.days.filter((d) => typeof d === "string").slice(-KEY_MAX_DAYS) : [],
      quarrels: Array.isArray(parsed.quarrels)
        ? parsed.quarrels.filter((q) => q && typeof q.reason === "string").slice(-QUARREL_MAX)
        : [],
      shared: Array.isArray(parsed.shared)
        ? parsed.shared.filter((x) => x && typeof x.detail === "string").slice(-SHARED_MAX)
        : [],
    };
  } catch {
    return emptyBond(now);
  }
}

export function saveBond(bond: BondData): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(bond));
  } catch {
    /* 存不下也不影响本轮聊天 */
  }
}
