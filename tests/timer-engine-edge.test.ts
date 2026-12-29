/**
 * timer-engine.ts fire 边界 / cancel / cleanup / 错误处理测试
 * （2026-12-29 自 timer-restore.test.ts 按域拆出：原文件超 300 行阈值）
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTimerEngine } from "../timer-engine";

function createMockPi() {
	return {
		sendMessage: vi.fn(),
		appendEntry: vi.fn(),
	};
}

describe("createTimerEngine — fire edge / cancel / cleanup / errors", () => {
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
		const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
		pi.sendMessage.mockImplementation(() => {
			throw new Error("session replaced");
		});

		const engine = createTimerEngine(pi as any, onUpdate);
		const timer = engine.create("check", 60_000, false);

		vi.advanceTimersByTime(60_000 + 5_000);

		// 5.1.1 新语义：不崩溃，标记 error
		expect(timer.status).toBe("error");
		errSpy.mockRestore();
	});

	// --- 5.1.1 jitter：recurring fire 后重排加单向抖动 ---

	it("fire_applies_jitter_within_ratio", () => {
		const randSpy = vi.spyOn(Math, "random").mockReturnValue(0.5);
		try {
			const engine = createTimerEngine(pi as any, onUpdate);
			const timer = engine.create("jitter-check", 60_000, true);

			vi.advanceTimersByTime(60_000);

			// jitter ∈ [0, interval×JITTER_RATIO]，冻结 random=0.5 → 重排到期时间落在区间内
			const base = Date.now() + 60_000;
			expect(timer.firedCount).toBe(1);
			expect(timer.status).toBe("active");
			expect(timer.expiresAt).toBeGreaterThanOrEqual(base);
			expect(timer.expiresAt).toBeLessThanOrEqual(base + 6_000);
		} finally {
			randSpy.mockRestore();
		}
	});

	// --- D11 上限边界：24h（< 2^31-1 ms ≈ 24.8 天）正常排程 ---

	it("fire_daylong_boundary", () => {
		const engine = createTimerEngine(pi as any, onUpdate);
		const timer = engine.create("daily-report", 86_400_000, false);

		vi.advanceTimersByTime(86_400_000);

		expect(timer.firedCount).toBe(1);
		expect(timer.status).toBe("completed");
	});

	// --- 5.1.1 fire 失败：不崩溃 + error 早退语义 ---

	it("fire_failure_marks_timer_error", () => {
		pi.sendMessage.mockImplementation(() => {
			throw new Error("session replaced");
		});
		const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
		try {
			const engine = createTimerEngine(pi as any, onUpdate);
			const timer = engine.create("boom", 60_000, false);

			vi.advanceTimersByTime(60_000 + 5_000);

			expect(timer.status).toBe("error");
			expect(timer.firedCount).toBe(0); // 早退，未计次
			expect(vi.getTimerCount()).toBe(0); // error 后无二次调度
			// D8 留痕：console.error 单串携带 timer id 与错误信息
			expect(errSpy).toHaveBeenCalledTimes(1);
			const logged = errSpy.mock.calls[0][0] as string;
			expect(logged).toContain(`id=${timer.id}`);
			expect(logged).toContain("session replaced");
		} finally {
			errSpy.mockRestore();
		}
	});

	it("fire_failure_recurring_marks_error_without_reschedule", () => {
		pi.sendMessage.mockImplementation(() => {
			throw new Error("session replaced");
		});
		const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
		try {
			const engine = createTimerEngine(pi as any, onUpdate);
			const timer = engine.create("loop-boom", 60_000, true);
			const expiresBefore = timer.expiresAt;

			vi.advanceTimersByTime(60_000 + 5_000);

			// D8：recurring 失败即终局——不重排、不伪 active、expiresAt 不推进
			expect(timer.status).toBe("error");
			expect(timer.firedCount).toBe(0);
			expect(timer.expiresAt).toBe(expiresBefore);
			expect(vi.getTimerCount()).toBe(0);
		} finally {
			errSpy.mockRestore();
		}
	});

	it("fire_failure_persists_error_status", () => {
		pi.sendMessage.mockImplementation(() => {
			throw new Error("session replaced");
		});
		const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
		try {
			const engine = createTimerEngine(pi as any, onUpdate);
			engine.create("boom", 60_000, false);

			vi.advanceTimersByTime(60_000 + 5_000);

			// fire 失败后落盘 error 态：取最后一次 persist 调用
			const calls = pi.appendEntry.mock.calls;
			const last = calls[calls.length - 1];
			const data = last[1];
			expect(Array.isArray(data.timers)).toBe(true);
			expect(data.timers[0].status).toBe("error");
		} finally {
			errSpy.mockRestore();
		}
	});

	it("fire_failure_retract_on_restore", async () => {
		// engine A：制造 fire 失败，拿 error 态 persist 数据
		pi.sendMessage.mockImplementation(() => {
			throw new Error("session replaced");
		});
		const errSpyA = vi.spyOn(console, "error").mockImplementation(() => {});
		const engineA = createTimerEngine(pi as any, vi.fn());
		engineA.create("boom", 60_000, false);
		vi.advanceTimersByTime(60_000 + 5_000);
		errSpyA.mockRestore();
		pi.sendMessage.mockReset();

		const lastA =
			pi.appendEntry.mock.calls[pi.appendEntry.mock.calls.length - 1];
		const data = lastA[1];

		// engine B：独立 pi 对象（vi.clearAllMocks 不清 implementation）
		const piB = {
			sendMessage: vi.fn(async () => {}),
			appendEntry: vi.fn(),
			getSessionId: vi.fn(() => "sess-b"),
		};
		const engineB = createTimerEngine(piB as any, vi.fn());
		const live = engineB.create("live", 60_000, false);
		expect(engineB.list().length).toBe(1);

		data.timers[0].id = live.id;
		const entries = [{ type: "custom", customType: "scheduler", data }];

		engineB.restore(entries as any);

		// 5.1.1 restore 新语义：error 态按撤回处理，不入表不调度
		expect(engineB.list()).toEqual([]);
		expect(vi.getTimerCount()).toBe(0);
	});

	// --- id 碰撞重新生成（spec scheduler-timer-lifecycle「任务 id 唯一」；5.2.2 / 5.9.2）---

	it("should_regenerate_id_on_collision_without_overwriting", () => {
		// 0.5 → "i"（36 进制精确），0.25 → "9"：第二次 create 首次随机仍得 "i"（碰撞），循环再取 → "9"
		// （勿用 0.7 之类——36 进制下非有限小数，slice(2,10) 得 "p7777777"）
		const spy = vi
			.spyOn(Math, "random")
			.mockReturnValueOnce(0.5)
			.mockReturnValueOnce(0.5)
			.mockReturnValueOnce(0.25);
		const engine = createTimerEngine(pi as any, onUpdate);
		const first = engine.create("first", 60_000, false);
		expect(first.id).toBe("i");

		const second = engine.create("second", 60_000, false);
		expect(second.id).toBe("9");
		expect(engine.list().map((t) => t.id)).toEqual(["i", "9"]);

		// 既有任务保持原样且句柄完好：两者到点各触发一次
		vi.advanceTimersByTime(60_000 + 30_000);
		expect(pi.sendMessage).toHaveBeenCalledTimes(2);
		spy.mockRestore();
	});
});
