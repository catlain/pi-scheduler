/**
 * timer-tools — schedule 工具定义（create/list/cancel）
 *
 * 从 index.ts 抽出的注册单元：工具壳（desc + schema + promptSnippet + execute 分发）
 * + listTimers / cancelTimer，index.ts 负责把它注册到 ExtensionAPI。
 * create 校验链已抽到 timer-create.ts（D5 跨文件拆分），execute 按 action 分发。
 */

import type { AgentToolResult } from "@earendil-works/pi-coding-agent";
import { formatAt, formatRemaining } from "./duration";
import { createTimer } from "./timer-create";
import type { TimerEngine } from "./timer-engine";

// prompt 展示截断宽度（list 行）——与 timer-create.ts create 回显同值：
// D5 各消费文件自落，不跨文件 import、不进 duration.ts
const PROMPT_PREVIEW_LEN = 50;

/** list action：只列活跃任务 */
function listTimers(engine: TimerEngine): AgentToolResult {
	const active = engine.list().filter((t) => t.status === "active");
	if (active.length === 0) {
		return {
			content: [{ type: "text", text: "没有活跃的定时任务" }],
			details: {},
		};
	}
	const lines = active.map((t) => {
		const tag = t.recurring ? "↻" : "⏰";
		const remaining = formatRemaining(t.expiresAt - Date.now());
		return `${tag} ${t.prompt.slice(0, PROMPT_PREVIEW_LEN)} (${remaining} · 到期 ${formatAt(t.expiresAt)}) id=${t.id}`;
	});
	return {
		content: [{ type: "text", text: lines.join("\n") }],
		details: {},
	};
}

/** cancel action：按 id 取消 */
function cancelTimer(
	engine: TimerEngine,
	params: Record<string, unknown>,
): AgentToolResult {
	const id = params.id as string;
	if (!id) {
		return {
			content: [{ type: "text", text: "缺少 id 参数" }],
			details: {},
		};
	}
	const ok = engine.cancel(id);
	return {
		content: [
			{
				type: "text",
				text: ok ? `已取消任务 ${id}` : `未找到任务 ${id}`,
			},
		],
		details: {},
	};
}

// 取引擎用 getter：引擎会在 session_start 时被换成新对象。注册时若直接交出引擎对象，
// 工具会一直用重建前的旧引擎——它的定时器不归 session_shutdown 清理，会话替换后
// 带着失效句柄继续到点触发（2026-12-30 崩溃判例）。
export function createScheduleTool(getEngine: () => TimerEngine) {
	return {
		name: "schedule",
		label: "Schedule",
		description: [
			"定时任务管理：创建定时/重复消息（create）、列出任务（list）、取消任务（cancel）。用户说「提醒我」「定时」「每X分钟」「loop」时使用此工具。",
			"create 的时间参数三选一（必给其一；缺给或多给均报错，不静默选一），新挂设优先使用可读写法 interval / at：",
			"- interval_ms：正整数毫秒，既有兼容写法（如 60000 = 1 分钟），行为不变",
			"- interval：相对时长 = 正整数 + 单位 s|m|h|d（如 30s、10m、2h、1d），可配 recurring: true 重复",
			"- at：具体时刻，本机本地时间，写法 HH:MM（当天）或 YYYY-MM-DD HH:MM；仅限一次性任务，与 recurring: true 互斥；已过去的时刻报错（报错含当前本地时刻，不自动滚到次日）",
			"互斥规则：interval_ms / interval / at 只能同时给一个；at 与 recurring: true 不能同给。",
			"单次挂设上限 2^31-1 毫秒（约 24.8 天），超限报错，请拆分为多次挂设。",
			"一次性任务到点时本会话须保持打开；会话关闭期间错过不补发。",
			"高频短间隔（如 interval: 30s 且 recurring: true）会持续注入对话轮次，慎用。",
		].join("\n"),
		promptSnippet: "定时任务: 创建/列出/取消定时或重复消息",
		parameters: {
			type: "object",
			properties: {
				action: {
					type: "string",
					enum: ["create", "list", "cancel"],
					description: "操作类型",
				},
				interval_ms: {
					type: "number",
					description:
						"间隔毫秒（兼容写法；create 时与 interval/at 三选一，新挂设优先用 interval）",
				},
				interval: {
					type: "string",
					description:
						"相对时长，正整数 + 单位 s|m|h|d（如 30s、10m、2h、1d；create 时与 interval_ms/at 三选一）",
				},
				at: {
					type: "string",
					description:
						"具体时刻（本机本地时间），HH:MM 或 YYYY-MM-DD HH:MM；仅一次性任务，与 recurring: true 互斥；create 时与 interval_ms/interval 三选一",
				},
				prompt: { type: "string", description: "注入的消息（create 时必填）" },
				recurring: {
					type: "boolean",
					description: "是否重复（默认 false；与 at 互斥）",
				},
				id: { type: "string", description: "任务 ID（cancel 时必填）" },
			},
			required: ["action"],
		},
		async execute(
			_toolCallId: string,
			params: Record<string, unknown>,
		): Promise<AgentToolResult> {
			const engine = getEngine();
			const action = params.action as string;
			if (action === "create") return createTimer(engine, params);
			if (action === "list") return listTimers(engine);
			if (action === "cancel") return cancelTimer(engine, params);
			return {
				content: [{ type: "text", text: `未知 action: ${action}` }],
				details: {},
			};
		},
	};
}
