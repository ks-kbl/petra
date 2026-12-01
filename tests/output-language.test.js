/**
 * 语言指令的**位置**——主动问候"偶尔说中文"的根因测试。
 *
 * 事实链：
 *   1. 语言指令只放在 prompt 中段时，后面还跟着中文要求（"要求：简短（1-2句）、
 *      口语化、不要像客服"），模型顺着最近的中文继续写 → 整句中文；
 *   2. 连 "第一行原文 + --- + 中文翻译" 的格式也一起丢，TTS 只读 `---` 之前的部分
 *      （TTSPlayer.pushDelta 里遇 "\n---" 就截断），于是中文被念出来。
 * 所以这里锁的不是"指令内容对不对"，而是"指令必须压在最后一行、后面不许再有中文"。
 */
const path = require("node:path");
const fs = require("node:fs");

let pass = 0;
let fail = 0;
function check(name, ok, extra = "") {
  if (ok) {
    pass++;
    console.log("PASS " + name);
  } else {
    fail++;
    console.log("FAIL " + name + (extra ? "  → " + extra : ""));
  }
}

const ol = require("./build/utils/outputLanguage.js");
const pp = require("./build/assistant/proactivePrompts.js");

// ---------- 基础语义 ----------
const jaInstruction = ol.buildLanguageInstruction("ja", { withTranslation: true });
check("system 侧指令要求用日语", jaInstruction.includes("日语"));
check("system 侧指令给出 --- 翻译格式", jaInstruction.includes("---"));

const jaReminder = ol.buildLanguageReminder("ja", { withTranslation: true });
check("末尾提醒用日语且点明第 1 行", jaReminder.includes("日语") && jaReminder.includes("第 1 行"));
check("末尾提醒带上 --- 分隔符要求", jaReminder.includes("---"));
check("中文/自动时不给提醒（不干扰中文用户）", ol.buildLanguageReminder("zh-cn") === "" && ol.buildLanguageReminder("") === "");

const noTrans = ol.buildLanguageReminder("ja");
check("非翻译场景的提醒更短（主聊天用）", noTrans.includes("日语") && !noTrans.includes("第 1 行"));

// ---------- 问候：语言提醒必须在最后一行 ----------
const parts = {
  timeStr: "2026/10/7 09:32:42",
  dayOfWeek: "星期三",
  ctx: "正在使用：VS Code",
  memoryBlock: "\n关于用户的记忆：\n- [habit] 早上背单词",
  comfortLine: "",
  outputLanguage: "ja",
};
const greet = pp.buildGreetingPrompt(parts);

check("问候 prompt 以语言提醒结尾", greet.trimEnd().endsWith(jaReminder), JSON.stringify(greet.slice(-60)));
check(
  "★ 语言提醒排在中文要求之后（口语化 / 不要像客服 都在它前面）",
  greet.indexOf(jaReminder) > greet.indexOf("口语化") && greet.indexOf(jaReminder) > greet.indexOf("不要像客服"),
);
check(
  "★ 提醒之后不再有任何中文要求",
  greet.slice(greet.indexOf(jaReminder) + jaReminder.length).trim() === "",
  JSON.stringify(greet.slice(greet.indexOf(jaReminder) + jaReminder.length)),
);
check("问候正文仍是中文 prompt（指令语言与输出语言无关）", greet.includes("[主动问候]") && greet.includes("两个信息来源") && greet.includes("窗口检查"));
check("旧的「把语言指令埋在中段」的写法已消失", !greet.includes("【最高优先级·最终指令】"));

// ---------- 抽卡点评：同一不变式 ----------
const card = { rarity: "SSR", theme: "晨光", baseText: "今天也要加油", aiText: "今天也要加油" };
const comment = pp.buildCardCommentPrompt(card, "ja");
check("抽卡点评 prompt 也以语言提醒结尾", comment.trimEnd().endsWith(jaReminder));
check("抽卡点评的提醒也在中文要求之后", comment.indexOf(jaReminder) > comment.indexOf("直接对用户说话"));
check("抽卡点评正文保留卡面信息", comment.includes("SSR") && comment.includes("晨光"));

