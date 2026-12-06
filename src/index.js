/** Cordis 入口：只注册工具，不碰系统提示词。
 *
 * 装了这个插件，她不会跑进别的会话说话——想让她只出现在某些会话里，用 Agent 预设。
 *
 * 模型精判默认关闭。配置里写 judge.enabled 才接线；不写就永远是零 token 的规则模式。
 */

import { createPatrolTools } from "./tool.js";
import { createLlmJudge } from "./judge.js";
import { defineToolAdapter } from "./adapt.js";

export const name = "register-patrol";
export const inject = ["tools"];

export async function apply(ctx, config = {}) {
  const { defineTool } = await import("@deepseek-ai/dsh-tools");

  let judge = null;
  const cfg = config.judge || {};
  if (cfg.enabled) {
    try {
      if (!ctx.llm?.stream) throw new Error("宿主没有 llm 服务");
      judge = createLlmJudge({
        stream: (options) => ctx.llm.stream(options),
        provider: cfg.provider,
        model: cfg.model,
        maxCandidates: cfg.maxCandidates,
        timeoutMs: cfg.timeoutMs,
      });
    } catch (error) {
      ctx.logger?.warn?.(`[register-patrol] 模型精判没接上：${error.message}；继续用规则模式。`);
      judge = null;
    }
  }

  const { tools } = createPatrolTools(defineToolAdapter(defineTool), {
    rulesPath: config.rulesPath,
    workspace: config.workspace,
    judge,
  });
  const disposers = tools.map((tool) => ctx.tools.register(tool));
  return () => {
    for (const dispose of disposers) {
      try {
        dispose?.();
      } catch {
        /* 卸载失败不该连累别的插件 */
      }
    }
  };
}
