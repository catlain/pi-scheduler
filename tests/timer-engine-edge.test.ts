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

	// --- jitter：recurring fire 后重排加单向抖动 ---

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

	// --- 到点回调：进程级边界（2026-12-30 崩溃判例：会话替换 / reload 后句柄失效）---

	it("fire_on_dead_ctx_drops_timer_and_stops_engine", () => {
		// 模拟宿主在会话替换 / reload 后的失效句柄：sendMessage 同步抛错
		pi.sendMessage.mockImplementation(() => {
			throw new Error(
				"This extension ctx is stale after session replacement or reload.",
			);
		});
		const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
		try {
			const engine = createTimerEngine(pi as any, onUpdate);
			const first = engine.create("boom", 60_000, false);
			engine.create("also-boom", 120_000, false);
			const persistCallsAfterCreate = pi.appendEntry.mock.calls.length;

			// 不外抛——外抛即 pi 进程退出
			expect(() => vi.advanceTimersByTime(60_000 + 5_000)).not.toThrow();

			// 留痕一行，带任务 id 与错误信息
			expect(errSpy).toHaveBeenCalledTimes(1);
			const logged = errSpy.mock.calls[0][0] as string;
			expect(logged).toContain(first.id);
			expect(logged).toContain("stale");

			// 失效句柄上不再做任何写日志尝试；同引擎其余任务一并停止
			expect(pi.appendEntry.mock.calls.length).toBe(persistCallsAfterCreate);
			expect(vi.getTimerCount()).toBe(0);
			expect(() => vi.advanceTimersByTime(120_000)).not.toThrow();
			expect(errSpy).toHaveBeenCalledTimes(1);
		} finally {
			errSpy.mockRestore();
		}
	});

	it("timer_callback_boundary_logs_instead_of_throwing", () => {
		// 边界对任何异常生效：模拟发送成功后刷新状态栏抛错（UI 句柄失效）
		let uiDead = false;
		const failingUpdate = vi.fn(() => {
			if (uiDead) throw new Error("ui ctx is stale");
		});
		const engine = createTimerEngine(pi as any, failingUpdate);
		const timer = engine.create("ui-boom", 60_000, true);
		uiDead = true;
		const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});

		expect(() => vi.advanceTimersByTime(60_000 + 5_000)).not.toThrow();
		expect(errSpy).toHaveBeenCalledTimes(1);
		expect(String(errSpy.mock.calls[0][0])).toContain(timer.id);
		// recurring 已重排的句柄也一并停掉
		expect(vi.getTimerCount()).toBe(0);

		errSpy.mockRestore();
	});

	it("restore_retracts_legacy_non_active_entries", () => {
		// 历史会话日志里可能留有旧版写入的非 active 终态（如 error）：按撤回处理，不入表不调度
		const piB = {
			sendMessage: vi.fn(async () => {}),
			appendEntry: vi.fn(),
		};
		const engineB = createTimerEngine(piB as any, vi.fn());
		const live = engineB.create("live", 60_000, false);
		expect(engineB.list().length).toBe(1);

		const legacy = { ...live, status: "error" };
		const entries = [
			{ type: "custom", customType: "scheduler", data: { timers: [legacy] } },
		];

		engineB.restore(entries as any);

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
