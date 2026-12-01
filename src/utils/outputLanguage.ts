/**
 * AI 输出语言的共用逻辑。
 *
 * `settings.assistant.outputLanguage` 是 explicit_language 代码（"en"/"ja"/…），
 * 空串或 "zh-cn" 表示中文。所有「会产出面向用户文本」的 AI 调用都应通过
 * 本模块拼语言指令，避免各出口各写一份、漏掉某些路径。
 *
 * 方言（"zh-sichuan" 这类）也走同一个字段：它既决定**回什么样的文字**（带方言口吻），
 * 也决定**念成什么口音**（交给语音供应商的 instruction / language_hints）。
 */

/** explicit_language 代码 → 中文名 */
const LANG_NAMES: Record<string, string> = {
  "en": "英语", "ja": "日语", "ko": "韩语", "fr": "法语", "de": "德语",
  "es-es": "西班牙语", "ru": "俄语", "th": "泰语", "vi": "越南语",
  "it": "意大利语", "pt": "葡萄牙语", "ar": "阿拉伯语", "id": "印尼语",
};

/**
 * 方言清单（以百炼 CosyVoice 的支持列表为准）。
 *
 * 方言不是"另一种语言"，是中文的一种口音：所以提示词要的是**方言词汇和语气**，
 * 而不是"不许出现中文"（英文那条规则套上来会直接跑偏）。
 */
export interface DialectSpec {
  /** 存进 outputLanguage 的代码 */
  code: string;
  /** 下拉里显示的名字 */
  name: string;
  /** 这个方言的典型用词/语气词（给模型当锚点，见 buildLanguageInstruction） */
  words: string;
  /** 语气描述（写进 prompt 与 TTS 指令） */
  tone: string;
  /** 句末语气词候选：让模型轮换着用，避免每句都是同一个（复读机） */
  particles: string;
  /** 朗读语速倍率（方言之间本来就快慢不同；1.0 = 原速） */
  rate: number;
  /** 句间停顿倍率（话密的方言停顿短，话慢的停顿长） */
  pause: number;
}

export const DIALECTS: DialectSpec[] = [
  { code: "zh-yue", name: "广东话", words: "咩、唔该、好正、系咁先", tone: "随性、句尾爱带语气词", rate: 1.0, pause: 1.1, particles: "啦、咩、囉、嘅" },
  { code: "zh-dongbei", name: "东北话", words: "嘎哈、咋整、老铁、整挺好", tone: "爽快、爱夸张", rate: 1.08, pause: 0.85, particles: "呗、啊、咋地" },
  { code: "zh-gansu", name: "甘肃话", words: "谝、尕、群", tone: "质朴、慢条斯理", rate: 0.95, pause: 1.1, particles: "嘛、咧、哈" },
  { code: "zh-guizhou", name: "贵州话", words: "要得、哪样、哈", tone: "憨厚、带点俏皮", rate: 1.0, pause: 1.0, particles: "嘛、哦、咯" },
  { code: "zh-henan", name: "河南话", words: "中、得劲、弄啥嘞", tone: "实在、爱反问", rate: 1.02, pause: 0.95, particles: "嘞、嘛、啊" },
  { code: "zh-hubei", name: "湖北话", words: "蛮、晓得、搞么事", tone: "干脆、带点呛", rate: 1.03, pause: 0.95, particles: "唦、咧、哦" },
  { code: "zh-jiangxi", name: "江西话", words: "晓得、恰饭、作兴", tone: "温吞、爱拖尾音", rate: 0.97, pause: 1.05, particles: "咯、咧、嘞" },
  { code: "zh-minnan", name: "闽南话", words: "敢会、真好、阮", tone: "软、句尾拖长", rate: 0.96, pause: 1.1, particles: "啦、哦、吼" },
  { code: "zh-ningxia", name: "宁夏话", words: "咋了、嫑、谝", tone: "直、语速平", rate: 1.0, pause: 1.0, particles: "咧、嘛、哦" },
  { code: "zh-shanxi", name: "山西话", words: "甚、咋地、圪", tone: "硬、爱叠词", rate: 0.98, pause: 1.05, particles: "嘞、咧、哇" },
  { code: "zh-shaanxi", name: "陕西话", words: "额、咋、么马达", tone: "冲、爱加重", rate: 1.02, pause: 0.95, particles: "咧、嘛、哦" },
  { code: "zh-shandong", name: "山东话", words: "中、俺、嘛", tone: "实在、爱拉长", rate: 0.98, pause: 1.05, particles: "咧、嘛、啊" },
  { code: "zh-shanghai", name: "上海话", words: "勿、侬、灵额", tone: "轻、语速偏快", rate: 1.05, pause: 0.9, particles: "伐、哦、啦" },
  { code: "zh-sichuan", name: "四川话", words: "啥子、要得、巴适、晓得", tone: "带点俏皮、爱拖尾音", rate: 0.98, pause: 1.05, particles: "嘛、哈、哦、嘞" },
  { code: "zh-tianjin", name: "天津话", words: "嘛、倍儿、嗝儿", tone: "快、爱逗", rate: 1.06, pause: 0.9, particles: "呗、嘛、啊" },
  { code: "zh-yunnan", name: "云南话", words: "咯、整、板扎", tone: "软、慢", rate: 0.96, pause: 1.1, particles: "嘛、咯、哦" },
];

