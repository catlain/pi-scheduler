/**
 * tasks-panel.ts 测试
 *
 * 测试面板的交互逻辑：渲染、键盘输入、取消确认流程
 */

import { describe, expect, it, vi } from "vitest";

// Mock pi-tui 组件
vi.mock("@earendil-works/pi-tui", () => ({
	Container: class {
		children: unknown[] = [];
		addChild(c: unknown) {
			this.children.push(c);
			return c;
		}
		// 递归 join 子节点输出——让 render(w) 产出真实面板文本，供活性用例断言内容
		render = vi.fn(() =>
			this.children
				.map((c) => (c as { render?: () => string }).render?.() ?? "")
				.join("\n"),
		);
		invalidate = vi.fn();
	},
	Spacer: class {
		constructor(public h: number) {}
		render = vi.fn(() => "");
		invalidate = vi.fn();
	},
	Text: class {
		constructor(
			public content: string,
			public w: number,
			public h: number,
		) {}
		render = vi.fn(() => this.content);
		invalidate = vi.fn();
	},
}));

vi.mock("@earendil-works/pi-coding-agent", () => ({
	DynamicBorder: class {
		constructor(public fn: (s: string) => string) {}
		render = vi.fn(() => "");
		invalidate = vi.fn();
	},
}));

import { openTasksPanel } from "../tasks-panel";
import {
	createMockCtx,
	createMockEngine,
	createMockTimer,
} from "./helpers/panel-fixture";

