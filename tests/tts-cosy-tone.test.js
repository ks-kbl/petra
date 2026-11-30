/**
 * 百炼 CosyVoice 的语气换算（纯函数 cosyTone）。
 *
 * 守三件事：
 * ① 火山的"偏移百分比"换算成百炼的"倍率"不能直接对传（+6 不能变成 6 倍速）；
 * ② 增强语气关着时不许擅自加情绪口令；
 * ③ 每句口令都要在官方 100 字符限制内（汉字按 2 计），超了整次请求会被判参数错。
 */
const Module = require("node:module");
global.window = {};
const playerPath = require.resolve("./build/tts/TTSPlayer.js");
const originalLoad = Module._load;
let mod;
try {
  Module._load = function (request, parent, ...rest) {
    if (request === "@tauri-apps/api/core") {
      return { invoke: async () => "" };
    }
    return originalLoad.call(this, request, parent, ...rest);
  };
  mod = require(playerPath);
} finally {
  Module._load = originalLoad;
}
const { cosyTone } = mod;

let n = 0;
const ok = (name, cond, extra = "") => {
  n++;
  if (!cond) {
    console.error("FAIL", name, extra);
    process.exitCode = 1;
  } else console.log("PASS", name);
};

const happy = cosyTone("happy", 0, false);
ok("★ 偏移百分比 → 倍率（+6 → 1.06）", happy.rate === 1.06, JSON.stringify(happy));
ok("往慢里算也对（sad -8 → 0.92）", cosyTone("sad", 0, false).rate === 0.92, JSON.stringify(cosyTone("sad", 0, false)));
ok(
  "★ 情绪叠加心情后夹在 0.84~1.16",
  cosyTone("angry", 99, false).rate === 1.16 && cosyTone("sad", -99, false).rate === 0.84,
  `${cosyTone("angry", 99, false).rate} / ${cosyTone("sad", -99, false).rate}`,
);
ok("★ 增强语气关着不发 instruction", happy.instruction === undefined, JSON.stringify(happy));
const on = cosyTone("happy", 0, true);
ok("★ 增强语气开着带情绪口令", typeof on.instruction === "string" && /轻快/.test(on.instruction), String(on.instruction));
ok("未知情绪回落 neutral", /自然/.test(String(cosyTone("??", 0, true).instruction)));
const cost = (s) =>
  [...String(s)].reduce(
    (a, ch) => a + (/[\u2E80-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF]/.test(ch) ? 2 : 1),
    0,
  );
const all = ["happy", "shy", "sad", "angry", "surprised", "neutral"].map((e) => cosyTone(e, 0, true).instruction);
ok("★ 每句口令都在 100 字符限制内", all.every((s) => cost(s) > 0 && cost(s) <= 100), all.map((s) => `${String(s).slice(0, 4)}:${cost(s)}`).join(" "));

console.log(`tts-cosy-tone: pass=${n} fail=${process.exitCode ? 1 : 0}`);