// 共享类型契约 —— 所有模块以此为统一依赖源。
// 任何模块不得在此文件之外重新定义这些核心类型。

/** 任务的时间跨度：起始与截止 */
export interface TimeSpan {
  /** 起始时间，ISO 字符串（日期或日期时间），可为空 */
  start: string | null;
  /** 截止时间，ISO 字符串，可为空 */
  due: string | null;
}

/** 重复模式 */
export type RepeatMode = "none" | "daily" | "weekly" | "monthly" | "custom";

/** 重复配置 */
export interface RepeatConfig {
  mode: RepeatMode;
  /** custom 模式下生效：星期几（0=周日 … 6=周六） */
  weekdays: number[];
  /** 间隔，例如每 N 天/周/月 */
  interval: number;
}

/** 任务重要级别 */
export type Priority = "none" | "low" | "medium" | "high";

/**
 * 任务量化属性。
 * target 为目标值,current 为当前计数;current >= target 时任务自动完成。
 * 为 null 表示未启用量化(普通复选框任务)。
 */
export interface Quantity {
  target: number;
  current: number;
}

/** 单个任务 */
export interface TaskData {
  id: string;
  /** 任务描述文本 */
  text: string;
  completed: boolean;
  timespan: TimeSpan;
  repeat: RepeatConfig;
  /** 重要级别 */
  priority: Priority;
  /** 量化属性,启用量化后达到目标值自动完成 */
  quantity: Quantity | null;
  /**
   * 是否启用子任务。
   * 开启后，主任务的 - [ ] 复选框消失，完成状态只能由子任务决定。
   */
  hasSubtasks: boolean;
  /** 子任务（仅当 hasSubtasks 为 true 时有意义） */
  subtasks: TaskData[];
}

/** 浮动 block 模块 */
export interface BlockData {
  id: string;
  /** block 标题，例如 "Todo" */
  title: string;
  /** 在画布上的位置 */
  position: { x: number; y: number };
  /** 尺寸（可选） */
  size: { width: number; height: number };
  /** block 内的任务列表 */
  tasks: TaskData[];
}

/** 整块看板的状态，即持久化的根对象 */
export interface BoardState {
  blocks: BlockData[];
}

/** 默认值工厂，供各模块统一初始化 */
export function createDefaultRepeat(): RepeatConfig {
  return { mode: "none", weekdays: [], interval: 1 };
}

export function createDefaultTimespan(): TimeSpan {
  return { start: null, due: null };
}

export function createDefaultTask(text = ""): TaskData {
  return {
    id: cryptoId(),
    text,
    completed: false,
    timespan: createDefaultTimespan(),
    repeat: createDefaultRepeat(),
    priority: "none",
    quantity: null,
    hasSubtasks: false,
    subtasks: [],
  };
}

export function createDefaultBlock(title = "Todo"): BlockData {
  return {
    id: cryptoId(),
    title,
    position: { x: 40, y: 40 },
    size: { width: 320, height: 360 },
    tasks: [],
  };
}

export function createDefaultBoard(): BoardState {
  return { blocks: [] };
}

/** 生成简单唯一 id（运行时无 crypto.randomUUID 也可用） */
export function cryptoId(): string {
  return (
    Date.now().toString(36) +
    "-" +
    Math.random().toString(36).slice(2, 8)
  );
}
