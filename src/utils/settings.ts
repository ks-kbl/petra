import {
  DEFAULT_BUILTIN_PERSONA_ID,
  findBuiltinPersona,
  isPersonaBlank,
} from "../assistant/builtinPersonas";

const KEY = "live2d-pet-settings";

export type ActivityLevel = "low" | "mid" | "high";
export type AssistantProvider =
  | "deepseek"
  | "openai"
  | "moonshot"
  | "zhipu"
  | "qwen"
  | "siliconflow"
  | "openrouter"
  | "groq"
  | "ollama"
  | "custom";

export interface BoundsPadding {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/**
 * 结构化人设：控制面板「人设」页那几栏。
 * 最终仍会拼成一段文本写回 `assistant.persona` —— 下游（对话/日记/抽卡/麻将搭话）
 * 都只认 persona 一个字段，这里只是给它一个更好填的编辑器。
 */
export interface PersonaFields {
  /** 它是谁（名字） */
  name: string;
  age: string;
  /** 身份 / 职业 */
  identity: string;
  /** 时代 / 世界观 */
  world: string;
  /** 核心欲望 / 动机 */
  desire: string;
  /** 性格关键词 */
  traits: string;
  /** 说话方式 */
  speech: string;
  /** 口头禅 */
  catchphrase: string;
  /** 喜欢用的表情 / 动作 */
  emoji: string;
}

/** 生图接入可选的供应商（与对话供应商是两套，见 src/assistant/imageProviders.ts） */
export type ImageProviderId =
  | "siliconflow"
  | "zhipu"
  | "ark"
  | "openai"
  | "xai"
  | "custom";

/**
 * 生图模型接入（与对话模型完全分开配置）。
 *
 * 为什么分开：现在很少有既能把话说好又能画图的模型。以前是"借用对话模型的端点和 Key，
 * 从 /models 里猜一个生图模型"，碰到"对话能通、生图没渠道"就只能干瞪眼。
 * 现在生图有自己的供应商、端点、Key（槽位 `image:<provider>`）和模型。
 *
 * `undefined`（没有这个字段）= 没接入生图，此时对模型隐藏 generate_image 工具。
 */
export interface ImageSettings {
  provider: ImageProviderId;
  /** 模型名；留空 = 用该供应商的默认模型 / 自动识别到的第一个 */
  model: string;
  /** 仅 provider === "custom" 时使用 */
  customBaseUrl: string;
  /** 当前应用的是哪个生图预设（空 = 手填的临时配置） */
  activePresetId?: string;
  /** 保存下来的生图预设（Key 不进这里，按预设 id 存在钥匙串 `imagePreset:<id>`） */
  presets?: ImagePreset[];
  /** 老用户从「对话端点里自动识别」迁移过来时打的标记（面板提示一次用） */
  migratedFromChat?: boolean;
  /** 旧的按供应商存的 Key 是否已经搬进预设槽位（避免重复搬） */
  keyMigrated?: boolean;
}

/**
 * 一套可复用的生图接入配置。
 * 与对话预设同构：只存非敏感字段，Key 按 `imagePreset:<id>` 单独放钥匙串。
 */
export interface ImagePreset {
  id: string;
  name: string;
  provider: ImageProviderId;
  model: string;
  customBaseUrl: string;
}

/**
 * 一组可复用的 API 配置（参考酒馆的"预设"）。
 *
 * 只存非敏感字段：**API Key 不进 settings**（settings 是 localStorage 明文），
 * Key 按 `preset:<id>` 存进 Rust 侧（DPAPI / Keychain / Secret Service）。
 */
export interface AssistantPreset {
  id: string;
  /** 用户可改的名字（重命名） */
  name: string;
  provider: AssistantProvider;
  customBaseUrl: string;
  model: string;
  /** 人设快照：存预设时一起存下来，切换回来时连人设一起还原（旧存档没有这两个字段） */
  personaFree?: string;
  /**
   * 是否已经"初始化过人设"。
   * 首次启动会自动装上内置人设；用户之后主动清空（选「空白人设」）时，
   * 这个标记保证下次启动不会被又塞回来。
   */
  personaInitialized?: boolean;
  personaFields?: PersonaFields;
}

export interface PersonaPreset {
  id: string;
  name: string;
  fields: PersonaFields;
  free: string;
  nickname: string;
}

export interface AssistantSettings {
  enabled: boolean;
  provider: AssistantProvider;
  model: string;
  /** 最终生效的人设文本（由结构化字段 + 自由补充拼成，下游只读这个） */
  persona: string;
  /** 用户自己写的自由人设（不参与结构化拼装，单独存） */
  personaFree: string;
  /**
   * 是否已经"初始化过人设"（首次启动自动装内置人设后置 true）。
   * 用户之后主动清空（选「空白人设」）时，靠它保证下次启动不会被又塞回来。
   */
  personaInitialized?: boolean;
  /** 结构化人设字段 */
  personaFields: PersonaFields;
  /** 人设快照单独保存，不关联模型、接口和密钥。 */
  personaPresets: PersonaPreset[];
  customBaseUrl: string;
  /** 保存的预设列表 */
  presets: AssistantPreset[];
  /** 当前应用的预设 id；手动改供应商/端点时会清空，Key 作用域随之回退到 provider */
  activePresetId: string;
  /** 持久化对话历史所属的输出语言（用于"换语言就清历史"，重启后不再误判） */
  historyLang: string;
  /** 主动问候间隔时间（分钟） */
  greetInterval: number;
  /** 用户用「这个/看屏幕」指代眼前内容时，前端自动截一张图随本轮带上（省一次工具往返） */
  autoScreen: boolean;
  /** 输入框空闲多久自动收起（秒）；0 = 不自动收起 */
  inputIdleHideSec: number;
  /** 对用户的称呼（如"主人"），空则让 AI 自行决定 */
  nickname: string;
  /**
   * 生图模型接入（独立供应商 / 端点 / Key / 模型）。
   * 缺省 = 没接入生图，此时不向模型暴露 generate_image。
   */
  image?: ImageSettings;
  /**
   * 生图总开关（缺省 true）。关掉后即使配好也不暴露 generate_image，
   * 模型会如实说"生图功能被关了"，与"没配置"区分开。
   */
  imageEnabled?: boolean;
  /**
   * @deprecated 旧字段，只为读老存档兼容：以前"生图模型"是对话端点里的一个衍生值。
   * 加载时会被迁移成 `image`，之后不再写入。
   */
  imageModel?: string;
  /** @deprecated 旧字段：以前靠"拉模型列表时猜端点有没有生图能力"，现已改为看 image 是否就绪 */
  imageCapable?: boolean;
  /** 迁移完提示面板/桌宠弹一次「生图接入已独立」，弹完清掉 */
  imageMigrationNotice?: boolean;
  /** 语音输入快捷键（按下直接开麦说话，Tauri accelerator 字符串）；空表示未设置 */
  voiceShortcut?: string;
  /** 全局呼出快捷键（Tauri accelerator 字符串，如 "Ctrl+Shift+A"）；空表示未设置 */
  shortcut: string;
  /** AI 输出语言（explicit_language 代码），空=自动 */
  outputLanguage: string;
  /**
   * 回复前的"先想一下"档位（用户原话：「不需要秒回复，可以让模型多思考一会再回复，
   * 不然速度快了，但是回复的跟个傻子一样」）。
   *
   * off：直接回；brief：先用一次便宜的非流式请求列两三句要点，再正式回；
   * deep：要点之后还要求它自己挑一个更好的角度。代价是多一次请求、多 1~3 秒。
   */
  thinkMode?: "off" | "brief" | "deep";
}

export interface DiarySettings {
  enabled: boolean;
  autoGenerate: boolean;
}

export interface DailyCardSettings {
  enabled: boolean;
}

export interface Settings {
  audioEnabled: boolean;
  /** 麻将等小游戏的事件音效；与跟随音乐、动画和桌宠互动相互独立。 */
  gameSound: boolean;
  /** 游戏音效音量，范围 0～1。 */
  gameSoundVolume: number;
  /** 麻将对局与结算音乐开关。 */
  gameMusic: boolean;
  /** 麻将音乐音量，范围 0～1。 */
  gameMusicVolume: number;
  activity: ActivityLevel;
  mouseTrack: boolean;
  idleMode: boolean;
  modelScale: number;
  /** 每个模型单独记录的大小（key = 模型名，用户调整过才记录） */
  modelScales: Record<string, number>;
  /** 天气城市名（中文），空则用 API 返回的英文名 */
  weatherCity: string;
  /** 天气气泡：点桌宠时弹出的信息面板（天气/待办/陪伴时间）；关掉后一律不弹 */
  weatherBubble: boolean;
  /**
   * 每个模型单独记录的角色边界松紧（key = 模型名）。
   *
   * 边界松紧本质上是「这个 PSD 的透明留白有多大」，换模型就该换一套；
   * 以前是全局单值，在模型 A 上拖过滑条再切到 B，B 的绿框/点击区/气泡位置就全偏了。
   */
  boundsPaddings: Record<string, BoundsPadding>;
  /** 点击区域圆角（按模型存，px）；0 = 直角，和绿框一样按模型独立 */
  boundsCorners: Record<string, number>;
  /**
   * 按模型保存的**一整套**调节（大小 + 边界 + 圆角）。
   *
   * 零散存了三处（modelScales / boundsPaddings / boundsCorners），切换模型时容易只恢复
   * 其中一项、或者某个写入路径忘了记录；这里存一份完整快照，切模型时整体套用，
   * 换回来就还是原来调好的样子，不用再拖一遍滑条。
   */
  modelProfiles: Record<string, { scale?: number; padding?: BoundsPadding; corner?: number }>;
  /** 旧/兜底圆角（按模型查不到时用它） */
  boundsCorner: number;
  /** 旧版的全局边界松紧：只用于首次迁移，新代码请用 boundsPaddings */
  boundsPadding: BoundsPadding;
  passthrough: boolean;
  /** 免确认 shell（持久化，重启后保持） */
  allowAllShell: boolean;
  /** 免确认写文件（持久化）：勾过确认气泡里的「以后不再确认」就置真 */
  allowAllFileWrite: boolean;
  /**
   * 文件禁止目录（一行一个，支持 # 注释）。
   * 小助手只能读写 桌面/文档/下载，这里是**额外**拉黑的目录 —— 例如把项目源码目录
   * 加进来，免得它改到自己头上。内置敏感项（AppData/.ssh/.git…）不依赖这项。
   */
  fileDenyPaths: string[];
  assistant: AssistantSettings;
  diary: DiarySettings;
  dailyCard: DailyCardSettings;
  /** 模型调节参数（per-model，key=模型名） */
  modelParams: Record<string, Record<string, number>>;
  /** 模型自动行为开关（per-model） */
  modelAuto: Record<string, Record<string, boolean>>;
  /** 歌词气泡：识别正在播放的歌并时不时弹出当前歌词（本地/在线歌词，无 token 消耗） */
  musicLyrics: boolean;
  /** 歌词翻译：在原文下方显示中文翻译（来源提供译文时才显示） */
  lyricsTranslate: boolean;
  /**
   * 歌词同步微调（**按歌记忆**）：键 = `标题|歌手`，值 = 毫秒，正数表示"歌词提前"。
   * 在线歌词是社区贡献的，不同歌的时间戳本身就参差不齐（同一首歌也可能偏半秒），
   * 全局提前量救不了这种差异，只能让用户按歌校准一次、之后一直准。
   */
  lyricOffsets: Record<string, number>;
  /** 麻将桌上的 AI 实时互动（需要配置 API Key；有节流与每局/每场上限） */
  gameTalk: boolean;
  /** 整点播报：每到整点让桌宠报一次时间（本地文案，零 token） */
  hourlyChime: boolean;
  /** 整点播报免打扰开关（时段由下面两个字段决定） */
  hourlyChimeQuiet: boolean;
  /** 免打扰开始小时（含），0~23，默认 23 */
  hourlyQuietStart: number;
  /** 免打扰结束小时（不含），0~23，默认 8 */
  hourlyQuietEnd: number;
  /** TTS 语音输出配置 */
  tts: {
    enabled: boolean;
    apiKey: string;
    speakerId: string;
    /**
     * 语音供应商：`volc` = 火山声音复刻（老方案，默认），
     * `aliyun` = 阿里云百炼 CosyVoice。
     *
     * 两家的参数体系不一样：火山的 speech_rate 是"偏移量"、情绪走 cot 标签 + context_texts；
     * 百炼的 rate 是"倍率"、情绪走 instruction 自然语言口令。所以必须显式分开，不能靠猜。
     */
    provider?: "volc" | "aliyun";
    /**
     * 百炼的「接口地址 / API Host」。
     *
     * 百炼的语音接口域名里带业务空间 ID（`https://{WorkspaceId}.cn-beijing.maas.aliyuncs.com`），
     * 老的 dashscope.aliyuncs.com 从 2026-09-30 起不再支持新特性，v3.5 只能走新域名，
     * 所以这一项只能让用户从控制台复制。
     */
    aliyunHost?: string;
    /** 百炼的语音模型，默认 cosyvoice-v3.5-flash（v3.5 没有系统音色，音色要先复刻） */
    aliyunModel?: string;
    /**
     * 音色 ID 按供应商各记一份：火山是 Speaker ID、百炼是 voice_id，两家不通用。
     * `speakerId` 始终是"当前这家在用的那个"，切供应商时从这份里取回，避免互相覆盖。
     */
    /**
     * 音色 ID 按「供应商:模型」各记一份。
     *
     * 百炼的音色**绑定 target_model**（换模型必须换 voice_id），火山也只有自己那套 Speaker ID，
     * 所以只按供应商记是不够的：切到 v3.5-plus 再切回来，ID 就串了。
     * 老存档里只有 volc / aliyun 两个键，读取时按"该供应商的默认模型"兜底。
     */
    speakerIds?: Record<string, string>;
    /**
     * 每个模型上次用的语言（含方言）也各记一份。
     *
     * 模型能念的语言本来就不一样（v2 只有中英、v3.5 有 16 种方言），
     * 所以换模型时不能沿用上一个模型的语言，得各自记住。
     */
    languages?: Record<string, string>;
    /**
     * 气泡文字跟语音同步（默认开）。
     *
     * 开：文字按朗读节奏逐字出现，念到哪儿看到哪儿；关：回到"文字先流式全出来"的旧行为。
     * 属于表现类参数，只给这一个总开关，具体节奏由播放时的音频时长决定。
     */
    syncBubble?: boolean;
    /**
     * 按标点插入显式换气停顿（百炼 SSML 的 `<break>`，默认开）。
     *
     * 标点只说"这儿断一下"，停多久模型自己发挥，长句容易一口气念完；
     * 这条把"该喘气"的位置和时长钉死。失败会自动退回纯文本，不会没声音。
     */
    ssmlBreath?: boolean;
    /**
     * 说方言时，在气泡下面显示一行普通话对照（只显示、不朗读，默认开）。
     * 方言的词用户不一定听得懂，这行是给他"看"的；不进历史、不送去合成。
     */
    dialectGloss?: boolean;
    /**
     * 增强语气（唯一对用户开放的开关）。
     *
     * 打开后用火山「声音复刻 2.0」的表现力增强版，**语气细节全部由 AI 自己决定**：
     * 走口令还是走逐句标签、语速音调怎么偏移、要不要共用 section_id，
     * 都按它这条回复的情绪标签自动选，不再让用户调一堆参数。
     * 官方提示这一档"存在效果抽卡"（同一句多次合成效果可能不同），所以默认关。
     */
    enhanced?: boolean;
  };
  /** 语音识别（输入）配置 */
  asr: {
    /**
     * 是否优先用云端模型识别（**默认关**）。
     * 关：Windows 上走浏览器原生 SpeechRecognition（系统识别）——流式、自带断句，
     *     中文短句比"整段 WAV 送云端"准得多，还不花识别费；原生不可用才降级到云端。
     * 开：不试原生，直接用硅基流动的 XingChen ASR。
     * Mac/Linux 没有原生识别，忽略此开关，一律走云端。
     */
    cloudFirst: boolean;
    /**
     * 采集端降噪 + 自动增益 + 回声消除（**默认关**）。
     * 理论上喧闹环境有用，但实测对小模型识别多为负收益（削齿音、把底噪拉高），
     * 所以默认不碰麦克风原始信号；需要时在面板里手动开。
     */
    denoise: boolean;
    /**
     * 一次性迁移标记：把"旧的默认值（cloudFirst/denoise 都 true）"改回新默认。
     * 老存档里这两个 true 是代码默认写进去的，不是用户选的，所以要主动覆盖一次；
     * 迁移之后用户再手动改就永久尊重。见 loadSettings()。
     */
    prefsV?: number;
    /**
     * 麦克风权限开关（应用内，立即生效）。
     * 关掉后点 🎤 直接提示权限已关闭、不会去开麦克风；
     * 同时在「🎤 语音识别设置」里会一并同步到 Windows 的麦克风隐私设置。
     */
    micAllowed: boolean;
  };

