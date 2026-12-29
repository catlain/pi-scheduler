import { vi } from "vitest";
import type { Timer } from "../../types";

function createMockTimer(overrides?: Partial<Timer>): Timer {
	return {
		id: "test-id-1",
		prompt: "test task",
		intervalMs: 60_000,
		recurring: true,
		status: "active",
		expiresAt: Date.now() + 60_000,
		createdAt: Date.now(),
		firedCount: 0,
		...overrides,
	};
}

function createMockCtx() {
	let capturedFactory: any;
	return {
		ui: {
			custom: vi.fn(async (factory: any) => {
				capturedFactory = factory;
				const mockTui = { requestRender: vi.fn() };
				const mockTheme = {
					fg: vi.fn((_color: string, s: string) => s),
					bold: vi.fn((s: string) => s),
				};
				const mockKb = {
					matches: vi.fn((_kd: unknown, _binding: string) => false),
				};
				const mockDone = vi.fn();
				const result = factory(mockTui, mockTheme, mockKb, mockDone);
				// 保存交互接口供测试调用
				(capturedFactory as any)._result = result;
				(capturedFactory as any)._tui = mockTui;
				(capturedFactory as any)._theme = mockTheme;
				(capturedFactory as any)._kb = mockKb;
				(capturedFactory as any)._done = mockDone;
			}),
		},
		_getFactory: () => capturedFactory,
	};
}

function createMockEngine() {
	return {
		create: vi.fn(),
		cancel: vi.fn(() => true),
		list: vi.fn<() => Timer[]>(),
		restore: vi.fn(),
		cleanup: vi.fn(),
	};
}

export { createMockCtx, createMockEngine, createMockTimer };