/** 按代码取方言配方（不是方言返回 null） */
export function dialectOf(code: string): DialectSpec | null {
  return DIALECT_BY_CODE.get((code ?? "").trim()) ?? null;
}

const DIALECT_BY_CODE = new Map(DIALECTS.map((d) => [d.code, d]));

/** 这个代码是不是方言（而不是"另一种语言"） */
export function isDialect(code: string): boolean {
  return DIALECT_BY_CODE.has(code);
}

/**
 * 是不是"中文系"（自动 / 普通话 / 任何方言）。
 *
 * 所有"要不要附中文翻译""要不要套'不许夹杂中文'那条指令""文体要不要管"的判断
 * 都应该走这里，而不是 `lang !== "zh-cn"` —— 方言也是中文，给它再翻一遍中文纯属废话。
 */
export function isChineseOutput(code: string): boolean {
  const v = (code ?? "").trim();
  return !v || v === "zh-cn" || isDialect(v);
}

/**
 * 火山那条路可用的语言（保持原样，顺序也别动）。
 *
 * 不从 LANG_NAMES 推导：印尼语是百炼独有的，混进来会让火山用户选到念不出的语言。
 */
export const OUTPUT_LANGUAGE_OPTIONS: [string, string][] = [
  ["en", "英语"], ["ja", "日语"], ["ko", "韩语"], ["fr", "法语"], ["de", "德语"],
  ["es-es", "西班牙语"], ["ru", "俄语"], ["th", "泰语"], ["vi", "越南语"],
  ["it", "意大利语"], ["pt", "葡萄牙语"], ["ar", "阿拉伯语"],
];

/** 语言代码转中文名；未知代码原样返回 */
export function langNameOf(code: string): string {
  return DIALECT_BY_CODE.get(code)?.name ?? LANG_NAMES[code] ?? code;
}

/**
 * 语音供应商/模型各自能念哪些语言。
 *
 * 为什么不给一份统一列表：选了模型念不出的语言，最轻是"口音怪"，重则整句不出声。
 * 所以下拉必须是「当前这个模型真支持的」——这也是用户明确要求的：
 * 哪个模型支持什么语言就显示什么语言。
 */
export function ttsLanguageOptions(provider: string, model: string): [string, string][] {
  const auto: [string, string] = ["", "自动（跟随用户）"];
  if (provider !== "aliyun") {
    // 火山：保持原来那份通用列表（它的 explicit_language 收这些代码）
    return [auto, ...OUTPUT_LANGUAGE_OPTIONS];
  }
  // 百炼 CosyVoice
  if (model === "cosyvoice-v2") {
    return [auto, ["zh-cn", "中文（普通话）"], ["en", "英语"]];
  }
  const dialects: [string, string][] = DIALECTS.map((d) => [d.code, d.name]);
  const base: [string, string][] = [auto, ["zh-cn", "中文（普通话）"], ...dialects];
  // v3-plus 只到俄语；v3.5 系列和 v3-flash 多了葡/泰/印尼/越
  if (model === "cosyvoice-v3-plus") {
    return [...base, ["en", "英语"], ["ja", "日语"], ["ko", "韩语"], ["fr", "法语"], ["de", "德语"], ["ru", "俄语"]];
  }
  return [
    ...base,
    ["en", "英语"], ["ja", "日语"], ["ko", "韩语"], ["fr", "法语"], ["de", "德语"],
    ["ru", "俄语"], ["pt", "葡萄牙语"], ["th", "泰语"], ["id", "印尼语"], ["vi", "越南语"],
  ];
}

