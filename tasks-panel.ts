/**
 * tasks-panel — /tasks 交互式面板组件
 *
 * 样式参考 /context 面板：
 * - DynamicBorder 边框 + 主题色
 * - 底部 overlay，靠近输入框
 * - ↑↓ 选择 · d 取消(y/n 确认) · Esc 退出
 *
 * 面板数据不缓存：每次 render 从 engine.list() 现取，
 * 保证 fire 产生的状态变化（含 fire 失败 error 态）即时可见。
 */

import {
	DynamicBorder,
	type ExtensionContext,
	type Theme,
} from "@earendil-works/pi-coding-agent";
import { Container, Spacer, Text } from "@earendil-works/pi-tui";
import { formatAt, formatInterval, formatRemaining } from "./duration";
import type { TimerEngine } from "./timer-engine";

const PANEL_REFRESH_MS = 10_000;

// prompt 列版式：超过 35 字符截断到 32 + "..."，列宽 padEnd 同为 35
const PROMPT_COL_WIDTH = 35;
const PROMPT_TRUNC_LEN = 32;

const bdr = (c: Container, t: Theme) =>
	c.addChild(new DynamicBorder((s: string) => t.fg("accent", s)));
const ln = (c: Container, _t: Theme, s: string) =>
	c.addChild(new Text(s, 1, 0));
const sp = (c: Container) => c.addChild(new Spacer(1));

export async function openTasksPanel(
	ctx: ExtensionContext,
	engine: TimerEngine,
): Promise<void> {
	await ctx.ui.custom(
		(tui, theme, kb, done) => {
			let selected = 0;
			let confirming = false;
			let closed = false;
			const refresh = setInterval(() => tui.requestRender(), PANEL_REFRESH_MS);
			const finish = (v: undefined) => {
				if (closed) return;
				closed = true;
				clearInterval(refresh);
				done(v);
			};

			const render = () => {
				const active = engine.list().filter((t) => t.status === "active");
				selected = Math.min(selected, Math.max(0, active.length - 1));
				const container = new Container();
				bdr(container, theme);
				ln(container, theme, theme.fg("accent", theme.bold(" ⏱ 定时任务")));
				sp(container);

				if (active.length === 0) {
					ln(container, theme, theme.fg("dim", "  没有活跃的定时任务"));
				} else {
					for (let i = 0; i < active.length; i++) {
						const t = active[i];
						const isSelected = i === selected;
						const ptr = isSelected ? theme.fg("accent", "→ ") : "  ";
						const tag = t.recurring
							? theme.fg("accent", "↻")
							: theme.fg("text", "⏰");
						const prompt =
							t.prompt.length > PROMPT_COL_WIDTH
								? `${t.prompt.slice(0, PROMPT_TRUNC_LEN)}...`
								: t.prompt;
						const interval = formatInterval(t.intervalMs);
						const remaining = formatRemaining(t.expiresAt - Date.now());
						const status = theme.fg(
							"dim",
							` ${remaining}后触发 · 到期 ${formatAt(t.expiresAt)}`,
						);
						ln(
							container,
							theme,
							`${ptr}${tag} ${theme.fg("text", prompt.padEnd(PROMPT_COL_WIDTH))} ${theme.fg("dim", interval.padStart(4))}${status}`,
						);
					}
				}

				sp(container);
				if (confirming) {
					ln(
						container,
						theme,
						theme.fg("accent", theme.bold("  确认取消?")) +
							" " +
							theme.fg("dim", "y 确认 · n 取消"),
					);
				} else {
					ln(container, theme, theme.fg("dim", " ↑↓ 选择 · d 取消 · Esc 退出"));
				}
				bdr(container, theme);
				tui.requestRender();
				return container;
			};

			let currentContainer = render();

			return {
				render: (w: number) => {
					currentContainer = render();
					return currentContainer.render(w);
				},
				invalidate: () => currentContainer.invalidate(),
				handleInput: (kd: string) => {
					const active = engine.list().filter((t) => t.status === "active");
					if (confirming) {
						if (kd === "y" || kd === "Y") {
							const t = active[selected];
							if (t) {
								engine.cancel(t.id);
							}
							confirming = false;
							tui.requestRender();
							return;
						}
						if (
							kd === "n" ||
							kd === "N" ||
							kb.matches(kd, "tui.select.cancel")
						) {
							confirming = false;
							tui.requestRender();
							return;
						}
						return;
					}

					if (kb.matches(kd, "tui.select.up")) {
						selected = Math.max(0, selected - 1);
						tui.requestRender();
					} else if (kb.matches(kd, "tui.select.down")) {
						selected = Math.min(active.length - 1, selected + 1);
						tui.requestRender();
					} else if (kd === "d" || kd === "D") {
						if (active.length > 0) {
							confirming = true;
							tui.requestRender();
						}
					} else if (kb.matches(kd, "tui.select.cancel")) {
						finish(undefined);
					}
				},
			};
		},
		{
			overlay: true,
			overlayOptions: {
				anchor: "bottom-center",
				maxHeight: 20,
			},
		},
	);
}
