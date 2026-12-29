/**
 * timer-engine.ts 恢复与边界情况测试
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTimerEngine } from "../timer-engine";

function createMockPi() {
	return {
		sendMessage: vi.fn(),
		appendEntry: vi.fn(),
	};
}

describe("createTimerEngine — restore & edge cases", () => {
	let pi: ReturnType<typeof createMockPi>;
	let onUpdate: ReturnType<typeof vi.fn>;

	beforeEach(() => {
		vi.useFakeTimers();
		pi = createMockPi();
		onUpdate = vi.fn();
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	// --- restore ---

	it("should_restore_unexpired_timers", () => {
		const engine = createTimerEngine(pi as any, onUpdate);
		const now = Date.now();
		const entries = [
			{
				type: "custom",
				customType: "scheduler",
				data: {
					timers: [
						{
							id: "abc12345",
							prompt: "check",
							intervalMs: 300_000,
							createdAt: now - 100_000,
							expiresAt: now + 200_000, // 还没到期
							recurring: true,
							firedCount: 0,
							status: "active",
						},
					],
				},
			},
		];

		engine.restore(entries as any);

		const list = engine.list();
		expect(list).toHaveLength(1);
		expect(list[0].id).toBe("abc12345");

		// 应该在剩余时间后触发
		vi.advanceTimersByTime(200_000 + 30_000);
		expect(pi.sendMessage).toHaveBeenCalledWith(
			{
				customType: "scheduler",
				display: false,
				content: "[定时任务 abc12345] check",
			},
			{ triggerTurn: true },
		);
	});

	it("should_skip_expired_timers_on_restore", () => {
		const engine = createTimerEngine(pi as any, onUpdate);
		const now = Date.now();
		const entries = [
			{
				type: "custom",
				customType: "scheduler",
				data: {
					timers: [
						{
							id: "expired1",
							prompt: "old task",
							intervalMs: 60_000,
							createdAt: now - 120_000,
							expiresAt: now - 60_000, // 已过期
							recurring: false,
							firedCount: 0,
							status: "active",
						},
					],
				},
			},
		];

		engine.restore(entries as any);

		expect(engine.list()).toHaveLength(0);
	});

	it("should_skip_non_scheduler_entries_on_restore", () => {
		const engine = createTimerEngine(pi as any, onUpdate);
		const entries = [
			{ type: "user_message", customType: undefined, data: undefined },
			{ type: "custom", customType: "other", data: { timers: [] } },
			{ type: "custom", customType: "scheduler", data: {} }, // no timers
		];

		engine.restore(entries as any);
		expect(engine.list()).toHaveLength(0);
	});

	it("should_skip_scheduler_entry_without_timers_data", () => {
		const engine = createTimerEngine(pi as any, onUpdate);
		const entries = [
			{
				type: "custom",
				customType: "scheduler",
				data: {}, // no .timers
			},
		];

		engine.restore(entries as any);
		expect(engine.list()).toHaveLength(0);
	});

	it("should_skip_non_active_timer_on_restore", () => {
		const engine = createTimerEngine(pi as any, onUpdate);
		const now = Date.now();
		const entries = [
			{
				type: "custom",
				customType: "scheduler",
				data: {
					timers: [
						{
							id: "cancelled1",
							prompt: "cancelled task",
							intervalMs: 60_000,
							createdAt: now - 120_000,
							expiresAt: now + 60_000,
							recurring: false,
							firedCount: 0,
							status: "cancelled", // not "active"
						},
					],
				},
			},
		];

		engine.restore(entries as any);
		expect(engine.list()).toHaveLength(0);
	});

	// --- retract via snapshot sequence (spec R1) ---

	it("should_retract_timer_cancelled_in_later_snapshot_on_restore", () => {
		const engine = createTimerEngine(pi as any, onUpdate);
		const now = Date.now();
		const x = {
			id: "retract1",
			prompt: "retracted task",
			intervalMs: 60_000,
			createdAt: now - 10_000,
			expiresAt: now + 60_000, // 未过期
			recurring: false,
			firedCount: 0,
		};
		const y = {
			id: "keep1",
			prompt: "kept task",
			intervalMs: 300_000,
			createdAt: now - 10_000,
			expiresAt: now + 300_000, // 未过期
			recurring: false,
			firedCount: 0,
		};
		const entries = [
			{
				type: "custom",
				customType: "scheduler",
				data: {
					timers: [
						{ ...x, status: "active" },
						{ ...y, status: "active" },
					],
				},
			},
			{
				type: "custom",
				customType: "scheduler",
				data: {
					timers: [
						{ ...x, status: "cancelled" },
						{ ...y, status: "active" },
					],
				},
			},
		];

		engine.restore(entries as any);

		const ids = engine.list().map((t) => t.id);
		expect(ids).not.toContain("retract1"); // 不含 X
		expect(ids).toContain("keep1"); // 含 Y

		// 推进到 Y 到点（X 到点更早，若未撤回必然先行触发）
		vi.advanceTimersByTime(300_000 + 30_000);
		expect(pi.sendMessage).toHaveBeenCalledTimes(1);
		expect(pi.sendMessage).toHaveBeenCalledWith(
			{
				customType: "scheduler",
				display: false,
				content: "[定时任务 keep1] kept task",
			},
			{ triggerTurn: true },
		);
	});

	it("should_retract_preset_timer_when_restoring_cancelled_snapshot", () => {
		const engine = createTimerEngine(pi as any, onUpdate);
		// 表内预置 X（create 后不 cancel，模拟文件注入路径等价形态）
		const preset = engine.create("preset task", 60_000, false);
		const entries = [
			{
				type: "custom",
				customType: "scheduler",
				data: {
					timers: [{ ...preset, status: "cancelled" }],
				},
			},
		];

		engine.restore(entries as any);

		const ids = engine.list().map((t) => t.id);
		expect(ids).not.toContain(preset.id); // 不含 X

		// 推进越过 X 的 expiresAt
		vi.advanceTimersByTime(60_000 + 30_000);
		expect(pi.sendMessage).not.toHaveBeenCalled();
	});

	it("should_retract_cancelled_timer_even_if_expired_at_restore_time", () => {
		const engine = createTimerEngine(pi as any, onUpdate);
		const now = Date.now();
		const x = {
			id: "retract2",
			prompt: "retracted expired task",
			intervalMs: 60_000,
			createdAt: now - 10_000,
		};
		const entries = [
			{
				type: "custom",
				customType: "scheduler",
				data: {
					timers: [
						{ ...x, expiresAt: now + 60_000, recurring: false, firedCount: 0, status: "active" }, // 未过期，入表排程
					],
				},
			},
			{
				type: "custom",
				customType: "scheduler",
				data: {
					timers: [
						{ ...x, expiresAt: now - 1_000, recurring: false, firedCount: 0, status: "cancelled" }, // 第二条 expiresAt <= now
					],
				},
			},
		];

		engine.restore(entries as any);

		const ids = engine.list().map((t) => t.id);
		expect(ids).not.toContain("retract2"); // 不含 X

		// 推进越过一个完整周期
		vi.advanceTimersByTime(60_000 + 30_000);
		expect(pi.sendMessage).not.toHaveBeenCalled();
	});

	// --- fire with non-active status ---

	it("should_early_return_when_firing_non_active_timer", () => {
		const engine = createTimerEngine(pi as any, onUpdate);
		const timer = engine.create("check", 300_000, true);

		// 手动设为非活跃（模拟取消但未清 timeout）
		timer.status = "cancelled";

		vi.advanceTimersByTime(300_000 + 30_000);

		expect(pi.sendMessage).not.toHaveBeenCalled();
		expect(timer.firedCount).toBe(0);
	});

	// --- cancel without handle ---

	it("should_cancel_completed_timer_without_handle", () => {
		const engine = createTimerEngine(pi as any, onUpdate);
		const timer = engine.create("one-shot", 60_000, false);

		vi.advanceTimersByTime(60_000 + 5_000);
		expect(timer.status).toBe("completed");
		expect(pi.sendMessage).toHaveBeenCalledOnce();

		const result = engine.cancel(timer.id);
		expect(result).toBe(true);
		expect(timer.status).toBe("cancelled");
	});

	// --- cleanup ---

	it("should_cleanup_all_timers", () => {
		const engine = createTimerEngine(pi as any, onUpdate);
		engine.create("a", 300_000, true);
		engine.create("b", 600_000, false);

		engine.cleanup();

		vi.advanceTimersByTime(3_600_000);
		expect(pi.sendMessage).not.toHaveBeenCalled();
	});

	// --- error handling ---

	it("should_not_crash_when_sendMessage_throws", () => {
		pi.sendMessage.mockImplementation(() => {
			throw new Error("session replaced");
		});

		const engine = createTimerEngine(pi as any, onUpdate);
		const timer = engine.create("check", 60_000, false);

		vi.advanceTimersByTime(60_000 + 5_000);

		expect(timer.status).toBe("completed"); // 仍然标记完成
	});
});
