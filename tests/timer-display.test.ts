/**
 * timer-display 测试 — display 3 Requirement / 8 Scenario（spec scheduler-timer-display）
 * R1 到期时刻展示（create 回显 / list 行）；R2 时长与剩余同源（30s 不为 0m、
 * 剩余 1m30s、三消费点同形态、500ms）；R3 一次性到点提示（一次性含 / 循环不含）。
 * 消费点：工具回显、命令 notify（/loop /remind）、/tasks 面板。期望字面由
 * duration.ts 同源函数计算；面板 render 沿 tasks-panel.test.ts 递归 join mock。
 */

import type {
	ExtensionAPI,
	ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { formatAt, formatInterval, formatRemaining } from "../duration";
import { openTasksPanel } from "../tasks-panel";
import { createScheduleTool } from "../timer-tools";
import type { Timer } from "../types";

// --- 面板依赖 mock（沿 tasks-panel.test.ts：render 递归 join 产出真实文本）---
vi.mock("@earendil-works/pi-tui", () => ({
	Container: class {
		children: unknown[] = [];
		addChild(c: unknown) {
			this.children.push(c);
			return c;
		}
		render = vi.fn(() =>
			this.children
				.map((c) => (c as { render?: () => string }).render?.() ?? "")
				.join("\n"),
		);
	},
	Spacer: class {
		constructor(public h: number) {}
		render = vi.fn(() => "");
	},
	Text: class {
		constructor(
			public content: string,
			public w: number,
			public h: number,
		) {}
		render = vi.fn(() => this.content);
	},
}));

vi.mock("@earendil-works/pi-coding-agent", () => ({
	DynamicBorder: class {
		constructor(public fn: (s: string) => string) {}
		render = vi.fn(() => "");
	},
}));

// --- 引擎 mock（index.ts 的 createTimerEngine 与工具直调共用同一对象）---
const { mockEngine } = vi.hoisted(() => {
	const engine = {
		create: vi.fn(),
		cancel: vi.fn(),
		list: vi.fn(),
		restore: vi.fn(),
		cleanup: vi.fn(),
	};
	return { mockEngine: engine };
});
vi.mock("../timer-engine", () => ({
	createTimerEngine: vi.fn(() => mockEngine),
}));

import schedulerExtension from "../index";
import {
	createMockCtx as createPanelCtx,
	createMockTimer,
} from "./helpers/panel-fixture";

// 固定「现在」：本地 2026-01-15 10:00
const NOW = new Date(2026, 0, 15, 10, 0, 0).getTime();

function createMockPi() {
	const commands = new Map<string, { handler: Function }>();
	const tools = new Map<string, { execute: Function }>();
	const api = {
		registerCommand: vi.fn((name, def) => commands.set(name, def)),
		registerTool: vi.fn((def) => tools.set(def.name, def)),
		on: vi.fn(),
		sendMessage: vi.fn(),
		appendEntry: vi.fn(),
	} as unknown as ExtensionAPI;
	return { api, commands, tools };
}

function createMockCtx(): ExtensionContext {
	return {
		cwd: "/tmp/test",
		ui: { notify: vi.fn(), setStatus: vi.fn(), setWidget: vi.fn() },
		sessionManager: { getEntries: vi.fn(() => []) },
	} as unknown as ExtensionContext;
}

describe("timer display（display 8 Scenario）", () => {
	let mockPi: ReturnType<typeof createMockPi>;
	let tool: ReturnType<typeof createScheduleTool>;

	beforeEach(() => {
		vi.clearAllMocks();
		vi.useFakeTimers();
		vi.setSystemTime(NOW);
		mockEngine.create.mockImplementation(
			(prompt: string, intervalMs: number, recurring: boolean): Timer => ({
				id: "t1",
				prompt,
				intervalMs,
				createdAt: NOW,
				expiresAt: NOW + intervalMs,
				recurring,
				firedCount: 0,
				status: "active",
			}),
		);
		mockEngine.list.mockReturnValue([]);
		mockPi = createMockPi();
		schedulerExtension(mockPi.api);
		tool = createScheduleTool(() => mockEngine);
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	/** execute 并取出首条文本（TextContent 窄化） */
	async function exec(params: Record<string, unknown>): Promise<string> {
		const r = await tool.execute("tc1", params);
		const first = r.content[0];
		return first.type === "text" ? first.text : "";
	}

	// --- R1 到期时刻展示 ---

	describe("R1 create 回显含到期时刻", () => {
		it.each([
			["interval_ms 一次性", { interval_ms: 60_000 }, NOW + 60_000],
			["interval 相对时长", { interval: "30s" }, NOW + 30_000],
		])("写法 %s", async (_name, extra, expectedExpiresAt) => {
			const r = await exec({ action: "create", prompt: "x", ...extra });
			expect(r).toContain(
				`到期=${formatAt(expectedExpiresAt as number)}`,
			);
		});

		it("at 时刻挂设（一次性）", async () => {
			const r = await exec({ action: "create", at: "12:30", prompt: "x" });
			const expected = new Date(2026, 0, 15, 12, 30).getTime();
			expect(mockEngine.create).toHaveBeenCalledWith(
				"x",
				expected - NOW,
				false,
			);
			expect(r).toContain(`到期=${formatAt(expected)}`);
		});

		it("循环任务（到期指下次触发时刻）", async () => {
			const r = await exec({
				action: "create",
				interval_ms: 60_000,
				prompt: "x",
				recurring: true,
			});
			expect(r).toContain(`到期=${formatAt(NOW + 60_000)}`);
			expect(r).toContain("recurring=true");
		});
	});

	it("R1 list 各行含到期时刻", async () => {
		mockEngine.list.mockReturnValue([
			createMockTimer({ id: "t1", expiresAt: NOW + 60_000 }),
			createMockTimer({ id: "t2", expiresAt: NOW + 120_000 }),
		]);
		const r = await exec({ action: "list" });
		const lines = r.split("\n");
		expect(lines).toHaveLength(2);
		expect(lines[0]).toContain(`到期 ${formatAt(NOW + 60_000)}`);
		expect(lines[1]).toContain(`到期 ${formatAt(NOW + 120_000)}`);
	});

	// --- R2 时长与剩余时间展示同源 ---

	it("R2 秒级任务 30s 不显示 0m（回显与 list）", async () => {
		const created = await exec({
			action: "create",
			interval: "30s",
			prompt: "x",
			recurring: true,
		});
		expect(created).toContain("interval=30s");
		expect(created).not.toContain("0m");

		mockEngine.list.mockReturnValue([
			createMockTimer({ id: "t1", intervalMs: 30_000, expiresAt: NOW + 30_000 }),
		]);
		const listR = await exec({ action: "list" });
		expect(listR).toContain("(30s · 到期");
		expect(listR).not.toContain("0m");
	});

	it("R2 剩余约 90s 展示 1m30s（list 与面板）", async () => {
		mockEngine.list.mockReturnValue([
			createMockTimer({ id: "t1", intervalMs: 300_000, expiresAt: NOW + 90_000 }),
		]);
		const listR = await exec({ action: "list" });
		expect(listR).toContain("1m30s");

		const ctx = createPanelCtx() as any;
		await openTasksPanel(ctx, mockEngine);
		const rendered = ctx._getFactory()._result.render(80) as string;
		expect(rendered).toContain("1m30s后触发");
	});

	it("R2 三消费点同形态：同一 ms 三处时长字面相同", async () => {
		const ms = 90_000;
		const intervalLit = formatInterval(ms); // "90s" —— 同源期望字面
		const remainingLit = formatRemaining(ms); // "1m30s"

		// 消费点 1：工具 create 回显
		const created = await exec({
			action: "create",
			interval_ms: ms,
			prompt: "x",
			recurring: true,
		});
		expect(created).toContain(`interval=${intervalLit}`);

		// 消费点 2：命令 notify（/loop 与 /remind handler）
		const loopCtx = createMockCtx();
		await mockPi.commands.get("loop")!.handler("90s check", loopCtx);
		const loopText = vi.mocked(loopCtx.ui.notify).mock.calls[0][0] as string;
		expect(loopText).toContain(`每 ${intervalLit}`);

		const remindCtx = createMockCtx();
		await mockPi.commands.get("remind")!.handler("90s check", remindCtx);
		const remindText = vi.mocked(remindCtx.ui.notify).mock.calls[0][0] as string;
		expect(remindText).toContain(`${intervalLit}后`);

		// 消费点 3：/tasks 面板（时长列与剩余时间）
		mockEngine.list.mockReturnValue([
			createMockTimer({ id: "t1", intervalMs: ms, expiresAt: NOW + ms }),
		]);
		const panelCtx = createPanelCtx() as any;
		await openTasksPanel(panelCtx, mockEngine);
		const rendered = panelCtx._getFactory()._result.render(80) as string;
		expect(rendered).toContain(intervalLit);
		expect(rendered).toContain(`${remainingLit}后触发`);

		// 工具 list 剩余时间与面板剩余同字面
		const listR = await exec({ action: "list" });
		expect(listR).toContain(`(${remainingLit} · 到期`);
	});

	it("R2 亚秒 interval_ms 500 展示 500ms 不为 0s", async () => {
		const created = await exec({ action: "create", interval_ms: 500, prompt: "x" });
		expect(created).toContain("interval=500ms");
		expect(created).not.toContain("0s");

		mockEngine.list.mockReturnValue([
			createMockTimer({ id: "t1", intervalMs: 500, expiresAt: NOW + 500 }),
		]);
		const listR = await exec({ action: "list" });
		expect(listR).toContain("500ms");
		expect(listR).not.toContain("0s");
	});

	// --- R3 一次性任务到点限制提示 ---

	describe("R3 一次性回显含到点提示", () => {
		it.each([
			["interval_ms 写法", { interval_ms: 60_000 }],
			["interval 写法", { interval: "1m" }],
			["at 写法", { at: "12:30" }],
		])("写法 %s", async (_name, extra) => {
			const r = await exec({ action: "create", prompt: "x", ...extra });
			expect(r).toContain(
				"到点需会话保持打开，关闭期间错过不补发",
			);
		});
	});

	it("R3 循环回显不含到点提示", async () => {
		const r = await exec({
			action: "create",
			interval_ms: 60_000,
			prompt: "x",
			recurring: true,
		});
		expect(r).not.toContain("会话保持打开");
		expect(r).not.toContain("错过不补发");
	});
});
