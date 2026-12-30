/**
 * timer-create — schedule 工具 create action：时间参数三选一校验 + 引擎创建
 *
 * 自 timer-tools.ts 抽出（tasks 3.8 跨文件拆分）：create 校验链全在 engine.create
 * 之前——非法参数不入表、不产生持久化快照；timer-tools.ts 负责工具壳与 execute 分发。
 */

import type { AgentToolResult } from "@earendil-works/pi-coding-agent";
import { formatAt, formatInterval, parseAt, parseDuration } from "./duration";
import type { TimerEngine } from "./timer-engine";
import type { Timer } from "./types";

// setTimeout 硬上限：2^31 - 1 ms ≈ 24.8 天（Node 超上限会同步抛 ErrCausesLoopAbort）
const MAX_TIMEOUT_MS = 2 ** 31 - 1;

// prompt 展示截断宽度（create 回显）——与 timer-tools.ts list 行同值：
// D5 各消费文件自落，不跨文件 import、不进 duration.ts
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
export function createTimer(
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
