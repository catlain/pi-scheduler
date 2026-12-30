/**
 * duration — 时长与时刻的解析、格式化（单一来源）
 *
 * schedule 工具（timer-tools.ts）、/loop /remind（parser.ts）、/tasks 面板
 * （tasks-panel.ts）都从这里取换算，避免各处各写一套。
 * 纯函数、零依赖：不 import 岛内模块，now 由调用方传入，模块内不取 Date.now()。
 */

/** 单位 → 毫秒 */
const UNIT_MS = {
	s: 1_000,
	m: 60_000,
	h: 3_600_000,
	d: 86_400_000,
} as const;

type DurationUnit = keyof typeof UNIT_MS;

const SECS_PER_HOUR = 3_600;
const SECS_PER_MIN = 60;

/**
 * 解析单个时长 token（如 "30s"、"5m"、"2h"、"1d"），返回毫秒数；写法非法返回 null。
 *
 * 仅接受正整数 + 单位词 s|m|d|h（不含 ms——命令路径 "5ms" 必须保持解析失败）；
 * 纯解析、不钳制——工具路径靠它保留秒级精度，命令路径的最小粒度钳制
 * 由 parser.ts::parseInterval 负责。
 */
export function parseDuration(token: string): number | null {
	const match = token.match(/^(\d+)([smhd])$/);
	if (!match) return null;
	const n = Number(match[1]);
	if (n <= 0) return null; // 须正整数（"0s" 非法）
	return n * UNIT_MS[match[2] as DurationUnit];
}

/**
 * 把毫秒数格式化为单个单位的时长：取能整除的最大单位（d > h > m > s）。
 *
 * 非整秒兜底：≥ 1 秒向下取整到秒（90_500 → "90s"）；不足 1 秒展示毫秒
 * （500 → "500ms"），SHALL NOT 取整为 "0s"。非正值（已过期形态）返回 "0s"。
 *
 * 例：86_400_000 → "1d"、5_400_000 → "90m"、90_000 → "90s"、90_500 → "90s"、500 → "500ms"
 */
export function formatInterval(ms: number): string {
	if (ms <= 0) return "0s";
	const secs = Math.floor(ms / UNIT_MS.s);
	if (secs === 0) return `${ms}ms`;
	const daySecs = UNIT_MS.d / UNIT_MS.s;
	const hourSecs = UNIT_MS.h / UNIT_MS.s;
	const minSecs = UNIT_MS.m / UNIT_MS.s;
	if (secs % daySecs === 0) return `${secs / daySecs}d`;
	if (secs % hourSecs === 0) return `${secs / hourSecs}h`;
	if (secs % minSecs === 0) return `${secs / minSecs}m`;
	return `${secs}s`;
}

/**
 * 把「距到期还剩多少毫秒」格式化为复合时长（向下取整到秒，零段省略）。
 *
 * 非整秒兜底与 formatInterval 同规：不足 1 秒展示毫秒（500 → "500ms"），
 * SHALL NOT 取整为 "0s"；非正值（已过期形态）返回 "0s"。
 *
 * 例：5_400_000 → "1h30m"、90_000 → "1m30s"、30_000 → "30s"、500 → "500ms"
 */
export function formatRemaining(ms: number): string {
	if (ms <= 0) return "0s";
	const secs = Math.floor(ms / UNIT_MS.s);
	if (secs === 0) return `${ms}ms`;
	const h = Math.floor(secs / SECS_PER_HOUR);
	const m = Math.floor((secs % SECS_PER_HOUR) / SECS_PER_MIN);
	const s = secs % SECS_PER_MIN;
	if (h > 0) return `${h}h${m}m${s ? `${s}s` : ""}`;
	if (m > 0) return `${m}m${s ? `${s}s` : ""}`;
	return `${s}s`;
}

/** parseAt 的结果：成功带 epoch 毫秒（供调用方走既有上限校验）；失败带原因（供调用方组装文案） */
export type ParseAtResult =
	{ ok: true; epochMs: number } | { ok: false; reason: "format" | "past" };

/**
 * 由本地时间字段构造 Date；字段越界（如 25:00、13 月、2 月 30 日）导致
 * Date 隐式滚动即视为无效，返回 null。
 */
function buildLocal(
	y: number,
	mo: number,
	da: number,
	hh: number,
	mm: number,
): Date | null {
	if (mo < 1 || mo > 12 || da < 1 || da > 31 || hh > 23 || mm > 59) {
		return null;
	}
	const d = new Date(y, mo - 1, da, hh, mm);
	if (
		d.getFullYear() !== y ||
		d.getMonth() !== mo - 1 ||
		d.getDate() !== da ||
		d.getHours() !== hh ||
		d.getMinutes() !== mm
	) {
		return null;
	}
	return d;
}

function judge(epochMs: number, now: number): ParseAtResult {
	if (epochMs <= now) return { ok: false, reason: "past" };
	return { ok: true, epochMs };
}

/**
 * 解析时刻写法（本机本地时间）：`HH:MM`（取 now 所在当天）或
 * `YYYY-MM-DD HH:MM`。写法非法 → reason "format"；已过去 → reason "past"
 * （不滚次日，文案由调用方组装并附当前本地时刻）。
 */
export function parseAt(text: string, now: number): ParseAtResult {
	const hm = text.match(/^(\d{2}):(\d{2})$/);
	if (hm) {
		const base = new Date(now);
		const d = buildLocal(
			base.getFullYear(),
			base.getMonth() + 1,
			base.getDate(),
			Number(hm[1]),
			Number(hm[2]),
		);
		if (!d) return { ok: false, reason: "format" };
		return judge(d.getTime(), now);
	}

	const full = text.match(/^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})$/);
	if (full) {
		const d = buildLocal(
			Number(full[1]),
			Number(full[2]),
			Number(full[3]),
			Number(full[4]),
			Number(full[5]),
		);
		if (!d) return { ok: false, reason: "format" };
		return judge(d.getTime(), now);
	}

	return { ok: false, reason: "format" };
}

/** 把 epoch 毫秒格式化为本地 `YYYY-MM-DD HH:MM` */
export function formatAt(epochMs: number): string {
	const d = new Date(epochMs);
	const p = (n: number) => String(n).padStart(2, "0");
	return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