/**
 * 换模型/换供应商后，原来选的语言可能已经不支持了。
 *
 * 不静默保留：留着它，要么读出奇怪口音，要么百炼直接按"不支持的语言"处理。
 * 这里统一降级成「自动」，由调用方负责告诉用户一声。
 */
export function sanitizeOutputLanguage(code: string, provider: string, model: string): string {
  const value = (code ?? "").trim();
  if (!value) return "";
  const options = ttsLanguageOptions(provider, model).map(([c]) => c);
  return options.includes(value) ? value : "";
}

/**
 * 交给百炼 TTS 的方言指令（不是方言就返回空串）。
 *
 * 官方限制 100 字符、汉字按 2 计（约 50 汉字），所以只留最影响听感的三个要求：
 * 说哪种方言 + 口语化短句 + 语气。语速不写在这里（那由 rate 参数管，更稳）。
 */
export function ttsDialectInstruction(code: string): string {
  const d = dialectOf(code);
  if (!d) return "";
  // 别写"句子短"：那是让模型一字一顿的直接原因。要的是"连贯、别念稿"。
  return `请用${d.name}说，像平常聊天那样口语、连贯自然，别一字一顿，语气${d.tone.split("、")[0]}。`;
}

/**
 * 百炼的 `language_hints`：只用于"怎么念数字/符号/小语种"，与情感无关。
 * 方言归到中文下面（口音靠 instruction 指定，不靠这个字段）。
 */
export function ttsLanguageHints(code: string): string[] {
  const v = (code ?? "").trim();
  if (!v) return [];
  if (v === "zh-cn" || isDialect(v)) return ["zh"];
  if (v === "es-es") return ["es"];
  return [v.split("-")[0]];
}

export interface LanguageInstructionOptions {
  /** 附加「原文 + --- + 中文翻译」的输出格式要求 */
  withTranslation?: boolean;
  /** 中文/自动时也返回一条「用中文」的指令（默认为空串，即不干预） */
  pinChinese?: boolean;
}

/**
 * 生成注入 prompt 的语言指令。中文/自动且未开 pinChinese 时返回空串。
 *
 * 指令语言与输出语言无关：prompt 本身可以是中文，模型仍会按这条指令换语言。
 */
export function buildLanguageInstruction(
  outputLanguage: string,
  opts: LanguageInstructionOptions = {},
): string {
  if (!outputLanguage || outputLanguage === "zh-cn") {
    return opts.pinChinese
      ? "【最高优先级·最终指令】你必须全程用中文（普通话）回复用户。历史里如果有方言或其他语言的回复，那是之前的设置，不要模仿。"
      : "";
  }
  if (isDialect(outputLanguage)) {
    const d = dialectOf(outputLanguage)!;
    // 方言：要的是口音和用词，不是换语言 —— 所以不能沿用下面那条"不许夹杂中文"。
    // 「死板、不会断句」的根因是提示词只说了"用方言"，没说"怎么说"：
    // 模型于是照着书面的长句结构讲方言，念出来就是念稿。这里把节奏要求写死。
    return `【最高优先级·最终指令】你现在是用${d.name}跟人聊天，不是在念稿子：\n` +
      `· 用词：多用这些口语词和语气词——${d.words}，别用书面词。\n` +
      `· 断句：按意思自然说完整一句，句内相关的话连起来，别每几个字就加逗号或句号；语气词顺口才加。\n` +
      `· 语气：${d.tone}；可以带点情绪和口头禅，别平铺直叙。\n` +
      `· 语气词别每句都用同一个：句末在「${d.particles}」里轮换着用，也别句句都挂语气词，有的句子说完就完。\n` +
      `· 哪怕用户说普通话，你也用${d.name}回；但别为了像方言硬堆生僻词，让人听不懂。\n` +
      `· 历史里如果有普通话、外语或其他方言的回复，那是之前的设置，不要模仿，从这一句起只用${d.name}。`;
  }
  const name = langNameOf(outputLanguage);
  const base =
    `【最高优先级·最终指令】你必须全程用${name}回复用户，不管用户说什么语言。` +
    `回复中绝对不要夹杂中文，哪怕用户用中文提问也要用${name}回答。` +
    `历史里如果有其他语言或方言的回复，那是之前的设置，不要模仿。`;
  return opts.withTranslation
    ? `${base}回复格式：第一行是${name}原文，然后换行写---，再换行写中文翻译。`
    : base;
}