  /** 语音唤醒（本地 KWS，离线、不联网） */
  wake: {
    /** 总开关 */
    enabled: boolean;
    /** 唤醒词，多个用逗号/空格分隔（中英都行） */
    words: string;
    /** 触发阈值：0.1 最灵敏、0.9 最严格（默认 0.25） */
    threshold: number;
  };
}

/** 把存档里可能被手改坏的数值夹回合法区间（NaN/空值回落到默认） */
function clampNum(v: unknown, min: number, max: number, dflt: number): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return dflt;
  return Math.max(min, Math.min(max, n));
}

const DEFAULTS: Settings = {
  audioEnabled: true,
  gameSound: true,
  gameSoundVolume: 0.3,
  gameMusic: true,
  gameMusicVolume: 0.18,
  activity: "low",
  mouseTrack: false,
  idleMode: false,
  modelScale: 1,
  modelScales: {},
  weatherCity: "",
  weatherBubble: true,
  boundsPaddings: {},
  boundsCorners: {},
  modelProfiles: {},
  boundsCorner: 0,
  boundsPadding: { left: 0, right: 0, top: 0, bottom: 0 },
  passthrough: false,
  allowAllShell: false,
  allowAllFileWrite: false,
  fileDenyPaths: [],
  assistant: {
    enabled: false,
    provider: "deepseek",
    model: "",
    persona: "",
    personaFree: "",
    personaFields: {
      name: "",
      age: "",
      identity: "",
      world: "",
      desire: "",
      traits: "",
      speech: "",
      catchphrase: "",
      emoji: "",
    },
    customBaseUrl: "",
    personaPresets: [],
    presets: [],
    activePresetId: "",
    historyLang: "",
    greetInterval: 20,
    autoScreen: true,
    inputIdleHideSec: 8,
    nickname: "",
    shortcut: "",
    voiceShortcut: "",
    imageModel: "",
    outputLanguage: "",
    thinkMode: "brief",
  },
  diary: {
    enabled: true,
    autoGenerate: true,
  },
  dailyCard: {
    enabled: true,
  },
  modelParams: {},
  modelAuto: {},
  musicLyrics: true,
  lyricsTranslate: true,
  lyricOffsets: {},
  gameTalk: false,
  hourlyChime: true,
  hourlyChimeQuiet: true,
  hourlyQuietStart: 23,
  hourlyQuietEnd: 8,
  tts: {
    enabled: false,
    apiKey: "",
    speakerId: "",
    provider: "volc",
    aliyunHost: "",
    aliyunModel: "cosyvoice-v3.5-flash",
    speakerIds: {},
    languages: {},
    syncBubble: true,
    ssmlBreath: true,
    dialectGloss: true,
    enhanced: false,
  },
  asr: {
    cloudFirst: false,
    denoise: false,
    prefsV: 2,
    micAllowed: true,
  },
  wake: {
    enabled: false,
    words: "小肥鱼",
    threshold: 0.15,
  },
};

