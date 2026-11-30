import { chatStream } from "./AssistantClient";
import type { AssistantProvider } from "../utils/settings";
import type { MemoryStore } from "./AssistantClient";

/**
 * 回复前先想一下（用户：「不需要秒回复，可以让模型多思考一会再回复，
 * 不然速度快了，但是回复的跟个傻子一样」）。
 *
 * 做法：先用一次便宜的非流式请求让它列要点（不显示给用户），把要点当草稿塞进上下文，
 * 再让它正式回。想不出来/超时/报错一律返回空串——绝不能因为"思考失败"就不回复。
 */
const BRIEF_PROMPT =
  "先想一下再回。用 2 条以内的短句写下：①用户这句话真正想要什么；②你打算怎么回（一句话）。只输出要点，不要写正文。";
const DEEP_PROMPT =
  "先别急着回答。用 3 条以内的短句写下：①用户这句话真正想要什么；②你最容易答错或答得敷衍的地方；③你打算从哪个角度回。只输出这三条，不要写正文。";
const DRAFT_SYSTEM = "你是一个只负责打草稿的助手：输出简短要点，不写正文、不打官腔、不客套。";

export interface ThinkNotesOptions {
  provider: AssistantProvider;
  apiKey: string;
  model: string;
  customBaseUrl: string;
  userText: string;
  deep?: boolean;
  /** 兜底超时：想太久就当没想（默认 12 秒） */
  timeoutMs?: number;
}

export async function buildThinkNotes(opts: ThinkNotesOptions): Promise<string> {
  const limit = opts.timeoutMs ?? 12000;
  try {
    const prompt = opts.deep ? DEEP_PROMPT : BRIEF_PROMPT;
    const timeout = new Promise<{ text: string }>((resolve) => {
      window.setTimeout(() => resolve({ text: "" }), limit);
    });
    const reply = await Promise.race([
      chatStream(
        opts.provider,
        opts.apiKey,
        opts.model,
        [],
        DRAFT_SYSTEM,
        [] as unknown as MemoryStore,
        opts.customBaseUrl,
        () => {},
        false,
        prompt + "\n\n用户刚说：" + opts.userText,
      ),
      timeout,
    ]);
    const draft = (reply.text || "").trim().slice(0, 400);
    if (!draft) return "";
    return (
      "\n\n【你刚才在心里想的（内部草稿，不是回复内容：不要照抄、不要提「我在思考/我列了要点」，" +
      "直接按它把话好好说出来）】\n" + draft
    );
  } catch {
    return "";
  }
}