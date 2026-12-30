/**
 * duration.ts 测试 — 时长/时刻的解析与格式化（单一来源）
 */

import { describe, expect, it } from "vitest";
import {
	formatAt,
	formatInterval,
	formatRemaining,
	parseAt,
	parseDuration,
} from "../duration";

/** 本地「今天」某时刻（hh:mm） */
function today(hh: number, mm: number): Date {
	const base = new Date();
	return new Date(base.getFullYear(), base.getMonth(), base.getDate(), hh, mm);
}

describe("parseDuration", () => {
	it("should_parse_each_unit", () => {
		expect(parseDuration("30s")).toBe(30_000);
		expect(parseDuration("5m")).toBe(300_000);
		expect(parseDuration("2h")).toBe(7_200_000);
		expect(parseDuration("1d")).toBe(86_400_000);
	});

	it("should_reject_ms_unit_to_keep_command_path_behavior", () => {
		// 正则不含 ms——"5ms" 必须解析失败（命令路径行为不变，C12/D2）
		expect(parseDuration("5ms")).toBeNull();
	});

	it("should_reject_non_positive_numbers", () => {
		expect(parseDuration("0s")).toBeNull();
		expect(parseDuration("-5m")).toBeNull();
	});

	it("should_reject_malformed_tokens", () => {
		expect(parseDuration("30秒")).toBeNull();
		expect(parseDuration("10x")).toBeNull();
		expect(parseDuration("")).toBeNull();
		expect(parseDuration("m")).toBeNull();
	});
});

describe("formatInterval", () => {
	it("should_pick_largest_divisible_unit", () => {
		expect(formatInterval(86_400_000)).toBe("1d");
		expect(formatInterval(5_400_000)).toBe("90m");
		expect(formatInterval(90_000)).toBe("90s");
		expect(formatInterval(3_600_000)).toBe("1h");
	});

	it("should_floor_subsecond_seconds_without_zero_distortion", () => {
		// 非整秒兜底（review R1 F3）：≥1s 向下取整到秒，SHALL NOT 展示 "0s"
		expect(formatInterval(90_500)).toBe("90s");
		expect(formatInterval(1_500)).toBe("1s");
	});

	it("should_show_milliseconds_below_one_second", () => {
		expect(formatInterval(500)).toBe("500ms");
		expect(formatInterval(500)).not.toBe("0s");
	});

	it("should_show_0s_for_non_positive_values", () => {
		expect(formatInterval(0)).toBe("0s");
		expect(formatInterval(-5)).toBe("0s");
	});
});

describe("formatRemaining", () => {
	it("should_render_compound_duration_to_seconds", () => {
		expect(formatRemaining(5_400_000)).toBe("1h30m");
		expect(formatRemaining(90_000)).toBe("1m30s");
		expect(formatRemaining(30_000)).toBe("30s");
	});

	it("should_floor_to_second_and_omit_zero_segments", () => {
		expect(formatRemaining(1_500)).toBe("1s");
		expect(formatRemaining(3_601_500)).toBe("1h0m1s");
	});

	it("should_show_milliseconds_below_one_second_not_0s", () => {
		expect(formatRemaining(500)).toBe("500ms");
		expect(formatRemaining(500)).not.toBe("0s");
	});

	it("should_show_0s_for_non_positive_values", () => {
		expect(formatRemaining(0)).toBe("0s");
		expect(formatRemaining(-5)).toBe("0s");
	});
});

describe("parseAt", () => {
	it("should_parse_hhmm_as_today_local", () => {
		const now = today(10, 0).getTime();
		const result = parseAt("23:59", now);
		expect(result).toEqual({ ok: true, epochMs: today(23, 59).getTime() });
	});

	it("should_reject_past_hhmm_without_rolling_to_next_day", () => {
		const result = parseAt("09:00", today(10, 0).getTime());
		expect(result).toEqual({ ok: false, reason: "past" });
	});

	it("should_reject_hhmm_exactly_now", () => {
		const result = parseAt("10:00", today(10, 0).getTime());
		expect(result).toEqual({ ok: false, reason: "past" });
	});

	it("should_treat_after_midnight_hhmm_as_past_same_day", () => {
		// 跨午夜边界：23:50 挂 "00:30" → 今天 00:30 已过去，SHALL NOT 静默滚次日
		const result = parseAt("00:30", today(23, 50).getTime());
		expect(result).toEqual({ ok: false, reason: "past" });
	});

	it("should_parse_full_datetime_form", () => {
		const now = today(10, 0).getTime();
		const target = new Date(2027, 0, 1, 8, 0).getTime();
		const result = parseAt("2027-01-01 08:00", now);
		expect(result).toEqual({ ok: true, epochMs: target });
		expect(target).toBeGreaterThan(now);
	});

	it("should_reject_past_full_datetime", () => {
		const now = today(10, 0).getTime();
		const result = parseAt("2020-01-01 08:00", now);
		expect(result).toEqual({ ok: false, reason: "past" });
	});

	it("should_reject_out_of_range_fields_as_format_error", () => {
		const now = today(10, 0).getTime();
		expect(parseAt("25:00", now)).toEqual({ ok: false, reason: "format" });
		expect(parseAt("10:60", now)).toEqual({ ok: false, reason: "format" });
		expect(parseAt("2026-13-01 10:00", now)).toEqual({
			ok: false,
			reason: "format",
		});
		expect(parseAt("2026-02-30 10:00", now)).toEqual({
			ok: false,
			reason: "format",
		});
	});

	it("should_reject_malformed_forms_as_format_error", () => {
		const now = today(10, 0).getTime();
		expect(parseAt("2026-12-31", now)).toEqual({ ok: false, reason: "format" });
		expect(parseAt("14点30", now)).toEqual({ ok: false, reason: "format" });
		expect(parseAt("", now)).toEqual({ ok: false, reason: "format" });
		expect(parseAt("tomorrow", now)).toEqual({ ok: false, reason: "format" });
	});
});

describe("formatAt", () => {
	it("should_format_local_datetime_with_zero_padding", () => {
		expect(formatAt(new Date(2026, 11, 31, 14, 30).getTime())).toBe(
			"2026-12-31 14:30",
		);
		expect(formatAt(new Date(2026, 2, 5, 9, 5).getTime())).toBe(
			"2026-03-05 09:05",
		);
	});

	it("should_roundtrip_with_parseAt_hhmm_form", () => {
		const epoch = today(14, 30).getTime();
		const text = formatAt(epoch);
		expect(text.endsWith("14:30")).toBe(true);
		// 前一分钟看 "14:30" → HH:MM 形态解析回同一 epoch
		expect(parseAt("14:30", today(14, 29).getTime())).toEqual({
			ok: true,
			epochMs: epoch,
		});
	});
});