/** 活动频率表情因子：越大表情/活动越少（渲染器用） */
const ACTIVITY_FACTOR: Record<ActivityLevel, number> = {
  low: 4,
  mid: 2,
  high: 1,
};

let currentFactor = ACTIVITY_FACTOR[DEFAULTS.activity];
let currentLevel: ActivityLevel = DEFAULTS.activity;

/**
 * 结构化人设 → 一段提示词。
 * 只拼非空项；自由人设放在最后，方便用户写「补充说明」。
 */
export function snapshotPersonaPreset(a: AssistantSettings, id: string, name: string): PersonaPreset {
  return { id, name, fields: { ...a.personaFields }, free: a.personaFree, nickname: a.nickname };
}

export function applyPersonaPreset(a: AssistantSettings, preset: PersonaPreset): void {
  a.personaFields = { ...preset.fields };
  a.personaFree = preset.free;
  a.nickname = preset.nickname;
  a.personaInitialized = true;
  a.persona = composePersona(a);
}

export function composePersona(a: AssistantSettings): string {
  const f = a.personaFields ?? DEFAULTS.assistant.personaFields;
  const lines: string[] = [];
  if (f.name?.trim()) lines.push(`你的名字是「${f.name.trim()}」。`);
  if (f.age?.trim()) lines.push(`年龄：${f.age.trim()}`);
  if (f.identity?.trim()) lines.push(`身份：${f.identity.trim()}`);
  if (f.world?.trim()) lines.push(`所处世界：${f.world.trim()}`);
  if (f.desire?.trim()) lines.push(`你真正想要的：${f.desire.trim()}`);
  if (f.traits?.trim()) lines.push(`性格：${f.traits.trim()}`);
  if (f.speech?.trim()) lines.push(`说话方式：${f.speech.trim()}`);
  if (f.catchphrase?.trim()) lines.push(`口头禅：${f.catchphrase.trim()}`);
  if (f.emoji?.trim()) lines.push(`喜欢用的表情/动作：${f.emoji.trim()}`);
  const free = (a.personaFree ?? "").trim();
  if (free) lines.push(free);
  // 称呼放在**最后**：模型对末尾最敏感，自由人设里就算写了别的叫法也压得住。
  // 用户要求「对用户的称呼不能随便就换」——所以这里是硬约束，且只有一个来源
  // （设置里的「对用户的称呼」），没填就统一用「你」，不许自己发明昵称。
  const nick = (a.nickname ?? "").trim();
  lines.push(
    nick
      ? `对用户的称呼固定是「${nick}」：需要称呼时只用这个，不要换成别的叫法或自创昵称；自然省略也可以。`
      : `对用户的称呼没有指定：一律直接用「你」，不要自创昵称（主人/宝贝/亲爱的/小朋友之类都不要用）。`,
  );
  return lines.join("\n");
}

