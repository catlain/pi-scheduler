/**
 * 定时器引擎 — 创建/取消/触发/恢复定时器
 */

import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import { persistTimersToFile } from "./timer-persist";
import type { Timer } from "./types";

const JITTER_RATIO = 0.1;
const JITTER_MAX_MS = 30_000;

function newTimerId(): string {
	return Math.random().toString(36).slice(2, 10);
}

export interface TimerEngine {
	create(prompt: string, intervalMs: number, recurring: boolean): Timer;
	cancel(id: string): boolean;
	list(): Timer[];
	restore(entries: SessionEntry[]): void;
	cleanup(): void;
}

export function createTimerEngine(
	_pi: {
		sendMessage: (
			msg: { customType: string; display: boolean; content: string },
			opts?: { triggerTurn?: boolean },
		) => void;
		appendEntry: (type: string, data: unknown) => void;
	},
	onUpdate: () => void,
	sessionId?: string,
): TimerEngine {
	const timers = new Map<string, Timer>();
	const handles = new Map<string, ReturnType<typeof setTimeout>>();

	function persist(): void {
		_pi.appendEntry("scheduler", { timers: Array.from(timers.values()) });
		if (sessionId) {
			persistTimersToFile(Array.from(timers.values()), sessionId);
		}
	}

	function schedule(timer: Timer): void {
		const delay = Math.max(0, timer.expiresAt - Date.now());
		const handle = setTimeout(() => fire(timer.id), delay);
		handles.set(timer.id, handle);
	}

	function fire(id: string): void {
		const timer = timers.get(id);
		if (timer?.status !== "active") return;

		try {
			_pi.sendMessage(
				{
					customType: "scheduler",
					display: false,
					content: `[定时任务 ${id}] ${timer.prompt}`,
				},
				{ triggerTurn: true },
			);
		} catch (err) {
			console.error(`[scheduler] fire failed id=${id}: ${err}`);
			timer.status = "error";
			persist();
			onUpdate();
			return;
		}

		timer.firedCount++;

		if (timer.recurring) {
			// 仅在 fire 成功后重算下次到期 + jitter（error 早退上方 return）
			const jitter =
				Math.random() *
				Math.min(timer.intervalMs * JITTER_RATIO, JITTER_MAX_MS);
			timer.expiresAt = Date.now() + timer.intervalMs + Math.round(jitter);
			timer.status = "active";
			schedule(timer);
		} else {
			timer.status = "completed";
			handles.delete(id);
		}

		persist();
		onUpdate();
	}

	return {
		create(prompt, intervalMs, recurring): Timer {
			// 入参校验在工具层（timer-tools.ts，D11）——spec 要求拒绝发生在引擎 create 之前；
			// 命令路径由 parser 钳制，两入口不对称是有意的
			let id = newTimerId();
			while (timers.has(id)) id = newTimerId();
			const now = Date.now();
			const timer: Timer = {
				id,
				prompt,
				intervalMs,
				createdAt: now,
				expiresAt: now + intervalMs,
				recurring,
				firedCount: 0,
				status: "active",
			};
			timers.set(id, timer);
			schedule(timer);
			persist();
			onUpdate();
			return timer;
		},

		cancel(id): boolean {
			const timer = timers.get(id);
			if (!timer) return false;
			timer.status = "cancelled";
			const handle = handles.get(id);
			if (handle !== undefined) {
				clearTimeout(handle);
				handles.delete(id);
			}
			persist();
			onUpdate();
			return true;
		},

		list(): Timer[] {
			return Array.from(timers.values());
		},

		restore(entries): void {
			for (const entry of entries) {
				const data =
					entry.type === "custom"
						? (entry.data as { timers?: Timer[] } | undefined)
						: undefined;
				if (
					entry.type === "custom" &&
					entry.customType === "scheduler" &&
					data?.timers
				) {
					const now = Date.now();
					for (const t of data.timers) {
						if (t.status !== "active") {
							// 撤回：清句柄并出表，让最后快照的终态生效；表内无同 id 项则退化为 no-op
							const staleHandle = handles.get(t.id);
							if (staleHandle !== undefined) {
								clearTimeout(staleHandle);
								handles.delete(t.id);
							}
							timers.delete(t.id);
							continue;
						}
						if (t.expiresAt <= now) continue;
						// 清理旧的 setTimeout 防止重复调度
						const oldHandle = handles.get(t.id);
						if (oldHandle !== undefined) clearTimeout(oldHandle);
						timers.set(t.id, t);
						schedule(t);
					}
				}
			}
			onUpdate();
		},

		cleanup(): void {
			for (const handle of handles.values()) {
				clearTimeout(handle);
			}
			handles.clear();
		},
	};
}
