import { ItemView, WorkspaceLeaf } from "obsidian";
import type TaskBoardPlugin from "../main";
import { BoardState, BlockData, createDefaultBlock } from "../types";
import {
  TaskBlock,
  BlockCallbacks,
  Rect,
  rectsOverlap,
  MIN_BLOCK_X,
  MIN_BLOCK_Y,
} from "../blocks/TaskBlock";
import { PropertyModal } from "../ui/PropertyModal";

/** 本视图在 Obsidian workspace 中的唯一类型标识。 */
export const VIEW_TYPE_TASK_BOARD = "task-board-view";

/**
 * 任务管理看板视图。
 *
 * 承载多个浮动的 {@link TaskBlock}。视图负责:
 * - 从 {@link TaskBoardPlugin.storage} 加载 / 持久化 {@link BoardState};
 * - 创建并挂载每个 block,把 block 级与任务级回调桥接到 storage;
 * - 提供 block 间的碰撞检测(block 不允许重叠)与新建时的自动避让;
 * - 提供顶部工具栏用于新建 block。
 */
export class TaskBoardView extends ItemView {
  /** 所属插件实例,供访问 storage 等能力。 */
  plugin: TaskBoardPlugin;

  /** 当前看板状态(与 storage 同步)。 */
  private state: BoardState = { blocks: [] };

  /** id → TaskBlock 实例,便于按 id 定位并销毁。 */
  private blocks = new Map<string, TaskBlock>();

  /** `.task-board` 相对定位容器,所有 block 挂载于此。 */
  private canvasEl: HTMLElement | null = null;

  constructor(leaf: WorkspaceLeaf, plugin: TaskBoardPlugin) {
    super(leaf);
    this.plugin = plugin;
  }

  getViewType(): string {
    return VIEW_TYPE_TASK_BOARD;
  }

  getDisplayText(): string {
    return "任务管理看板";
  }

  getIcon(): string {
    return "list-checks";
  }

  async onOpen(): Promise<void> {
    const state = await this.plugin.storage.load();
    this.state = state;

    // 隐藏 ItemView 默认的导航 header(前进/后退箭头等),看板不需要。
    // Obsidian 的 view-header 在 contentEl 的兄弟节点;此处隐藏整个 header 容器。
    const header = this.contentEl.parentElement?.querySelector(":scope > .view-header");
    if (header instanceof HTMLElement) {
      header.style.display = "none";
    }

    this.contentEl.empty();

    // 相对定位、占满 contentEl 的画布容器(可滚动)。
    const board = this.contentEl.createDiv({ cls: "task-board" });
    board.style.position = "relative";
    board.style.width = "100%";
    board.style.height = "100%";
    board.style.overflow = "auto";
    // 兜底滚动空间:绝对定位 block 不撑开父容器,给一个较大的最小尺寸
    // 保证拖动/扩张时有足够滚动范围;updateCanvasSize 会按需继续增大。
    board.style.minWidth = "1600px";
    board.style.minHeight = "2000px";
    this.canvasEl = board;

    // 顶部工具栏:新建 Block。
    const toolbar = board.createDiv({ cls: "task-board-toolbar" });
    const newBlockBtn = toolbar.createEl("button", { text: "+ 新建 Block" });
    newBlockBtn.addEventListener("click", () => {
      void this.addNewBlock();
    });

    // 为每个已有 block 创建 TaskBlock 并挂载;加载时若与已挂载的重叠则重新避让。
    let rearranged = false;
    for (const block of state.blocks) {
      this.mountBlock(block, board);
      const tb = this.blocks.get(block.id);
      if (tb && this.collidesWithOthers(block.id, tb.getRect())) {
        const r = tb.getRect();
        block.position = this.findFreeSpot(block.size.width, r.h);
        tb.update(block);
        rearranged = true;
      }
    }
    if (rearranged) {
      void this.plugin.storage.save(this.state);
    }
    this.updateCanvasSize();
  }

  async onClose(): Promise<void> {
    for (const taskBlock of this.blocks.values()) {
      taskBlock.destroy();
    }
    this.blocks.clear();
    this.canvasEl = null;
    this.contentEl.empty();
  }

  /** 新建一个 block(自动找一个不重叠的位置),持久化后挂载到画布。 */
  private async addNewBlock(): Promise<void> {
    const block = createDefaultBlock();
    // 新建空 block 估算高度 ~180,找一个不与现有 block 重叠的位置。
    block.position = this.findFreeSpot(block.size.width, 180);

    this.state.blocks.push(block);
    await this.plugin.storage.save(this.state);

    if (this.canvasEl) {
      this.mountBlock(block, this.canvasEl);
    }
    this.updateCanvasSize();
  }