/**
 * 人设锚点：把人格压成**一句话**，贴在每次请求的末尾。
 *
 * 为什么需要它：完整人设（1000+ 字）永远排在请求的**最前面**，而最近的消息、画像、
 * 记忆、环境、语言指令全在后面几百上千个 token 之后。模型对末尾最敏感，于是很容易
 * 回到"助手/客服"的默认腔调——用户感受就是"人设设置好了，但聊起来体现不出来"。
 *
 * 这里只取最影响口吻的三样：名字、性格、说话方式，且各截一段，成本约 60~80 token。
 * 注意：它只是**提醒**，完整人设仍然在 system 里，别指望一句话能替代。
 */
export function composePersonaAnchor(a: AssistantSettings, maxChars = 110): string {
  const f = a.personaFields ?? DEFAULTS.assistant.personaFields;
  const nick = (a.nickname ?? "").trim();
  // 名字字段常写成「大肥鱼、本鱼、DeepSeek娘（…）」，只取第一个当自称
  const first = (f.name ?? "").split(/[、,，(/（]/)[0].trim();
  const clip = (t: string, n: number) => t.trim().replace(/[。；;，,、\s]+$/, "").slice(0, n);
  const traits = clip(f.traits ?? "", 32);
  const speech = clip(f.speech ?? "", 44);
  if (!first && !traits && !speech) return "";
  const parts: string[] = [];
  if (first) parts.push(`你就是「${first}」，不是助手也不是客服`);
  if (nick) parts.push(`可叫「${nick}」`);
  if (traits) parts.push(`性格：${traits}`);
  if (speech) parts.push(`说话：${speech}`);
  let out = `【人设提醒·你正在扮演】${parts.join("；")}。`;
  if (out.length > maxChars) {
    // 截断时退回最近的分号，避免把半句话留在末尾
    const cut = out.slice(0, maxChars - 1);
    const i = cut.lastIndexOf("；");
    out = (i > 20 ? cut.slice(0, i) : cut) + "…";
  }
  return out;
}

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    // 嵌套对象深合并：旧版本存档缺少新字段时回退默认值
    const s: Settings = {
      ...DEFAULTS,
      ...parsed,
      assistant: {
        ...DEFAULTS.assistant,
        ...(parsed.assistant ?? {}),
        // 旧存档只有 persona：把它当作「自由人设」，别让用户升级后看到空白
        personaFree:
          (parsed.assistant?.personaFree ?? parsed.assistant?.persona ?? "") as string,
        personaFields: { ...DEFAULTS.assistant.personaFields, ...(parsed.assistant?.personaFields ?? {}) },
        personaPresets: Array.isArray(parsed.assistant?.personaPresets) ? parsed.assistant.personaPresets : [],
      },
      diary: { ...DEFAULTS.diary, ...(parsed.diary ?? {}) },
      dailyCard: { ...DEFAULTS.dailyCard, ...(parsed.dailyCard ?? {}) },
      tts: {
        ...DEFAULTS.tts,
        ...(parsed.tts ?? {}),
        // 老存档里那几个细项（expressive / toneMode / speechRate / pitch / sectionContext）
        // 已合并成一个 enhanced：只要用户当初开过表现力模式，就当作开了增强语气
        enhanced: (parsed.tts?.enhanced ?? parsed.tts?.expressive ?? false) === true,
      },
      asr: { ...DEFAULTS.asr, ...(parsed.asr ?? {}) },
    };
    // 一次性迁移：老存档的 cloudFirst/denoise=true 是旧代码默认值（不是用户选的），
    // 而那套默认把识别从「系统识别」换成了「云端 + 采集端降噪」，实测让识别变差。
    // 这里只在 prefsV 缺失（迁移前）时覆盖一次，之后用户手改成什么就尊重什么。
    if ((parsed.asr?.prefsV ?? 0) < 2) {
      s.asr = { ...s.asr, cloudFirst: false, denoise: false, prefsV: 2 };
      try { localStorage.setItem(KEY, JSON.stringify({ ...parsed, asr: s.asr })); } catch { /* 忽略 */ }
    }
    s.gameSound = s.gameSound !== false;
    s.gameSoundVolume = Math.max(0, Math.min(1, Number.isFinite(Number(s.gameSoundVolume)) ? Number(s.gameSoundVolume) : DEFAULTS.gameSoundVolume));
    s.gameMusic = s.gameMusic !== false;
    s.gameMusicVolume = Math.max(0, Math.min(1, Number.isFinite(Number(s.gameMusicVolume)) ? Number(s.gameMusicVolume) : DEFAULTS.gameMusicVolume));
    // 禁止目录：存档可能被手改坏，这里兜一层类型
    s.fileDenyPaths = Array.isArray(s.fileDenyPaths)
      ? s.fileDenyPaths.filter((p): p is string => typeof p === "string" && p.trim() !== "")
      : [];
    currentFactor = ACTIVITY_FACTOR[s.activity] ?? ACTIVITY_FACTOR.mid;
    currentLevel = s.activity ?? DEFAULTS.activity;
    // 首次启动 / 人设完全为空：默认装上内置「大肥鱼」。
    // 用 isPersonaBlank 判断而不是把 DEFAULTS 改掉 —— 这样用户主动清空人设时仍然是空白。
    if (!s.assistant.personaInitialized && isPersonaBlank(s.assistant)) {
      const builtin = findBuiltinPersona(DEFAULT_BUILTIN_PERSONA_ID);
      if (builtin) {
        s.assistant.personaFields = { ...builtin.fields };
        s.assistant.personaFree = builtin.free;
        if (!(s.assistant.nickname ?? "").trim()) s.assistant.nickname = builtin.suggestedNickname;
        s.assistant.persona = composePersona(s.assistant);
      }
      // 落盘标记：用户以后主动清空人设（选「空白人设」）时，不会再被自动塞回来
      s.assistant.personaInitialized = true;
      try {
        localStorage.setItem(KEY, JSON.stringify(s));
      } catch { /* 忽略 */ }
    }
    // 生图接入迁移：老存档里"生图模型"是对话端点上的衍生值（imageModel）。
    // 现在生图是独立接入，这里把它一次性搬成一条显式配置，行为保持不变；
    // 之后用户在面板里改厂商/Key 就是改这条配置。迁移过就永不再跑（image 已存在）。
    if (!s.assistant.image && (s.assistant.imageModel ?? "").trim()) {
      // 对话供应商里能直接当生图用的（OpenAI 兼容 + 有 /images/generations）就沿用，
      // 其余（deepseek / moonshot / groq…）没有生图接口，落成「自定义」等用户确认改。
      const imageable = new Set(["siliconflow", "zhipu", "ark", "openai", "xai", "custom"]);
      const sameProvider = imageable.has(s.assistant.provider);
      s.assistant.image = {
        provider: (sameProvider ? s.assistant.provider : "custom") as ImageProviderId,
        model: (s.assistant.imageModel ?? "").trim(),
        customBaseUrl: sameProvider ? "" : (s.assistant.customBaseUrl ?? ""),
        migratedFromChat: true,
      };
      // 让 main.ts 启动时弹一句"生图接入已独立，去确认一下"，弹完自己清掉
      s.assistant.imageMigrationNotice = true;
      try {
        localStorage.setItem(KEY, JSON.stringify(s));
      } catch { /* 忽略 */ }
    }
    // 生图配置形状兜底：面板里选「不接入」会写回空字符串，这里统一成"没有这条配置"；
    // 其余字段补成字符串，避免下游到处写 `?? ""`。
    if (s.assistant.image) {
      const img = s.assistant.image as Partial<ImageSettings> & { provider?: string };
      if (!img.provider) {
        delete s.assistant.image;
      } else {
        s.assistant.image = {
          provider: img.provider as ImageProviderId,
          model: String(img.model ?? ""),
          customBaseUrl: String(img.customBaseUrl ?? ""),
          activePresetId: String(img.activePresetId ?? ""),
          presets: Array.isArray(img.presets) ? img.presets : [],
          ...(img.migratedFromChat ? { migratedFromChat: true } : {}),
          ...(img.keyMigrated ? { keyMigrated: true } : {}),
        };
        // 生图还没预设时有两条路会走到这里：
        //   ①刚从"对话端点自动识别"迁过来的老配置；②用户已经手填过一套配置。
        // 两种都自动收进一个名为「默认」的预设，这样预设列表一打开就有东西，
        // 用户也能立刻再存第二套（Key 之后由 main.ts 异步搬进 imagePreset:<id>）。
        if (!s.assistant.image.presets?.length) {
          const id = `i${Date.now().toString(36)}`;
          s.assistant.image.presets = [{
            id,
            name: "默认",
            provider: s.assistant.image.provider,
            model: s.assistant.image.model,
            customBaseUrl: s.assistant.image.customBaseUrl,
          }];
          s.assistant.image.activePresetId = s.assistant.image.activePresetId || id;
          s.assistant.image.keyMigrated = false;
          // 立即落盘：预设 id 是现生成的，不存下来会在每次 load 时换一个新 id（Key 槽位就跟着漂）
          try {
            localStorage.setItem(KEY, JSON.stringify(s));
          } catch { /* 忽略 */ }
        }
      }
    }
    return s;
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveSettings(s: Settings) {
  currentFactor = ACTIVITY_FACTOR[s.activity] ?? ACTIVITY_FACTOR.mid;
  currentLevel = s.activity ?? DEFAULTS.activity;
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* 忽略 */
  }
}

/** 各渲染器/引擎每帧读取的活动因子（模块级缓存，零开销） */
export function getActivityFactor(): number {
  return currentFactor;
}

/** 当前活动频率档位（动作池分级用） */
export function getActivityLevel(): ActivityLevel {
  return currentLevel;
}

export function nextActivity(s: Settings): ActivityLevel {
  const order: ActivityLevel[] = ["low", "mid", "high"];
  const i = order.indexOf(s.activity);
  return order[(i + 1) % order.length];
}

export const ACTIVITY_LABEL: Record<ActivityLevel, string> = {
  low: "低",
  mid: "中",
  high: "高",
};
