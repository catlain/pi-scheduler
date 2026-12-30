/**
 * timer-tools — schedule 工具定义（create/list/cancel）
 *
 * 从 index.ts 抽出的注册单元：schema + execute 仅依赖 TimerEngine，
 * index.ts 负责把它注册到 ExtensionAPI。
 */

import type { AgentToolResult } from "@earendil-works/pi-coding-agent";
import type { TimerEngine } from "./timer-engine";

// setTimeout 硬上限：2^31 - 1 ms ≈ 24.8 天（Node 超上限会同步抛 ErrCausesLoopAbort）
const MAX_TIMEOUT_MS = 2 ** 31 - 1;

// 取引擎用 getter：引擎会在 session_start 时被换成新对象。注册时若直接交出引擎对象，
// 工具会一直用重建前的旧引擎——它的定时器不归 session_shutdown 清理，会话替换后
// 带着失效句柄继续到点触发（2026-12-30 崩溃判例）。
export function createScheduleTool(getEngine: () => TimerEngine) {
	return {
		name: "schedule",
		label: "Schedule",
		description:
			"定时任务管理。创建定时/重复消息、列出任务、取消任务。用户说'提醒我'、'定时'、'每X分钟'、'loop'时使用此工具。",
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
					description: "间隔毫秒（create 时必填）",
				},
				prompt: { type: "string", description: "注入的消息（create 时必填）" },
				recurring: { type: "boolean", description: "是否重复（默认 false）" },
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

			if (action === "create") {
				const p = params.prompt as string;
				const ms = params.interval_ms as number;
				if (!p || ms == null) {
					return {
						content: [
							{
								type: "text",
								text: "缺少 prompt 或 interval_ms 参数（interval_ms 为正整数毫秒）",
							},
						],
						details: {},
					};
				}
				const interval = Number(ms);
				if (!Number.isInteger(interval) || interval <= 0) {
					return {
						content: [
							{
								type: "text",
								text: `interval_ms 非法：须为正整数毫秒，范围 > 0 且 ≤ ${MAX_TIMEOUT_MS}（约 24.8 天）——收到 ${String(ms)}`,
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
								text: `interval_ms 超上限（setTimeout 上限 24.8 天）：收到 ${ms}——请拆分为多次挂设，单次不超过 24.8 天`,
							},
						],
						details: {},
					};
				}
				const timer = engine.create(p, interval, !!params.recurring);
				return {
					content: [
						{
							type: "text",
							text: `定时任务已创建: id=${timer.id} prompt="${p.slice(0, 50)}" interval=${Math.round(interval / 60_000)}m recurring=${timer.recurring}`,
						},
					],
					details: {},
				};
			}

			if (action === "list") {
				const active = engine.list().filter((t) => t.status === "active");
				if (active.length === 0) {
					return {
						content: [{ type: "text", text: "没有活跃的定时任务" }],
						details: {},
					};
				}
				const lines = active.map((t) => {
					const tag = t.recurring ? "↻" : "⏰";
					const remaining = Math.max(
						0,
						Math.round((t.expiresAt - Date.now()) / 60_000),
					);
					return `${tag} ${t.prompt.slice(0, 50)} (${remaining}m) id=${t.id}`;
				});
				return {
					content: [{ type: "text", text: lines.join("\n") }],
					details: {},
				};
			}

			if (action === "cancel") {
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

			return {
				content: [{ type: "text", text: `未知 action: ${action}` }],
				details: {},
			};
		},
	};
}