// ---------- 中文用户：一个字都不能变 ----------
const zhGreet = pp.buildGreetingPrompt({ ...parts, outputLanguage: "zh-cn" });
check("中文时不追加提醒", !zhGreet.includes("[系统提醒"));
check("中文时问候正文以 JSON 格式要求收尾", zhGreet.trimEnd().endsWith("要发给用户的问候\"}"));
const autoGreet = pp.buildGreetingPrompt({ ...parts, outputLanguage: "" });
check("语言为自动时同样不追加提醒", autoGreet === zhGreet);

// ---------- 双保险：system 侧那份也不能丢 ----------
const antiImitation = "历史里如果有其他语言或方言的回复，那是之前的设置，不要模仿。";
check(
  "system 侧指令包含语言要求与防模仿旧语言",
  pp.proactiveLangInstruction("ja").startsWith(jaInstruction) && pp.proactiveLangInstruction("ja").includes(antiImitation),
  pp.proactiveLangInstruction("ja"),
);
check(
  "中文时不再强制外语，但仍压住旧方言/旧语言",
  !pp.proactiveLangInstruction("zh-cn").includes("你必须全程用") && pp.proactiveLangInstruction("zh-cn").includes(antiImitation),
  pp.proactiveLangInstruction("zh-cn"),
);
// 用户原话：「语言换回来还是会抽风说之前的方言格式」——换语言那轮要有明确边界
check(
  "★ 方言换普通话时明确要求改口",
  /之前用的是广东话/.test(ol.buildLanguageSwitchNote("zh-yue", "zh-cn")) &&
    /从这一句起改成中文（普通话）/.test(ol.buildLanguageSwitchNote("zh-yue", "zh-cn")) &&
    /不要照着说/.test(ol.buildLanguageSwitchNote("zh-yue", "zh-cn")),
  ol.buildLanguageSwitchNote("zh-yue", "zh-cn"),
);
check("语言没变时不插边界", ol.buildLanguageSwitchNote("zh-cn", "zh-cn") === "");
check(
  "★ 方言指令要求不要模仿历史里的普通话/外语回复",
  /不要模仿/.test(ol.buildLanguageInstruction("zh-sichuan")) &&
    /不要模仿/.test(ol.buildLanguageInstruction("ja")),
);

