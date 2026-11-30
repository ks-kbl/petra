/**
 * 自定义端点 / 中转站兼容性测试。
 *
 * 覆盖用户报障的两个根因：
 * 1. 中转站不实现 /models：只填端点 + Key、没填模型时，要能从 /models 自动挑一个
 *    对话模型（不能选 embedding/tts），而不是直接报"未设置模型名"。
 * 2. 部分模型 / 中转站不支持 tools 或 stream：先带 tools 请求失败后，要自动降级为
 *    纯文本请求，后续同一端点也不再重复失败。
 *
 * 运行：node tests/assistant-compat.test.js（由 npm run test:assistant 串起来）
 */
const ac = require("./load-assistant-client.js");

let fail = 0;
const check = (name, cond, extra = "") => {
  if (!cond) fail++;
  console.log((cond ? "PASS " : "FAIL ") + name + (extra ? "  " + extra : ""));
};

const sse = (text) => {
  const body =
    `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\n` +
    "data: [DONE]\n\n";
  return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
};

const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json" } });

(async () => {
  const originalFetch = global.fetch;
  try {
    // ---- 0) /models 报 401：提示必须指向"Key 无效"，不能甩锅给"站点不支持 /models" ----
    {
      global.fetch = async () => json({ error: { message: "无效的令牌" } }, 401);
      let err = "";
      try {
        await ac.listModels("custom", "sk-bad-key", "https://example.com/v1");
      } catch (e) {
        err = e instanceof Error ? e.message : String(e);
      }
      check("401 时提示 Key 问题", /Key 的问题|重新生成/.test(err), err.slice(0, 80));
      check("401 时不再提「不提供 /models」", !/不提供 \/models/.test(err), err.slice(0, 80));
    }
    // ---- 0b) /models 报 404：这时才该建议手填模型名 ----
    {
      global.fetch = async () => json({ error: { message: "Invalid URL" } }, 404);
      let err = "";
      try {
        await ac.listModels("custom", "sk-key", "https://example.com/v1");
      } catch (e) {
        err = e instanceof Error ? e.message : String(e);
      }
      check("404 时建议手填模型名", /手填|手动填写/.test(err), err.slice(0, 80));
    }

    // ---- 0c) /models 里图像/语音模型混进来：要过滤掉，别让用户选到必 400 的模型 ----
    {
      global.fetch = async () =>
        json({ data: [{ id: "gpt-image-2" }, { id: "deepseek-v4.1-flash" }, { id: "gpt-image-2.5" }] });
      const list = await ac.listModels("custom", "sk-key", "https://example.com/v1");
      check("过滤掉图像模型", list.length === 1 && list[0] === "deepseek-v4.1-flash", JSON.stringify(list));
    }
    check("能识别非对话模型名", ac.looksLikeNonChatModel("gpt-image-2") === true);
    check("普通聊天模型不误判", ac.looksLikeNonChatModel("deepseek-v4.1-flash") === false);

    // ---- 0d) 生图模型自动识别：用户不用手填模型名 ----
    {
      const names = ["gpt-4o", "gpt-image-2", "deepseek-v4.1-flash", "kolors", "flux-schnell", "gpt-image-2.5"];
      const imgs = ac.detectImageModels(names);
      check("自动识别生图模型", imgs.length === 4 && imgs[0] === "gpt-image-2", JSON.stringify(imgs));
      check("聊天模型不算生图模型", !imgs.includes("gpt-4o") && !imgs.includes("deepseek-v4.1-flash"));
      check("生图判断不误伤", ac.looksLikeImageModel("kimi-k3") === false);
    }
    // ---- 0e) /images/generations 回 url 时要能下载并转 base64 ----
    {
      global.fetch = async (url) => {
        if (String(url).includes("/images/generations")) {
          return json({ data: [{ url: "https://example.com/a.png" }] });
        }
        return new Response(new Uint8Array([1, 2, 3]), { status: 200 });
      };
      const img = await ac.generateImage({
        base: "https://example.com/v1", apiKey: "k",
        model: "gpt-image-2", prompt: "一只鲸鱼",
      });
      check("url 形式的生图结果原样带回，不在网页里下载", img.url === "https://example.com/a.png" && !img.base64, JSON.stringify({ url: img.url, b64: img.base64 }));
    }
    // ---- 0e2) 中转站列出来的模型可能"没开通渠道"：要自动换下一个 ----
    {
      const calls = [];
      global.fetch = async (url, init = {}) => {
        if (String(url).includes("/images/generations")) {
          const body = JSON.parse(String(init.body || "{}"));
          calls.push(body.model);
          if (body.model === "gpt-image-2.6-flare") {
            return json({ error: { code: "model_not_found", message: "No available channel for model under group default" } }, 503);
          }
          return json({ data: [{ b64_json: "AQID" }] });
        }
        return new Response(new Uint8Array([1]), { status: 200 });
      };
      const img = await ac.generateImage({
        base: "https://example.com/v1", apiKey: "k",
        model: "gpt-image-2.6-flare", fallbackModels: ["gpt-image-2.6-flare", "gpt-image-2"], prompt: "鲸鱼",
      });
      check("没开通渠道时自动换下一个模型", img.model === "gpt-image-2" && calls.length === 2, JSON.stringify({ model: img.model, calls }));
    }

    // ---- 0f) 没配生图模型时给中文提示 ----
    {
      let err = "";
      try {
        await ac.generateImage({ base: "https://example.com/v1", apiKey: "k", model: "", prompt: "x" });
      } catch (e) { err = e instanceof Error ? e.message : String(e); }
      check("无生图模型时提示中文", /生图模型/.test(err), err);
    }

    // ---- 1) tools 被拒 → 自动降级为无工具请求，并记住该端点 ----
    {
      const requests = [];
      global.fetch = async (url, init = {}) => {
        const body = init.body ? JSON.parse(String(init.body)) : null;
        requests.push({ url: String(url), body, headers: init.headers || {} });
        if (requests.length === 1) {
          return json({ error: { message: "tools are not supported by this model" } }, 400);
        }
        return sse("降级成功");
      };
      const deltas = [];
      const res = await ac.chatStream(
        "custom", "sk-test", "relay-model", [{ role: "user", content: "hi" }],
        "人设", [], "https://relay-a.example.com", (d) => deltas.push(d), true,
      );
      check("tools 400 后自动重试一次", requests.length === 2, String(requests.length));
      check("第一次请求带 tools", Array.isArray(requests[0]?.body?.tools));
      check("降级请求不再带 tools", requests[1] && !("tools" in requests[1].body));
      check("降级后正常收到正文", res.text === "降级成功" && deltas.join("") === "降级成功", res.text);

      // 同一端点 + 模型第二次调用应直接走兼容模式（只发一次、无 tools）
      const before = requests.length;
      const deltas2 = [];
      const res2 = await ac.chatStream(
        "custom", "sk-test", "relay-model", [{ role: "user", content: "again" }],
        "人设", [], "https://relay-a.example.com", (d) => deltas2.push(d), true,
      );
      check("同一端点不再重复撞 tools", requests.length === before + 1);
      check("后续请求直接无 tools", !("tools" in requests[before].body));
      check("后续请求正常返回", res2.text === "降级成功" && deltas2.join("") === "降级成功");
    }

    // ---- 2) 端点无视 stream=true，直接返回整段 JSON ----
    {
      global.fetch = async () => json({
        choices: [{ message: { content: "非流式回复" } }],
        usage: { prompt_tokens: 10, completion_tokens: 3, total_tokens: 13 },
      });
      const deltas = [];
      const res = await ac.chatStream(
        "custom", "sk-test", "json-model", [{ role: "user", content: "hi" }],
        "人设", [], "https://relay-b.example.com", (d) => deltas.push(d), false,
      );
      check("application/json 响应也能解析正文", res.text === "非流式回复", res.text);
      check("非流式响应也回调 onDelta", deltas.join("") === "非流式回复");
      check("服务端 usage 被采用", res.usage.source === "server" && res.usage.input === 10);
    }

    // ---- 3) 没填模型时自动从 /models 里挑对话模型（避开 embedding）----
    {
      const requests = [];
      global.fetch = async (url, init = {}) => {
        const method = (init.method || "GET").toUpperCase();
        requests.push({ url: String(url), method, body: init.body ? JSON.parse(String(init.body)) : null, headers: init.headers || {} });
        if (method === "GET") {
          return json({ data: [{ id: "text-embedding-3-small" }, { id: "gpt-4o-mini" }, { id: "tts-1" }] });
        }
        return sse("自动选模型成功");
      };
      const res = await ac.chatStream(
        "custom", "", "", [{ role: "user", content: "hi" }],
        "人设", [], "https://relay-c.example.com", () => {}, false,
      );
      check("空模型名会先请求 /models", requests.some((r) => r.method === "GET" && r.url.endsWith("/models")));
      const chatReq = requests.find((r) => r.method === "POST");
      check("自动选中对话模型（不是 embedding）", chatReq?.body?.model === "gpt-4o-mini", chatReq?.body?.model);
      check("空 Key 时不发空的 Bearer 头", chatReq && !chatReq.headers.Authorization);
      check("自动选模型后正常返回", res.text === "自动选模型成功");
    }

    // ---- 4) 响应里带 error 的 SSE 要抛出可读错误，而不是静默空回复 ----
    {
      global.fetch = async () => new Response(
        `data: ${JSON.stringify({ error: { message: "quota exceeded" } })}\n\n`,
        { status: 200, headers: { "content-type": "text/event-stream" } },
      );
      let err = "";
      try {
        await ac.chatStream(
          "custom", "k", "err-model", [{ role: "user", content: "hi" }],
          "人设", [], "https://relay-d.example.com", () => {}, false,
        );
      } catch (e) {
        err = e instanceof Error ? e.message : String(e);
      }
      check("SSE 内嵌 error 会抛错", err.includes("quota exceeded"), err);
    }
  } finally {
    global.fetch = originalFetch;
  }

  // ---- 5) 图片不被支持：剥掉图片再试，并把"看不到"告诉模型 ----
  {
    // 纯函数：识别哪些 400 值得去图重试
    check("★ 报错提到 image_url → 去图重试", ac.shouldRetryWithoutImages(400, '{"error":{"message":".messages[102].content[1]: Unsupported image_url format"}}'));
    check("★ 笼统的 Bad Request 也试一次", ac.shouldRetryWithoutImages(400, "Bad Request"));
    check("401/429 不重试", !ac.shouldRetryWithoutImages(401, "image_url") && !ac.shouldRetryWithoutImages(429, "image_url"));

    const bodies = [];
    global.fetch = async (_url, init) => {
      const body = JSON.parse(init.body);
      bodies.push(body);
      const hasImage = JSON.stringify(body.messages).includes("image_url");
      if (hasImage) {
        return new Response(
          JSON.stringify({ error: { message: ".messages[3].content[1]: Unsupported image_url format" } }),
          { status: 400, headers: { "content-type": "application/json" } },
        );
      }
      return new Response(
        `data: ${JSON.stringify({ choices: [{ delta: { content: "看不到图，但话我收到了" } }] })}\n\n`,
        { status: 200, headers: { "content-type": "text/event-stream" } },
      );
    };
    const res = await ac.chatStream(
      "custom", "k", "text-only-model", [{ role: "user", content: "这个截图里写了啥" }],
      "人设", [], "https://no-vision.example.com", () => {}, false,
      "", "",
      { screenImage: "data:image/png;base64,AAAA" },
    );
    check("★ 带图 400 后自动去图重试并成功", res.text.includes("看不到图"), res.text);
    check("★ 第一次请求带图、第二次不带", bodies.length === 2 && JSON.stringify(bodies[0]).includes("image_url") && !JSON.stringify(bodies[1]).includes("image_url"), `bodies=${bodies.length}`);
    check("★ 去图时明确告诉模型看不到画面", JSON.stringify(bodies[1]).includes("本轮图片未传给当前聊天模型") && JSON.stringify(bodies[1]).includes("无需让用户重复提供已知信息"), "");
  }

  // 测试的是用户选中的模型，而不是 /models 或返回 HTML 的网关。
  {
    const assert = require("node:assert/strict");
    const fetchBefore = global.fetch;
    const previousWindow = global.window;
    const base = "https://connection-test.example.com/v1";
    const reply = { choices: [{ message: { content: "OK" } }] };
    const probe = (url = base) => ac.probeChatConnection("custom", "test-key", "selected-model", url);
    const chat = () => ac.chatStream("custom", "test-key", "selected-model",
      [{ role: "user", content: "hi" }], "", [], base, () => {}, true);
    const native = [];
    let nativeReply = { status: 200, body: JSON.stringify(reply) };
    global.window = { __TAURI_INTERNALS__: { invoke: async (command, args) => {
      assert.equal(command, "http_post_json");
      assert.equal(args.url, `${base}/chat/completions`);
      native.push(JSON.parse(args.body));
      return typeof nativeReply === "function" ? nativeReply(args) : nativeReply;
    } } };
    try {
      await assert.rejects(probe("not-a-url"), /端点地址无效/);
      global.fetch = async (url, init) => {
        assert.equal(url, `${base}/chat/completions`);
        assert.equal(JSON.parse(init.body).model, "selected-model");
        return json({ error: { message: "model_not_found" } }, 404);
      };
      await assert.rejects(probe(), /HTTP 404.*model_not_found/);
      assert.equal(native.length, 0, "明确的 HTTP 错误不换通道重发");
      for (const response of [() => new Response("<html>gateway</html>"), () => new Response(""), () => json({ choices: [] })]) {
        global.fetch = async () => response();
        await assert.rejects(probe(), /未返回有效的对话回复/);
      }
      global.fetch = async () => { throw new TypeError("Failed to fetch"); };
      assert.equal((await probe()).model, "selected-model");
      assert.equal(native[0].stream, false);
      nativeReply = { status: 401, body: JSON.stringify({ error: { message: "invalid_api_key" } }) };
      await assert.rejects(probe(), /HTTP 401/);

      const wire = [];
      global.fetch = async (_url, init) => {
        const body = JSON.parse(init.body);
        wire.push(body.stream);
        if (body.stream) throw new TypeError("Failed to fetch");
        assert.equal(init.headers.Accept, "application/json");
        return json(reply);
      };
      assert.equal((await chat()).text, "OK");
      assert.deepEqual(wire, [true, true, true, false], "降级必须重建非流式请求体");
      assert.equal(native.length, 2, "网页版非流式可以工作时无需调用桌面端");

      global.fetch = async () => { throw new TypeError("Failed to fetch"); };
      nativeReply = ({ body }) => JSON.parse(body).tools
        ? { status: 400, body: JSON.stringify({ error: { message: "tools not supported" } }) }
        : { status: 200, body: JSON.stringify(reply) };
      assert.equal((await chat()).text, "OK");
      assert.ok(native[2].tools?.length);
      assert.equal(native[3].tools, undefined);
      assert.ok(native.slice(2).every(body => body.stream === false));
      check("真实对话探测、非流式请求重建及桌面端兼容降级", true);
    } finally {
      global.fetch = fetchBefore;
      if (previousWindow === undefined) delete global.window;
      else global.window = previousWindow;
    }
  }

  console.log("assistant-compat: pass=" + (fail === 0 ? "all" : "has failures") + " fail=" + fail);
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.error("assistant-compat: crashed", e);
  process.exit(1);
});
