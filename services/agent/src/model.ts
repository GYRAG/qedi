import { realModel, type CallModel } from "./agent.js";
import { geminiModel } from "./gemini.js";

/** Claude when ANTHROPIC_API_KEY is set (team standard); otherwise Gemini for local testing (DEV). */
export function pickModel(): CallModel {
  if (!process.env.ANTHROPIC_API_KEY && process.env.GEMINI_API_KEY) {
    console.warn("[model] DEV: using Gemini because ANTHROPIC_API_KEY is not set");
    return geminiModel(process.env.GEMINI_API_KEY);
  }
  return realModel();
}
