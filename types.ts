/**
 * scheduler 类型定义
 */

// 会话日志 custom entry 的 customType / sendMessage 的 customType 共用此值
export const SCHEDULER_CUSTOM_TYPE = "scheduler";

export interface Timer {
	id: string;
	prompt: string;
	intervalMs: number;
	createdAt: number;
	expiresAt: number;
	recurring: boolean;
	firedCount: number;
	status: "active" | "completed" | "cancelled" | "error";
}
