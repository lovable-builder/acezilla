import "server-only";
import { LlmError, type LlmProvider } from "@acezilla/llm";
import { localizePrompt, type Market } from "@acezilla/models";
import { aiStudioProvider } from "./aistudio";
import { vertexProvider } from "./vertex";

/**
 * The live backend, chosen by LLM_PROVIDER: "vertex" (default) or "aistudio". Call sites only see the LlmProvider
 * interface, so switching is an environment change, not a code change.
 */
export function getLlm(market?: Market): LlmProvider {
  const base = backend();
  // Prompts are written for Poland; for another market the same prompt names that market instead.
  if (!market || market.code === "PL") return base;
  return { name: base.name, generateJson: (req) => base.generateJson({ ...req, system: localizePrompt(req.system, market), user: localizePrompt(req.user, market) }) };
}

function backend(): LlmProvider {
  const which = (process.env.LLM_PROVIDER || "vertex").toLowerCase();
  if (which === "vertex") return vertexProvider;
  if (which === "aistudio") return aiStudioProvider;
  throw new LlmError("config", `LLM_PROVIDER must be "vertex" or "aistudio", not "${which.slice(0, 20)}".`);
}
export { LlmError, type LlmErrorKind } from "@acezilla/llm";