/**
 * 告诉模型"你现在说的是什么话"，供它被问到时如实回答。
 *
 * 以前只说"必须用四川话回"，但模型并不知道**自己**处在方言模式里：
 * 用户问「你说的是什么话？」它会答"我在说中文"或者干脆反问。这条把身份说清楚。
 */
export function buildSpeechStyleNote(outputLanguage: string): string {
  const v = (outputLanguage ?? "").trim();
  const d = dialectOf(v);
  if (d) {
    return `【你现在说的话】你现在用的是${d.name}（${d.tone}）。` +
      `如果用户问「你说的是什么话/什么方言」，就直说你在说${d.name}，别答成"中文"或反问回去。`;
  }
  if (!v || v === "zh-cn") return "";
  const name = langNameOf(v);
  return `【你现在说的话】你现在用的是${name}。如果用户问起，直说你在说${name}。`;
}

/**
 * 语言刚切换时的一次性边界提示。
 *
 * 只改指令不够：历史里整段都是旧方言/旧语言的回复，模型会照着上文继续说。
 * 所以在切换后的第一轮额外压一条"从这句起改口"，把模仿链断掉。
 */
export function buildLanguageSwitchNote(prev: string, next: string): string {
  const before = (prev ?? "").trim();
  const after = (next ?? "").trim();
  if (before === after) return "";
  const name = (code: string) => {
    if (!code || code === "zh-cn") return "中文（普通话）";
    return langNameOf(code);
  };
  return `【语言刚刚切换】你之前用的是${name(before)}，从这一句起改成${name(after)}。` +
    `历史里那些${name(before)}的回复是旧设置，不要照着说，也不要混着说。`;
}

/**
 * 贴在**用户消息末尾**的一句话语言提醒。
 *
 * 为什么必须有这一条：语言指令只放在 prompt 中段时，模型会顺着紧跟在它后面的中文
 * 要求继续说中文 —— 实测"主动问候偶尔说中文"就是这么来的（指令后面还跟着
 * "要求：简短（1-2句）、口语化、不要像客服"这类中文）。模型对**末尾**最敏感，
 * 所以这条要压在最后一行。主聊天一直是这么做的（用户消息末尾提醒），
 * 问候 / 抽卡点评漏了这一步，本函数把三者统一。
 */
export function buildLanguageReminder(
  outputLanguage: string,
  opts: { withTranslation?: boolean } = {},
): string {
  if (!outputLanguage || outputLanguage === "zh-cn") return "";
  const name = langNameOf(outputLanguage);
  if (isDialect(outputLanguage)) {
    return `[系统提醒：用${name}的口吻回，用词和语气像${name}，别写成书面普通话]`;
  }
  return opts.withTranslation
    ? `[系统提醒·最后强调：第 1 行必须是${name}原文，不要先写中文；第 2 行写 ---；中文翻译放在 --- 之后。]`
    : `[系统提醒：你必须用${name}回复，不要用中文]`;
}

/**
 * 按首个 `---` 分隔符把模型输出拆成「原文 + 中文译文」。
 * 没有分隔符时整段视为原文、译文为空。
 */
export function splitTranslation(raw: string): { main: string; trans: string } {
  const m = /-{3,}/.exec(raw);
  if (!m) return { main: raw.trim(), trans: "" };
  return {
    main: raw.slice(0, m.index).trim(),
    trans: raw.slice(m.index + m[0].length).trim(),
  };
}
