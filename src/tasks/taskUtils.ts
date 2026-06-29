// 纯逻辑工具：重复任务的下一次出现、过期判断、有效完成态、时间跨度与重复描述格式化。
// 无 UI、无 obsidian 依赖。类型统一从 "../types" 引入。

import type { RepeatConfig, TaskData, TimeSpan } from "../types";

/** 星期名（0=周日 … 6=周六），仅取单字用于拼接。 */
const WEEKDAY_NAMES = ["日", "一", "二", "三", "四", "五", "六"];

/** 过滤出合法的星期编号（0–6）。 */
function validWeekdays(weekdays: number[]): number[] {
  return weekdays.filter((w) => w >= 0 && w <= 6);
}

/**
 * 把 ISO 字符串格式化为 YYYY-MM-DD。
 * 优先直接截取字符串前 10 位日期段，避免 date-only 字符串被按 UTC 解析后在本地时区错位；
 * 截取不到时退而用 new Date 解析并按本地日期补零拼接。
 */
function formatDate(iso: string): string {
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(iso);
  if (m) return m[1];
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const y = d.getFullYear();
  const mo = String(d.getMonth() + 1).padStart(2, "0");
  const da = String(d.getDate()).padStart(2, "0");
  return `${y}-${mo}-${da}`;
}

/**
 * 从 from 的次日起，向后扫描最多 7 天，返回第一个星期编号命中 weekdays 的日期。
 * weekdays 为空或无合法值时返回 null。
 */
function nextWeekday(from: Date, weekdays: number[]): Date | null {
  const valid = validWeekdays(weekdays);
  if (valid.length === 0) return null;
  for (let i = 1; i <= 7; i++) {
    const d = new Date(from.getTime());
    d.setDate(d.getDate() + i);
    if (valid.includes(d.getDay())) return d;
  }
  return null;
}

/**
 * 计算重复任务相对于 from 的下一次出现时间。
 * - none → null
 * - daily → from + interval 天
 * - weekly → weekdays 非空时取下一个命中星期；否则 from + 7*interval 天
 * - monthly → from + interval 个月（同日，月末溢出按 JS Date 规则顺延）
 * - custom → 下一个落在 weekdays 中的日期
 */
export function nextOccurrence(repeat: RepeatConfig, from: Date): Date | null {
  switch (repeat.mode) {
    case "none":
      return null;
    case "daily": {
      const d = new Date(from.getTime());
      d.setDate(d.getDate() + repeat.interval);
      return d;
    }
    case "weekly": {
      if (repeat.weekdays.length === 0) {
        const d = new Date(from.getTime());
        d.setDate(d.getDate() + 7 * repeat.interval);
        return d;
      }
      return nextWeekday(from, repeat.weekdays);
    }
    case "monthly": {
      const d = new Date(from.getTime());
      d.setMonth(d.getMonth() + repeat.interval);
      return d;
    }
    case "custom":
      return nextWeekday(from, repeat.weekdays);
    default:
      return null;
  }
}

/** 量化任务是否已达标(current >= target) */
export function quantityMet(task: TaskData): boolean {
  const q = task.quantity;
  if (!q || q.target <= 0) return false;
  return q.current >= q.target;
}

/**
 * 任务的有效完成态。
 * 优先级:量化达标 → true;否则 hasSubtasks 且子任务非空时取所有子任务(递归)均完成;
 * 否则取 task.completed。
 */
export function effectiveCompleted(task: TaskData): boolean {
  if (quantityMet(task)) return true;
  if (task.hasSubtasks && task.subtasks.length > 0) {
    return task.subtasks.every((s) => effectiveCompleted(s));
  }
  return task.completed;
}

/**
 * 对量化任务计数 +1,达标则自动标记 completed。
 * @returns 新的计数(若非量化任务返回 null)。
 */
export function incrementQuantity(task: TaskData): number | null {
  const q = task.quantity;
  if (!q) return null;
  q.current = Math.min(q.current + 1, q.target);
  if (q.current >= q.target) {
    task.completed = true;
  }
  return q.current;
}

/** 量化进度展示文本,如 "3/5";非量化任务返回 null */
export function formatQuantity(task: TaskData): string | null {
  const q = task.quantity;
  if (!q) return null;
  return `${q.current}/${q.target}`;
}

/**
 * 任务是否过期：有 due、未（有效）完成、且 due 严格早于 now。
 * now 可注入以便测试；缺省取当前时间。
 */
export function isOverdue(task: TaskData, now: Date = new Date()): boolean {
  if (!task.timespan.due) return false;
  if (effectiveCompleted(task)) return false;
  const due = new Date(task.timespan.due);
  if (Number.isNaN(due.getTime())) return false;
  return due.getTime() < now.getTime();
}

/**
 * 格式化时间跨度：
 * 两边都有 → "start → due"；单边 → 只显示该边；全空 → "—"。
 */
export function formatTimespan(ts: TimeSpan): string {
  const start = ts.start ? formatDate(ts.start) : null;
  const due = ts.due ? formatDate(ts.due) : null;
  if (start && due) return `${start} → ${due}`;
  if (start) return start;
  if (due) return due;
  return "—";
}

/**
 * 人类可读的重复描述。
 * - none → "不重复"
 * - daily → interval>1 为 "每N天"，否则 "每天"
 * - weekly → "每周" + 命中星期名（多日用 "/" 拼接，按周内顺序排序）；无 weekdays → "每周"
 * - monthly → "每月"
 * - custom → "自定义 " + "周X/周Y…"；无 weekdays → "自定义"
 */
export function describeRepeat(r: RepeatConfig): string {
  switch (r.mode) {
    case "none":
      return "不重复";
    case "daily":
      return r.interval > 1 ? `每${r.interval}天` : "每天";
    case "weekly": {
      const valid = validWeekdays(r.weekdays).sort((a, b) => a - b);
      if (valid.length === 0) return "每周";
      return "每周" + valid.map((w) => WEEKDAY_NAMES[w]).join("/");
    }
    case "monthly":
      return "每月";
    case "custom": {
      const valid = validWeekdays(r.weekdays).sort((a, b) => a - b);
      if (valid.length === 0) return "自定义";
      return "自定义 " + valid.map((w) => "周" + WEEKDAY_NAMES[w]).join("/");
    }
    default:
      return "不重复";
  }
}
