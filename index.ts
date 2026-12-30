/**
 * scheduler — 会话内定时任务扩展
 *
 * 命令：/loop、/remind、/tasks
 * 工具：schedule（create/list/cancel）
 */

import type {
	BeforeAgentStartEvent,
	ExtensionAPI,
	ExtensionContext,
	SessionEntry,
	SessionStartEvent,
} from "@earendil-works/pi-coding-agent";
import { formatAt, formatInterval } from "./duration";
import { parseLoopArgs } from "./parser";
import { openTasksPanel } from "./tasks-panel";
import { createTimerEngine } from "./timer-engine";
import { createScheduleTool } from "./timer-tools";
import { SCHEDULER_CUSTOM_TYPE } from "./types";
import { createUpdateUI, readLoopMd } from "./ui-helpers";

// 命令 notify 的 prompt 截断宽度——UI 版式概念，本文件自持（不跨文件 import）
const PROMPT_PREVIEW_LEN = 50;

export default function schedulerExtension(pi: ExtensionAPI): void {
	let cachedUi: ExtensionContext["ui"] | null = null;

	let engine = createTimerEngine(
		{
			sendMessage: (msg, opts) => pi.sendMessage(msg, opts),
			appendEntry: (type, data) => pi.appendEntry(type, data),
		},
		() => {},
	);

	// --- 命令 ---

	pi.registerCommand("loop", {
		description:
			"创建重复定时任务。用法: /loop [interval] <prompt>，如 /loop 5m check deploy",
		handler: async (args: string, ctx: ExtensionContext) => {
			const parsed = parseLoopArgs(args);
			let prompt = parsed.prompt;
			const intervalMs = parsed.intervalMs;

			if (!prompt) {
				const content = readLoopMd(ctx.cwd);
				if (!content) {
					ctx.ui.notify(
						"未找到 loop.md（.pi/loop.md 或 ~/.pi/agent/loop.md）。请输入 prompt 或创建 loop.md。",
						"warning",
					);
					return;
				}
				prompt = content;
			}

			const timer = engine.create(prompt, intervalMs, true);
			ctx.ui.notify(
				`⏱ 循环任务已创建: "${prompt.slice(0, PROMPT_PREVIEW_LEN)}" 每 ${formatInterval(intervalMs)} 到期=${formatAt(timer.expiresAt)}  id=${timer.id}`,
				"info",
			);
		},
	});

	pi.registerCommand("remind", {
		description:
			"创建一次性提醒。用法: /remind <interval> <message>，如 /remind 45m check tests",
		handler: async (args: string, ctx: ExtensionContext) => {
			const parsed = parseLoopArgs(args);
			if (!parsed.prompt) {
				ctx.ui.notify(
					"用法: /remind <interval> <message>，如 /remind 45m check tests",
					"warning",
				);
				return;
			}

			const timer = engine.create(parsed.prompt, parsed.intervalMs, false);
			ctx.ui.notify(
				`⏰ 提醒已创建: "${parsed.prompt.slice(0, PROMPT_PREVIEW_LEN)}"  ${formatInterval(parsed.intervalMs)}后 到期=${formatAt(timer.expiresAt)}  id=${timer.id}`,
				"info",
			);
		},
	});

	pi.registerCommand("tasks", {
		description:
			"管理定时任务。/tasks 打开交互面板，/tasks cancel <id> 直接取消",
		handler: async (args: string, ctx: ExtensionContext) => {
			const parts = args.trim().split(/\s+/);
			if (parts[0] === "cancel" && parts[1]) {
				const ok = engine.cancel(parts[1]);
				ctx.ui.notify(
					ok ? `已取消任务 ${parts[1]}` : `未找到任务 ${parts[1]}`,
					ok ? "info" : "warning",
				);
				return;
			}

			const visible = engine.list().filter((t) => t.status === "active");
			if (visible.length === 0) {
				ctx.ui.notify(
					"没有活跃的定时任务\n\n用法:\n  /tasks              # 打开任务面板\n  /tasks cancel <id>  # 直接取消",
					"info",
				);
				return;
			}

			await openTasksPanel(ctx, engine);
		},
	});

	// --- 工具 ---

	pi.registerTool(createScheduleTool(() => engine));

	// --- 事件 ---

	pi.on(
		"session_start",
		async (_event: SessionStartEvent, ctx: ExtensionContext) => {
			cachedUi = ctx.ui;
			// 清理旧 engine 的所有 setTimeout，防止泄漏
			engine.cleanup();
			const newUpdateUI = createUpdateUI(
				() => cachedUi,
				() => engine,
			);
			engine = createTimerEngine(
				{
					sendMessage: (msg, opts) => pi.sendMessage(msg, opts),
					appendEntry: (type, data) => pi.appendEntry(type, data),
				},
				newUpdateUI,
			);
			// 从会话日志快照恢复（唯一通道）
			const entries = ctx.sessionManager.getEntries();
			engine.restore(entries);
		},
	);

	pi.on("session_shutdown", async () => {
		engine.cleanup();
	});

	// /reload 防御：如果 session_start 未触发，通过 before_agent_start 懒恢复
	let restored = false;
	pi.on(
		"before_agent_start",
		async (_event: BeforeAgentStartEvent, ctx: ExtensionContext) => {
			cachedUi = ctx.ui;
			if (restored) return;
			restored = true;
			const entries = ctx.sessionManager.getEntries();
			const hasTimers = entries.some(
				(e: SessionEntry) =>
					e.type === "custom" &&
					(e as { customType?: string }).customType === SCHEDULER_CUSTOM_TYPE,
			);
			if (hasTimers) {
				engine.restore(entries);
				ctx.ui.notify(
					`⏱ 已恢复 ${engine.list().filter((t) => t.status === "active").length} 个定时任务`,
					"info",
				);
			}
		},
	);
}
