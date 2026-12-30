/**
 * timer-tools — schedule 工具定义（create/list/cancel）
 *
 * 从 index.ts 抽出的注册单元：schema + execute 仅依赖 TimerEngine，
 * index.ts 负责把它注册到 ExtensionAPI。
 */

import type { AgentToolResult } from "@earendil-works/pi-coding-agent";
import { formatAt, formatInterval, formatRemaining, parseAt, parseDuration } from "./duration";
import type { TimerEngine } from "./timer-engine";
import type { Timer } from "./types";

// setTimeout 硬上限：2^31 - 1 ms ≈ 24.8 天（Node 超上限会同步抛 ErrCausesLoopAbort）
const MAX_TIMEOUT_MS = 2 ** 31 - 1;

// prompt 展示截断宽度（create 回显与 list 行共用）——UI 版式概念，不进 duration.ts
const PROMPT_PREVIEW_LEN = 50;

// create 缺参 / 多参的通用提示（spec S1：时间参数三选一，缺省或多选拒绝、不静默选一）
const TIME_PARAM_HINT =
	"时间参数三选一：interval_ms（正整数毫秒）/ interval（如 30s、10m、2h、1d）/ at（HH:MM 或 YYYY-MM-DD HH:MM）";

/** create 成功回显（三种时间写法共用同一形态） */
function createdReply(p: string, ms: number, timer: Timer): AgentToolResult {
	const hint = timer.recurring
		? ""
		: "\n到点需会话保持打开，关闭期间错过不补发";
	return {
		content: [
			{
				type: "text",
				text: `定时任务已创建: id=${timer.id} prompt="${p.slice(0, PROMPT_PREVIEW_LEN)}" interval=${formatInterval(ms)} 到期=${formatAt(timer.expiresAt)} recurring=${timer.recurring}${hint}`,
			},
		],
		details: {},
	};
}

/**
 * create action：时间参数三选一校验（interval_ms / interval / at）+ 引擎创建。
 * 校验与拒绝全部发生在 engine.create 之前——非法参数不入表、不产生持久化快照。
 */
function createTimer(
	engine: TimerEngine,
	params: Record<string, unknown>,
): AgentToolResult {
	const p = params.prompt as string;
	const hasMs = params.interval_ms != null;
	const hasInterval = params.interval != null;
	const hasAt = params.at != null;
	const given = [hasMs, hasInterval, hasAt].filter(Boolean).length;

	if (!p || given === 0) {
		return {
			content: [
				{ type: "text", text: `缺少 prompt 或时间参数（${TIME_PARAM_HINT}）` },
			],
			details: {},
		};
	}
	if (given > 1) {
		return {
			content: [
				{ type: "text", text: `时间参数多选，只接受一个（${TIME_PARAM_HINT}）` },
			],
			details: {},
		};
	}

	if (hasMs) {
		// 既有 interval_ms 校验链：行为与文案不变（兼容写法）
		const interval = Number(params.interval_ms);
		if (!Number.isInteger(interval) || interval <= 0) {
			return {
				content: [
					{
						type: "text",
						text: `interval_ms 非法：须为正整数毫秒，范围 > 0 且 ≤ ${MAX_TIMEOUT_MS}（约 24.8 天）——收到 ${String(params.interval_ms)}`,
					},
				],
				details: {},
			};
		}
		if (interval > MAX_TIMEOUT_MS) {
			return {
				content: [
					{
						type: "text",
						text: `interval_ms 超上限（setTimeout 上限 24.8 天）：收到 ${params.interval_ms}——请拆分为多次挂设，单次不超过 24.8 天`,
					},
				],
				details: {},
			};
		}
		const timer = engine.create(p, interval, !!params.recurring);
		return createdReply(p, interval, timer);
	}

	if (hasInterval) {
		const token = params.interval as string;
		const ms = parseDuration(token);
		if (ms == null) {
			return {
				content: [
					{
						type: "text",
						text: `interval 写法非法：须为「正整数 + 单位 s|m|h|d」，如 30s、10m、2h、1d——收到 ${token}`,
					},
				],
				details: {},
			};
		}
		// parseDuration 只产出正毫秒（> 0 由解析合同保证）；上限沿用既有校验
		if (ms > MAX_TIMEOUT_MS) {
			return {
				content: [
					{
						type: "text",
						text: `interval 超上限（setTimeout 上限 24.8 天）：收到 ${token}（${ms}ms）——请拆分为多次挂设，单次不超过 24.8 天`,
					},
				],
				details: {},
			};
		}
		const timer = engine.create(p, ms, !!params.recurring);
		return createdReply(p, ms, timer);
	}

	// hasAt：一次性时刻挂设
	if (params.recurring === true) {
		return {
			content: [
				{
					type: "text",
					text: "at 与 recurring: true 互斥：at 是一次性时刻挂设，重复任务请用 interval_ms 或 interval",
				},
			],
			details: {},
		};
	}
	const text = params.at as string;
	const parsed = parseAt(text, Date.now());
	if (!parsed.ok) {
		if (parsed.reason === "format") {
			return {
				content: [
					{
						type: "text",
						text: `at 写法非法：支持 HH:MM（当天）或 YYYY-MM-DD HH:MM（本机本地时间）——收到 ${text}`,
					},
				],
				details: {},
			};
		}
		return {
			content: [
				{
					type: "text",
					text: `at 已过去（当前本地时刻 ${formatAt(Date.now())}）——不自动滚到次日，请给出未来的时刻：${text}`,
				},
			],
			details: {},
		};
	}
	// delay ≤ 0 不可能出现（parseAt 保证 epochMs > now）；上限沿用既有校验
	const delay = parsed.epochMs - Date.now();
	if (delay > MAX_TIMEOUT_MS) {
		return {
			content: [
				{
					type: "text",
					text: `at 距现在超过单次挂设上限（24.8 天）：${text}——请拆分为多次挂设或改用 interval`,
				},
			],
			details: {},
		};
	}
	const timer = engine.create(p, delay, false);
	return createdReply(p, delay, timer);
}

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
