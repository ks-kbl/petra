/**
 * 韵律标记解析（AI 标"该拖/该重"，本地按字级时间戳执行）。
 * 守三件事：标记不能漏到显示/朗读里；定位靠文字匹配（不信字符下标）；
 * 找不到对应字就返回空（宁可不处理，也不能改错位置）。
 */
const Module = require("node:module");
global.window = {};
const playerPath = require.resolve("./build/tts/TTSPlayer.js");
const originalLoad = Module._load;
let mod;
try {
  Module._load = function (request, parent, ...rest) {
    if (request === "@tauri-apps/api/core") return { invoke: async () => "" };
    return originalLoad.call(this, request, parent, ...rest);
  };
  mod = require(playerPath);
} finally {
  Module._load = originalLoad;
}
const { parseProsodyMarks, windowForMark, factorForMark } = require("./build/tts/prosodyMarks.js");

let n = 0;
const ok = (name, cond, extra = "") => {
  n++;
  if (!cond) { console.error("FAIL", name, extra); process.exitCode = 1; }
  else console.log("PASS", name);
};

const a = parseProsodyMarks("那就[拖]要得[/拖]，我等你。");
ok("★ 标记从正文里剥掉", a.plain === "那就要得，我等你。", a.plain);
ok("★ 标记被记下来（类型+文字）", a.marks.length === 1 && a.marks[0].kind === "stretch" && a.marks[0].text === "要得", JSON.stringify(a.marks));

const b = parseProsodyMarks("我[重]真的[/重]没骗你");
ok("重音标记", b.marks[0]?.kind === "stress" && b.plain === "我真的没骗你", b.plain);

const c = parseProsodyMarks("普通一句话");
ok("没有标记时原样不变", c.plain === "普通一句话" && c.marks.length === 0);

const d = parseProsodyMarks("坏掉的[拖]标记，没闭合");
ok("★ 残标记不念出来", !d.plain.includes("[拖]") && d.plain.includes("坏掉的"), d.plain);

const words = [
  { text: "那", beginMs: 0, endMs: 180 },
  { text: "就", beginMs: 180, endMs: 320 },
  { text: "要", beginMs: 320, endMs: 520 },
  { text: "得", beginMs: 520, endMs: 760 },
  { text: "，", beginMs: 760, endMs: 800 },
];
const w = windowForMark(words, "要得");
ok("★ 文字能映射到毫秒窗口", !!w && w.startMs === 320 && w.endMs === 760, JSON.stringify(w));
ok("找不到的字返回 null（宁可不改）", windowForMark(words, "巴适") === null);
ok("空输入不炸", windowForMark(undefined, "要得") === null && windowForMark(words, "") === null);
ok("拖长 > 1，重音 < 1", factorForMark("stretch") > 1 && factorForMark("stress") < 1);

console.log(`prosody-marks: pass=${n} fail=${process.exitCode ? 1 : 0}`);