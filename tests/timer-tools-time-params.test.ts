/**
 * timer-tools.ts 时间参数校验链测试 — lifecycle 新增 7 Scenario（spec scheduler-timer-lifecycle）
 *
 * S1 缺省或多选 / S2 非法相对时长 / S3 相对时长超上限 / S4 已过去时刻 /
 * S5 at×recurring 互斥 / S6 非法时刻写法 / S7 时刻超上限。
 *
 * 直接调 createScheduleTool(() => mockEngine).execute() 走最短路径；
 * duration.ts 不 mock——解析与时刻判断正是被测面。
 * appendEntry 锚点：真引擎 create 即落持久化快照，mock 实现复刻该行为，
 * 使「拒绝路径 appendEntry 零调用」有真实含义（校验漏放走 create 即被抓）。
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { createScheduleTool } from "../timer-tools";
import type { Timer } from "../types";

const { mockEngine, appendEntry } = vi.hoisted(() => {
	const appendEntry = vi.fn();
	const engine = {
		create: vi.fn(
			(prompt: string, intervalMs: number, recurring: boolean): Timer => {
				// 复刻真引擎行为：create 即落持久化快照
				appendEntry("scheduler", { prompt, intervalMs, recurring });
				return {
					id: "t1",
					prompt,
					intervalMs,
					createdAt: Date.now(),
					expiresAt: Date.now() + intervalMs,
					recurring,
					firedCount: 0,
					status: "active",
				};
			},
		),
		cancel: vi.fn(),
		list: vi.fn((): Timer[] => []),
		restore: vi.fn(),
		cleanup: vi.fn(),
	};
	return { mockEngine: engine, appendEntry };
});

let tool: ReturnType<typeof createScheduleTool>;

beforeEach(() => {
	vi.clearAllMocks(); // 清调用记录，保留 create 实现
	tool = createScheduleTool(() => mockEngine);
});

/** execute 并取出首条文本（TextContent 窄化） */
async function exec(params: Record<string, unknown>): Promise<string> {
	const r = await tool.execute("tc1", params);
	const first = r.content[0];
	return first.type === "text" ? first.text : "";
}

/** 拒绝路径统一断言：引擎未收到挂设、无持久化快照 */
function expectNoCreateNoSnapshot() {
	expect(mockEngine.create).not.toHaveBeenCalled();
	expect(appendEntry).not.toHaveBeenCalled();
}

describe("S1 时间参数缺省或多选拒绝", () => {
	it("零参拒绝：文案含三选一要求，不静默选一", async () => {
		const r = await exec({ action: "create", prompt: "x" });
		expect(r).toContain("三选一");
		expectNoCreateNoSnapshot();
	});

	it.each([
		["interval_ms + interval", { interval_ms: 60_000, interval: "1m" }],
		["interval_ms + at", { interval_ms: 60_000, at: "12:30" }],
		["interval + at", { interval: "1m", at: "12:30" }],
		["三者齐给", { interval_ms: 60_000, interval: "1m", at: "12:30" }],
	])("多选拒绝：%s", async (_name, extra) => {
		const r = await exec({ action: "create", prompt: "x", ...extra });
		expect(r).toContain("多选");
		expect(r).toContain("三选一");
		expectNoCreateNoSnapshot();
	});
});

describe("S2 非法相对时长写法拒绝", () => {
	it.each(["30秒", "5x", "-5m", "0s"])(
		"interval = %s 拒绝且文案含合法示例",
		async (token) => {
			const r = await exec({ action: "create", interval: token, prompt: "x" });
			expect(r).toContain("写法非法");
			expect(r).toContain("30s");
			expect(r).toContain("1d");
			expectNoCreateNoSnapshot();
		},
	);
});

describe("S3 相对时长超上限拒绝", () => {
	it("30d 超上限：提示拆分为多次挂设", async () => {
		const r = await exec({ action: "create", interval: "30d", prompt: "x" });
		expect(r).toContain("超上限");
		expect(r).toContain("拆分");
		expectNoCreateNoSnapshot();
	});
});

describe("S4 已过去的时刻拒绝且不滚次日", () => {
	it("at 早于当前时刻：文案含当前本地时刻，不滚次日", async () => {
		vi.useFakeTimers();
		try {
			vi.setSystemTime(new Date(2026, 0, 15, 10, 0, 0)); // 本地 2026-01-15 10:00
			const r = await exec({ action: "create", at: "09:00", prompt: "x" });
			expect(r).toContain("已过去");
			expect(r).toContain("2026-01-15 10:00"); // 当前本地时刻
			expect(r).toContain("不自动滚到次日");
			expect(r).not.toContain("2026-01-16"); // 未解释为次日
			expectNoCreateNoSnapshot();
		} finally {
			vi.useRealTimers();
		}
	});
});

describe("S5 at 与 recurring 互斥拒绝", () => {
	it("at + recurring: true：说明具体时刻只用于一次性任务", async () => {
		const r = await exec({
			action: "create",
			at: "14:30",
			prompt: "x",
			recurring: true,
		});
		expect(r).toContain("互斥");
		expect(r).toContain("一次性");
		expectNoCreateNoSnapshot();
	});
});

describe("S6 非法时刻写法拒绝", () => {
	it.each(["14点30", "25:00", "2026-12-31"])(
		"at = %s 拒绝且文案含合法形态示例",
		async (text) => {
			const r = await exec({ action: "create", at: text, prompt: "x" });
			expect(r).toContain("写法非法");
			expect(r).toContain("HH:MM");
			expect(r).toContain("YYYY-MM-DD HH:MM");
			expectNoCreateNoSnapshot();
		},
	);
});

describe("S7 时刻距现在超上限拒绝", () => {
	it("31 天后的时刻：说明单次挂设上限并提示拆分", async () => {
		vi.useFakeTimers();
		try {
			vi.setSystemTime(new Date(2026, 0, 15, 10, 0, 0));
			// 31 天 > 2^31 - 1 ms（约 24.8 天）
			const r = await exec({
				action: "create",
				at: "2026-02-15 10:00",
				prompt: "x",
			});
			expect(r).toContain("上限");
			expect(r).toContain("拆分");
			expectNoCreateNoSnapshot();
		} finally {
			vi.useRealTimers();
		}
	});
});
