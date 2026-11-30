import type { Settings } from "../utils/settings";
import { sanitizeOutputLanguage } from "../utils/outputLanguage";

export const DEFAULT_ALIYUN_VOICE_MODEL = "cosyvoice-v3.5-flash";
export const ALIYUN_VOICE_MODELS = [
  [DEFAULT_ALIYUN_VOICE_MODEL, "cosyvoice-v3.5-flash（推荐）"],
  ["cosyvoice-v3.5-plus", "cosyvoice-v3.5-plus"],
  ["cosyvoice-v3-flash", "cosyvoice-v3-flash（有系统音色）"],
  ["cosyvoice-v3-plus", "cosyvoice-v3-plus"],
  ["cosyvoice-v2", "cosyvoice-v2"],
] as const;

export type VoiceProvider = "volc" | "aliyun";
type Tts = Settings["tts"];
type VoiceSettings = Pick<Settings, "tts" | "assistant">;
export type VoiceProfile = { speakerId: string; language: string };

export function ttsProvider(value: unknown): VoiceProvider {
  return value === "aliyun" ? "aliyun" : "volc";
}

export function ttsVoiceSlot(provider: unknown, model?: string): string {
  return ttsProvider(provider) === "aliyun" ? `aliyun:${model?.trim() || DEFAULT_ALIYUN_VOICE_MODEL}` : "volc";
}

function validSlot(slot: string): boolean {
  return slot === "volc" || /^aliyun:cosyvoice-[a-z0-9.-]+$/i.test(slot);
}

function knownVoiceSlot(id: string): string | undefined {
  const model = ALIYUN_VOICE_MODELS.find(([name]) => id.toLowerCase().startsWith(`${name}-`))?.[0];
  return model ? ttsVoiceSlot("aliyun", model) : /^s_/i.test(id) ? "volc" : undefined;
}

/** 校验能辨认的跨模型/厂商 ID；不像固定前缀的音色仍可由用户显式配置。 */
export function voiceIdMatchesSlot(slot: string, id: string): boolean {
  const known = knownVoiceSlot(id);
  if (known) return known === slot;
  return slot !== "volc" || !/^cosyvoice[-_]/i.test(id);
}

export function readTtsVoiceProfile(tts: Tts, provider = ttsProvider(tts.provider), model = tts.aliyunModel): VoiceProfile {
  const slot = ttsVoiceSlot(provider, model);
  const raw = tts.speakerIds?.[slot];
  const id = typeof raw === "string" ? raw.trim() : "";
  return {
    speakerId: voiceIdMatchesSlot(slot, id) ? id : "",
    language: sanitizeOutputLanguage(tts.languages?.[slot] ?? "", provider, model || DEFAULT_ALIYUN_VOICE_MODEL),
  };
}

/** speakerId / outputLanguage 只是当前槽的投影：先投影，再落盘、驱动播放器。 */
export function projectActiveTtsVoice(settings: VoiceSettings): void {
  const profile = readTtsVoiceProfile(settings.tts);
  settings.tts.speakerId = profile.speakerId;
  settings.assistant.outputLanguage = profile.language;
}

/** 迁移前几版的单字段/厂商槽。可辨认归属的旧 ID 只补到那一个槽，绝不当通用兜底。 */
export function hydrateTtsVoiceProfiles(settings: VoiceSettings): void {
  const tts = settings.tts;
  const activeSlot = ttsVoiceSlot(tts.provider, tts.aliyunModel);
  const previousIds = tts.speakerIds ?? {};
  const saved: Record<string, string> = {};
  const recovery: [string, string][] = [];
  for (const [slot, raw] of Object.entries(previousIds)) {
    if (typeof raw !== "string") continue;
    const id = raw.trim();
    if (validSlot(slot) && voiceIdMatchesSlot(slot, id)) saved[slot] = id;
    else if (id) {
      const owner = knownVoiceSlot(id);
      if (owner) recovery.push([owner, id]);
    }
  }
  const existing = typeof tts.speakerId === "string" ? tts.speakerId.trim() : "";
  if (existing) {
    const owner = knownVoiceSlot(existing);
    // 老面板同槽编辑曾只保存顶层 ID；归属明确且正是当前槽时优先保留最新输入。
    if (owner === activeSlot) saved[owner] = existing;
    else if (owner) saved[owner] ??= existing;
    else if (activeSlot === "volc" && voiceIdMatchesSlot(activeSlot, existing)) saved.volc ??= existing;
  }
  for (const [slot, id] of recovery) saved[slot] ??= id;
  tts.speakerIds = saved;
  tts.languages = Object.fromEntries(Object.entries(tts.languages ?? {}).filter(([slot, code]) => validSlot(slot) && typeof code === "string"));
  tts.languages[activeSlot] ??= settings.assistant.outputLanguage ?? "";
  projectActiveTtsVoice(settings);
}
