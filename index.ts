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
import { parseLoopArgs } from "./parser";
import { openTasksPanel } from "./tasks-panel";
import { createTimerEngine } from "./timer-engine";
import { restoreTimersFromFile } from "./timer-persist";
import { createScheduleTool } from "./timer-tools";
import { createUpdateUI, readLoopMd } from "./ui-helpers";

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
				`⏱ 循环任务已创建: "${prompt.slice(0, 50)}" 每 ${Math.round(intervalMs / 60_000)}m  id=${timer.id}`,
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
				`⏰ 提醒已创建: "${parsed.prompt.slice(0, 50)}"  ${Math.round(parsed.intervalMs / 60_000)}m 后  id=${timer.id}`,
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

			const active = engine.list().filter((t) => t.status === "active");
			if (active.length === 0) {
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

	pi.registerTool(createScheduleTool(engine));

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
			// 先从文件恢复跨会话持久化的 timer
			const sessionId = ctx.sessionManager.getSessionId();
			if (sessionId) {
				const fileTimers = restoreTimersFromFile(sessionId);
				const existingIds = new Set(engine.list().map((t) => t.id));
				for (const t of fileTimers) {
					if (!existingIds.has(t.id)) {
						engine.restore([
							{
								id: `scheduler-restore-${t.id}`,
								parentId: null,
								timestamp: new Date().toISOString(),
								type: "custom" as const,
								customType: "scheduler",
								data: { timers: [t] },
							},
						]);
					}
				}
			}
			// 再从当前会话 entries 恢复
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
					(e as { customType?: string }).customType === "scheduler",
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