// ---------- 出口覆盖检查：三条 AI 出口都必须带提醒 ----------
// 语言问题以前就是"某个出口漏了一条指令"——这里用源码级检查防止再漏。
const panelSrc = fs.readFileSync(path.join(__dirname, "..", "src", "assistant", "AssistantPanel.ts"), "utf8");
const greetingCall = /buildGreetingPrompt\(/;
const cardCall = /buildCardCommentPrompt\(/;
check("问候出口走 buildGreetingPrompt", greetingCall.test(panelSrc));
check("抽卡点评出口走 buildCardCommentPrompt", cardCall.test(panelSrc));
check("主聊天出口也用了末尾提醒", /conversationReplyReminder\(outLang/.test(panelSrc) && /tailInstruction: langReminder/.test(panelSrc));
check(
  "三条出口都通过 proactivePrompts / 提醒函数带语言指令（没有裸 prompt 直拼）",
  (panelSrc.match(/proactiveLangInstruction\(/g) || []).length >= 2,
);

// ---------- 主动问候：双来源 + 未回复话题约束 + JSON 解析 ----------
const insight = pp.buildGreetingPrompt({
  ...parts,
  windowInfo: "VS Code（窗口标题：main.ts - Petra - Visual Studio Code）",
  screenshotAvailable: true,
  previousGreeting: { summary: "主人在写代码", greeting: "又在敲代码呀？" },
  recentGreetingTopics: ["主人在写代码"],
});
check("问候 prompt 同时包含窗口检查与截图来源", insight.includes("窗口检查") && insight.includes("屏幕截图"));
check("问候 prompt 写入上一次未回复的问候", insight.includes("上一次问候用户没有回复") && insight.includes("又在敲代码呀"));
check("问候 prompt 写入今天已问候话题", insight.includes("今天已经问候过的话题"));
check("问候 prompt 要求换不同话题", insight.includes("必须换一个完全不同的话题"));
const sharedParts = { timeStr: "2026/10/7 09:32:42", dayOfWeek: "星期三", memoryBlock: "", comfortLine: "", outputLanguage: "ja", sharedThread: "我测完这版告诉你" };
const shared = pp.buildGreetingPrompt(sharedParts);
check("问候可以引用用户主动约好的话头，禁止猜结果", /我测完这版告诉你/.test(shared) && /不催进度、不猜结果/.test(shared));
check("上次问候未回复时不启用额外话头", !pp.buildGreetingPrompt({ ...sharedParts, previousGreeting: { greeting: "早呀" } }).includes(sharedParts.sharedThread));
check("中文主动问候也尊重显式文体切换", pp.buildGreetingPrompt({ ...sharedParts, outputLanguage: "", registerReminder: "现在和接下来的对话都用白话" }).endsWith("现在和接下来的对话都用白话"));
check("引用话头后仍把语言提醒放末尾", shared.endsWith(jaReminder));
check("问候 prompt 要求输出 summary/greeting JSON", insight.includes('"summary"') && insight.includes('"greeting"'));

const parsedGreeting = pp.parseGreetingResult('```json\n{"summary":"主人在写代码","greeting":"写累了吧，喝口水～"}\n```');
check("能解析带代码块的 JSON 问候", parsedGreeting.parsed === true && parsedGreeting.summary === "主人在写代码" && parsedGreeting.greeting === "写累了吧，喝口水～");
const badGreeting = pp.parseGreetingResult("今天辛苦啦");
check("非 JSON 输出回退为整段问候", badGreeting.parsed === false && badGreeting.greeting === "今天辛苦啦");
const loose = pp.parseGreetingResult('{"summary":"在看文档","greeting":"第一行\n第二行"}');
check("JSON 字符串里未转义换行也能救出 greeting", loose.parsed === true && loose.greeting.includes("第一行") && loose.greeting.includes("第二行"), JSON.stringify(loose));

// ---------- 方言：既管文字口吻，也管朗读口音 ----------
// 用户的要求：「如果用户选择方言，那么 AI 的回复也应该符合该方言的特征」。
// 所以方言不能套外语那套（"绝对不要夹杂中文"会直接把方言逼回普通话）。
const scInstr = ol.buildLanguageInstruction("zh-sichuan", { withTranslation: true });
check("方言指令要求用四川话", scInstr.includes("四川话"));
check("★ 方言不套外语那条「不许夹杂中文」", !scInstr.includes("绝对不要夹杂中文"), scInstr);
check("★ 方言不要求 --- 中文翻译（方言本来就是中文）", !scInstr.includes("---"), scInstr);
check("方言的末尾提醒点名四川话", ol.buildLanguageReminder("zh-sichuan").includes("四川话"));
check(
  "方言算中文系（不该再翻一遍中文）",
  ol.isChineseOutput("zh-sichuan") && ol.isChineseOutput("zh-cn") && ol.isChineseOutput("") && !ol.isChineseOutput("ja"),
);
check(
  "★ 方言交给百炼的指令要求连贯、别一字一顿（而不是「句子短」）",
  /四川话/.test(ol.ttsDialectInstruction("zh-sichuan")) &&
    /口语/.test(ol.ttsDialectInstruction("zh-sichuan")) &&
    /连贯|别一字一顿/.test(ol.ttsDialectInstruction("zh-sichuan")) &&
    ol.ttsDialectInstruction("ja") === "",
);

// ---------- 方言不能"死板、不会断句" ----------
// 用户原话：「方言的输出太死板了，不会断句」。根因是指令只说了"用方言"，
// 没说"怎么说"——模型于是拿书面的长句结构讲方言，念出来就是念稿。
const sc = ol.dialectOf("zh-sichuan");
check("方言配方有典型用词", !!sc && /啥子|要得|巴适/.test(sc.words), sc && sc.words);
check("方言配方有语气描述", !!sc && sc.tone.length > 0, sc && sc.tone);
check("方言配方有语速/停顿倍率", !!sc && sc.rate > 0 && sc.pause > 0, sc && `${sc.rate}/${sc.pause}`);
check("★ 方言指令要求按意思说完整句，而非每几个字加标点", /说完整一句/.test(scInstr) && /别每几个字/.test(scInstr), scInstr);
check("★ 方言指令带上该方言的典型用词", /啥子|要得|巴适/.test(scInstr), scInstr);
check("★ 方言指令要求口语化、不许念稿", /口语|不是.{0,4}念稿|口头禅/.test(scInstr), scInstr);
check("不同方言的语速确实不同", ol.dialectOf("zh-dongbei").rate !== ol.dialectOf("zh-yunnan").rate);
check("16 种方言都有完整配方", ol.DIALECTS.every((d) => d.words && d.tone && d.rate > 0 && d.pause > 0));
// 她得知道自己说的是什么话：被问「你说的是什么话」要能答出来
const styleSc = ol.buildSpeechStyleNote("zh-sichuan");
check("★ 方言模式告诉模型自己说的是四川话", /四川话/.test(styleSc) && /什么话|什么方言/.test(styleSc), styleSc);
check("方言模式明确禁止答成「中文」或反问", /别答成"中文"|别答成「中文」|反问/.test(styleSc), styleSc);
check("外语模式同样自报语言", /日语/.test(ol.buildSpeechStyleNote("ja")) && /问起/.test(ol.buildSpeechStyleNote("ja")));
check("中文/自动不注入（不打扰）", ol.buildSpeechStyleNote("") === "" && ol.buildSpeechStyleNote("zh-cn") === "");
// 语气词轮换：防止每句都挂同一个"啥子"变成复读机
check("每种方言都有句末语气词候选", ol.DIALECTS.every((d) => d.particles && d.particles.length > 0));
check("★ 方言指令要求语气词轮换、别句句都挂", /轮换/.test(scInstr) && /别句句/.test(scInstr), scInstr);
check("语气词候选确实写进了指令", scInstr.includes(ol.dialectOf("zh-sichuan").particles));
check(
  "方言的 language_hints 归到中文",
  JSON.stringify(ol.ttsLanguageHints("zh-sichuan")) === '["zh"]' &&
    JSON.stringify(ol.ttsLanguageHints("en")) === '["en"]' &&
    JSON.stringify(ol.ttsLanguageHints("es-es")) === '["es"]' &&
    JSON.stringify(ol.ttsLanguageHints("")) === "[]",
);

// ---------- 下拉只列当前模型真能念的语言 ----------
const v35 = ol.ttsLanguageOptions("aliyun", "cosyvoice-v3.5-flash").map(([c]) => c);
check("★ v3.5 有方言也有印尼语等 10 种外语", v35.includes("zh-sichuan") && v35.includes("id") && v35.includes("vi"), String(v35.length));
const v3plus = ol.ttsLanguageOptions("aliyun", "cosyvoice-v3-plus").map(([c]) => c);
check("★ v3-plus 有方言但没有泰/印尼/越", v3plus.includes("zh-sichuan") && !v3plus.includes("th") && !v3plus.includes("id") && v3plus.includes("ru"));
const v2 = ol.ttsLanguageOptions("aliyun", "cosyvoice-v2").map(([c]) => c);
check("★ cosyvoice-v2 只有自动/普通话/英语", v2.length === 3 && !v2.includes("zh-sichuan"), JSON.stringify(v2));
const volcLangs = ol.ttsLanguageOptions("volc", "").map(([c]) => c);
check("火山不提供方言（它念不出来）", !volcLangs.includes("zh-sichuan") && volcLangs.includes("en"));
check(
  "★ 换模型后念不出的语言降级成「自动」",
  ol.sanitizeOutputLanguage("zh-sichuan", "aliyun", "cosyvoice-v2") === "" &&
    ol.sanitizeOutputLanguage("zh-sichuan", "aliyun", "cosyvoice-v3.5-flash") === "zh-sichuan" &&
    ol.sanitizeOutputLanguage("en", "volc", "") === "en",
);
console.log(`\noutput-language: pass=${pass} fail=${fail}`);
if (fail > 0) process.exit(1);
