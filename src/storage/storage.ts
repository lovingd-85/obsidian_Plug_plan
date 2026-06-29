// 看板状态持久化与导出。
// 通过 Obsidian Plugin API 的 loadData/saveData 读写插件数据文件,
// 损坏或缺失时回退到默认看板;另提供 block -> Markdown 的导出工具。

import { Plugin } from "obsidian";
import {
  BoardState,
  BlockData,
  TaskData,
  createDefaultBoard,
  createDefaultBlock,
  createDefaultTask,
} from "../types";

export class BoardStorage {
  private readonly plugin: Plugin;

  constructor(plugin: Plugin) {
    this.plugin = plugin;
  }

  /**
   * 读取并解析持久化的看板状态。
   * 数据为空、非对象或 blocks 字段非数组时,返回默认空看板。
   * 对每个 block/task 做防御性字段合并,缺失字段用默认值补全,
   * 避免旧版本或手改数据在渲染时访问 undefined 字段崩溃。
   */
  async load(): Promise<BoardState> {
    const data = await this.plugin.loadData();
    if (!data || typeof data !== "object") {
      return createDefaultBoard();
    }
    const state = data as Partial<BoardState>;
    if (!Array.isArray(state.blocks)) {
      return createDefaultBoard();
    }
    return { blocks: state.blocks.map(normalizeBlock) };
  }

  /**
   * 持久化看板状态。
   */
  async save(state: BoardState): Promise<void> {
    await this.plugin.saveData(state);
  }
}

/** 用默认值补全 block 缺失字段 */
function normalizeBlock(raw: Partial<BlockData> | null | undefined): BlockData {
  const base = createDefaultBlock();
  const b: Record<string, unknown> =
    raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const pos = (b.position && typeof b.position === "object" ? b.position : {}) as Record<string, unknown>;
  const size = (b.size && typeof b.size === "object" ? b.size : {}) as Record<string, unknown>;
  return {
    id: typeof b.id === "string" ? b.id : base.id,
    title: typeof b.title === "string" ? b.title : base.title,
    position: {
      x: typeof pos.x === "number" ? pos.x : base.position.x,
      y: typeof pos.y === "number" ? pos.y : base.position.y,
    },
    size: {
      width: typeof size.width === "number" ? size.width : base.size.width,
      height: typeof size.height === "number" ? size.height : base.size.height,
    },
    tasks: Array.isArray(b.tasks) ? (b.tasks as unknown[]).map(normalizeTask) : [],
  };
}

/** 用默认值补全 task 缺失字段(递归子任务) */
function normalizeTask(raw: unknown): TaskData {
  const base = createDefaultTask();
  const t: Record<string, unknown> =
    raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const ts = (t.timespan && typeof t.timespan === "object" ? t.timespan : {}) as Record<string, unknown>;
  const rp = (t.repeat && typeof t.repeat === "object" ? t.repeat : {}) as Record<string, unknown>;
  const q = (t.quantity && typeof t.quantity === "object" ? t.quantity : null) as Record<string, unknown> | null;
  const priorityVal = typeof t.priority === "string" ? (t.priority as TaskData["priority"]) : "none";
  return {
    id: typeof t.id === "string" ? t.id : base.id,
    text: typeof t.text === "string" ? t.text : base.text,
    completed: typeof t.completed === "boolean" ? t.completed : false,
    timespan: {
      start: typeof ts.start === "string" ? ts.start : null,
      due: typeof ts.due === "string" ? ts.due : null,
    },
    repeat: {
      mode:
        typeof rp.mode === "string"
          ? (rp.mode as TaskData["repeat"]["mode"])
          : "none",
      weekdays: Array.isArray(rp.weekdays)
        ? (rp.weekdays as unknown[]).filter((n): n is number => typeof n === "number")
        : [],
      interval: typeof rp.interval === "number" ? rp.interval : 1,
    },
    priority: priorityVal,
    quantity:
      q &&
      typeof q.target === "number" &&
      typeof q.current === "number"
        ? {
            target: Math.max(1, Math.floor(q.target)),
            current: Math.max(0, Math.floor(q.current)),
          }
        : null,
    hasSubtasks: typeof t.hasSubtasks === "boolean" ? t.hasSubtasks : false,
    subtasks: Array.isArray(t.subtasks) ? (t.subtasks as unknown[]).map(normalizeTask) : [],
  };
}

/**
 * 将单个 block 导出为 Markdown 文本。
 * 第一行 "# " + 标题;
 * 普通任务输出 "- [ ]"/"- [x]" 复选框语法;
 * hasSubtasks 时主任务的 - [ ] 复选框消失(改为普通列表项 "- text"),
 * 完成状态由子任务决定,子任务缩进两空格保留 "- [ ]"/"- [x]"。
 */
export function exportBlockToMarkdown(block: BlockData): string {
  const lines: string[] = ["# " + block.title];
  for (const task of block.tasks) {
    if (task.hasSubtasks) {
      // 主任务复选框消失:输出普通列表项。
      lines.push("- " + task.text);
      for (const sub of task.subtasks) {
        lines.push("  - [" + (sub.completed ? "x" : " ") + "] " + sub.text);
      }
    } else {
      lines.push("- [" + (task.completed ? "x" : " ") + "] " + task.text);
    }
  }
  return lines.join("\n");
}