  /** 创建 TaskBlock、注册回调并挂载到容器,登记到 this.blocks。 */
  private mountBlock(block: BlockData, container: HTMLElement): void {
    // 钳制到有效边界:修正越界数据(如旧数据 y 过小被工具栏覆盖导致卡住)。
    block.position = {
      x: Math.max(MIN_BLOCK_X, block.position.x),
      y: Math.max(MIN_BLOCK_Y, block.position.y),
    };

    const callbacks: BlockCallbacks = {
      onChange: (changed: BlockData) => {
        // 用 block 的最新状态替换 state 中对应项,并持久化。
        const idx = this.state.blocks.findIndex((b) => b.id === changed.id);
        if (idx >= 0) {
          this.state.blocks[idx] = changed;
        } else {
          this.state.blocks.push(changed);
        }
        void this.plugin.storage.save(this.state);
        this.updateCanvasSize();
      },
      onEditTask: (task, block) => {
        // 打开属性编辑弹窗;每次改动实时回写。
        new PropertyModal(this.app, task, (updated) => {
          this.replaceTask(block.tasks, updated);

          // 保证 state 持有同一份最新 block(即便 block 是 detached 副本)。
          const idx = this.state.blocks.findIndex((b) => b.id === block.id);
          if (idx >= 0) {
            this.state.blocks[idx] = block;
          } else {
            this.state.blocks.push(block);
          }

          // 同步刷新该 block 的渲染:必须立即重渲染,否则计数按钮等仍持有
          // 旧任务对象(旧目标值),用户点击会按旧目标完成 —— 表现为"目标值不生效"。
          const tb = this.blocks.get(block.id);
          if (tb) tb.update(block);
          this.updateCanvasSize();

          // 持久化异步进行,不阻塞 UI 刷新。
          void this.plugin.storage.save(this.state);
        }).open();
      },
      onDeleteTask: (task, block) => {
        this.removeTask(block.tasks, task.id);
        const idx = this.state.blocks.findIndex((b) => b.id === block.id);
        if (idx >= 0) this.state.blocks[idx] = block;
        // 同步刷新 block,与 onEditTask 一致(避免磁盘写延迟导致 UI 滞后)。
        const tb = this.blocks.get(block.id);
        if (tb) tb.update(block);
        this.updateCanvasSize();
        void this.plugin.storage.save(this.state);
      },
      onDeleteBlock: (block) => {
        void this.removeBlock(block.id);
      },
      collides: (blockId, rect) => this.collidesWithOthers(blockId, rect),
    };

    const taskBlock = new TaskBlock(block, callbacks);
    container.appendChild(taskBlock.el);
    this.blocks.set(block.id, taskBlock);
  }

  /** 检测 rect 是否与除 blockId 外的任何已挂载 block 重叠。 */
  private collidesWithOthers(blockId: string, rect: Rect): boolean {
    for (const [id, tb] of this.blocks) {
      if (id === blockId) continue;
      if (rectsOverlap(rect, tb.getRect())) return true;
    }
    return false;
  }

  /**
   * 网格扫描找一个不与任何已挂载 block 重叠的位置(从左上角起)。
   * estHeight 用于估算新 block 高度(尚未挂载时)。
   */
  private findFreeSpot(w: number, estHeight: number): { x: number; y: number } {
    const step = 32;
    for (let y = MIN_BLOCK_Y; y < 6000; y += step) {
      for (let x = MIN_BLOCK_X; x < 6000; x += step) {
        const rect: Rect = { x, y, w, h: estHeight };
        let collides = false;
        for (const tb of this.blocks.values()) {
          if (rectsOverlap(rect, tb.getRect())) {
            collides = true;
            break;
          }
        }
        if (!collides) return { x, y };
      }
    }
    return { x: MIN_BLOCK_X, y: MIN_BLOCK_Y };
  }

  /** 根据所有 block 的实际包围盒,扩展画布最小尺寸以容纳滚动。 */
  private updateCanvasSize(): void {
    if (!this.canvasEl) return;
    let maxBottom = 0;
    let maxRight = 0;
    for (const tb of this.blocks.values()) {
      const r = tb.getRect();
      maxBottom = Math.max(maxBottom, r.y + r.h);
      maxRight = Math.max(maxRight, r.x + r.w);
    }
    this.canvasEl.style.minHeight = Math.max(maxBottom + 80, 2000) + "px";
    this.canvasEl.style.minWidth = Math.max(maxRight + 80, 1600) + "px";
  }

  /**
   * 在任务列表中递归替换与 `updated.id` 匹配的任务(含子任务层级)。
   * @returns 是否成功替换。
   */
  private replaceTask(tasks: BlockData["tasks"], updated: BlockData["tasks"][number]): boolean {
    for (let i = 0; i < tasks.length; i++) {
      const current = tasks[i];
      if (current.id === updated.id) {
        tasks[i] = updated;
        return true;
      }
      if (current.subtasks && current.subtasks.length > 0) {
        if (this.replaceTask(current.subtasks, updated)) {
          return true;
        }
      }
    }
    return false;
  }

  /**
   * 递归删除指定 id 的任务(可能是某任务的子任务)。
   * @returns 是否实际删除了。
   */
  private removeTask(tasks: BlockData["tasks"], id: string): boolean {
    const idx = tasks.findIndex((t) => t.id === id);
    if (idx >= 0) {
      tasks.splice(idx, 1);
      return true;
    }
    for (const t of tasks) {
      if (t.subtasks && t.subtasks.length > 0 && this.removeTask(t.subtasks, id)) {
        return true;
      }
    }
    return false;
  }

  /** 从 state 与画布中删除整个 block。 */
  private async removeBlock(id: string): Promise<void> {
    const idx = this.state.blocks.findIndex((b) => b.id === id);
    if (idx >= 0) this.state.blocks.splice(idx, 1);
    const tb = this.blocks.get(id);
    if (tb) {
      tb.destroy();
      this.blocks.delete(id);
    }
    await this.plugin.storage.save(this.state);
    this.updateCanvasSize();
  }
}