describe("tasks-panel", () => {
	it("should render empty list", async () => {
		const ctx = createMockCtx() as any;
		const engine = createMockEngine();
		engine.list.mockReturnValue([]);
		await openTasksPanel(ctx, engine);
		expect(ctx.ui.custom).toHaveBeenCalledWith(
			expect.any(Function),
			expect.objectContaining({ overlay: true }),
		);
	});

	it("should render with active timers", async () => {
		const ctx = createMockCtx() as any;
		const engine = createMockEngine();
		const timers = [
			createMockTimer({ id: "t1", prompt: "task one" }),
			createMockTimer({ id: "t2", prompt: "task two", recurring: false }),
		];
		engine.list.mockReturnValue(timers);
		await openTasksPanel(ctx, engine);

		const factory = ctx._getFactory();
		// 调用 render 验证不崩溃
		const rendered = factory._result.render(80);
		expect(typeof rendered).toBe("string");
	});

	it("should handle keyboard navigation", async () => {
		const ctx = createMockCtx() as any;
		const engine = createMockEngine();
		const timers = [
			createMockTimer({ id: "t1" }),
			createMockTimer({ id: "t2" }),
		];
		engine.list.mockReturnValue(timers);
		await openTasksPanel(ctx, engine);

		const { _result, _kb, _tui } = ctx._getFactory();

		// 模拟按 ↓
		_kb.matches.mockImplementation(
			(_kd: unknown, binding: string) => binding === "tui.select.down",
		);
		_result.handleInput("down");
		expect(_tui.requestRender).toHaveBeenCalled();

		// 模拟按 ↑
		_kb.matches.mockImplementation(
			(_kd: unknown, binding: string) => binding === "tui.select.up",
		);
		_result.handleInput("up");
		expect(_tui.requestRender.mock.calls.length).toBeGreaterThanOrEqual(2);
	});

	it("should handle cancel confirmation flow", async () => {
		const ctx = createMockCtx() as any;
		const engine = createMockEngine();
		const timers = [createMockTimer({ id: "t1" })];
		engine.list.mockReturnValue(timers);
		await openTasksPanel(ctx, engine);

		const { _result, _kb, _tui } = ctx._getFactory();

		// 按 d 进入确认模式
		_kb.matches.mockReturnValue(false);
		_result.handleInput("d");
		expect(_tui.requestRender).toHaveBeenCalled();

		// 按 y 确认取消
		_result.handleInput("y");
		expect(engine.cancel).toHaveBeenCalledWith("t1");
	});

	it("should handle cancel confirmation abort", async () => {
		const ctx = createMockCtx() as any;
		const engine = createMockEngine();
		const timers = [createMockTimer({ id: "t1" })];
		engine.list.mockReturnValue(timers);
		await openTasksPanel(ctx, engine);

		const { _result, _kb, _tui } = ctx._getFactory();

		// 按 d 进入确认模式
		_kb.matches.mockReturnValue(false);
		_result.handleInput("d");

		// 按 n 取消确认
		_result.handleInput("n");
		expect(engine.cancel).not.toHaveBeenCalled();
	});

	it("should handle Escape to close panel", async () => {
		const ctx = createMockCtx() as any;
		const engine = createMockEngine();
		const timers = [createMockTimer({ id: "t1" })];
		engine.list.mockReturnValue(timers);
		await openTasksPanel(ctx, engine);

		const { _result, _kb, _done } = ctx._getFactory();

		// 模拟按 Esc
		_kb.matches.mockImplementation(
			(_kd: unknown, binding: string) => binding === "tui.select.cancel",
		);
		_result.handleInput("escape");
		expect(_done).toHaveBeenCalledWith(undefined);
	});

	// --- 面板数据活性（D12；spec scheduler-tasks-panel）---

	it("should re-fetch timers from engine on each render", async () => {
		const ctx = createMockCtx() as any;
		const engine = createMockEngine();
		engine.list.mockReturnValue([
			createMockTimer({ id: "t1", prompt: "task one" }),
		]);
		await openTasksPanel(ctx, engine);

		const { _result } = ctx._getFactory();
		expect(_result.render(80)).toContain("task one");

		// 引擎侧变化（fire / cancel / create）——面板不重开，下一次 render 现取即反映
		engine.list.mockReturnValue([
			createMockTimer({ id: "t2", prompt: "task two" }),
		]);
		const rendered = _result.render(80);
		expect(rendered).toContain("task two");
		expect(rendered).not.toContain("task one");
		// 打开时 1 次 + 每次 render 各 1 次：不缓存
		expect(engine.list).toHaveBeenCalledTimes(3);
	});

	it("should refresh periodically while open", async () => {
		vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
		try {
			const ctx = createMockCtx() as any;
			const engine = createMockEngine();
			engine.list.mockReturnValue([createMockTimer({ id: "t1" })]);
			await openTasksPanel(ctx, engine);

			const { _tui } = ctx._getFactory();
			const before = _tui.requestRender.mock.calls.length;
			vi.advanceTimersByTime(10_000);
			expect(_tui.requestRender.mock.calls.length).toBe(before + 1);
			vi.advanceTimersByTime(10_000);
			expect(_tui.requestRender.mock.calls.length).toBe(before + 2);
		} finally {
			vi.useRealTimers();
		}
	});

	it("should stop refreshing after Escape closes the panel", async () => {
		vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
		try {
			const ctx = createMockCtx() as any;
			const engine = createMockEngine();
			engine.list.mockReturnValue([createMockTimer({ id: "t1" })]);
			await openTasksPanel(ctx, engine);

			const { _result, _kb, _tui, _done } = ctx._getFactory();
			_kb.matches.mockImplementation(
				(_kd: unknown, binding: string) => binding === "tui.select.cancel",
			);
			_result.handleInput("escape");
			expect(_done).toHaveBeenCalledWith(undefined);

			// 关闭后 interval 已清：推进 30s 不再触发重渲染
			const atClose = _tui.requestRender.mock.calls.length;
			vi.advanceTimersByTime(30_000);
			expect(_tui.requestRender.mock.calls.length).toBe(atClose);
		} finally {
			vi.useRealTimers();
		}
	});

	it("should truncate long prompts", async () => {
		const ctx = createMockCtx() as any;
		const engine = createMockEngine();
		const timers = [
			createMockTimer({
				id: "t1",
				prompt:
					"this is a very long prompt that exceeds thirty five characters easily",
			}),
		];
		engine.list.mockReturnValue(timers);
		await openTasksPanel(ctx, engine);

		const factory = ctx._getFactory();
		// render 不崩溃即可
		expect(() => factory._result.render(80)).not.toThrow();
	});

	it("should use bottom overlay position", async () => {
		const ctx = createMockCtx() as any;
		const engine = createMockEngine();
		engine.list.mockReturnValue([]);
		await openTasksPanel(ctx, engine);

		const call = ctx.ui.custom.mock.calls[0];
		expect(call[1]).toEqual(
			expect.objectContaining({
				overlay: true,
				overlayOptions: expect.objectContaining({
					anchor: "bottom-center",
					maxHeight: 20,
				}),
			}),
		);
	});
});
