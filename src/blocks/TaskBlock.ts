import { BlockData, TaskData, createDefaultTask } from "../types";
import {
  effectiveCompleted,
  formatTimespan,
  describeRepeat,
  isOverdue,
  incrementQuantity,
  formatQuantity,
  quantityMet,
} from "../tasks/taskUtils";
import { Priority } from "../types";

/** 矩形几何,用于碰撞检测 */
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * block 左/上最小坐标边界:
 * - 上边界需避开 sticky 工具栏(约 44px 高),保证标题栏始终可点击可拖拽,
 *   否则 block 拖到顶部后标题栏被工具栏覆盖,无法再发起拖动(“卡住”)。
 * - 左边界留少量边距,避免 block 贴边难以抓取。
 */
export const MIN_BLOCK_X = 8;
export const MIN_BLOCK_Y = 56;

/** 由宿主(view)实现,用于回传 block 变更与打开任务编辑。 */
export interface BlockCallbacks {
  onChange(block: BlockData): void;
  onEditTask(task: TaskData, block: BlockData): void;
  onDeleteTask(task: TaskData, block: BlockData): void;
  onDeleteBlock(block: BlockData): void;
  /** 检测给定 block(按 id 排除自身)在 rect 处是否与其它 block 重叠 */
  collides(blockId: string, rect: Rect): boolean;
}

/** 两个矩形是否相交(边重合不算重叠) */
export function rectsOverlap(a: Rect, b: Rect): boolean {
  return !(
    a.x + a.w <= b.x ||
    b.x + b.w <= a.x ||
    a.y + a.h <= b.y ||
    b.y + b.h <= a.y
  );
}

/** 优先级 → 显示标签与样式类 */
const PRIORITY_META: Record<
  Priority,
  { label: string; cls: string }
> = {
  none: { label: "", cls: "" },
  low: { label: "低", cls: "tb-prio-low" },
  medium: { label: "中", cls: "tb-prio-medium" },
  high: { label: "高", cls: "tb-prio-high" },
};

/**
 * 单个浮动 block 的渲染与交互:
 * - 绝对定位,位置随 block.position;宽度可拖拽调整(右下角手柄);高度随内容自适应。
 * - 拖动时做碰撞检测,不允许与其它 block 重叠。
 * - 顶部标题栏可编辑标题并作为拖拽手柄;中部任务列表;底部"新建任务"。
 */
export class TaskBlock {
  private _block: BlockData;
  private readonly _callbacks: BlockCallbacks;
  private readonly _root: HTMLElement;
  private readonly _titleInput: HTMLInputElement;
  private readonly _tasksContainer: HTMLElement;

  // 拖拽状态
  private _dragArmed = false;
  private _dragging = false;
  private _dragStartPointerX = 0;
  private _dragStartPointerY = 0;
  private _dragStartBlockX = 0;
  private _dragStartBlockY = 0;

  // 宽度调整状态
  private _resizeStartX = 0;
  private _resizeStartW = 0;
  private _resizing = false;

  private readonly _onHeaderMouseDown = (e: MouseEvent): void => {
    // 点击标题输入框或按钮时不启动拖拽,交由其自身交互。
    if (!(e.target instanceof HTMLElement)) return;
    const tag = e.target.tagName;
    if (tag === "INPUT" || tag === "BUTTON") return;
    e.preventDefault();
    this._dragArmed = true;
    this._dragging = false;
    this._dragStartPointerX = e.clientX;
    this._dragStartPointerY = e.clientY;
    this._dragStartBlockX = this._block.position.x;
    this._dragStartBlockY = this._block.position.y;
    document.addEventListener("mousemove", this._onDragMove);
    document.addEventListener("mouseup", this._onDragEnd);
  };

  private readonly _onDragMove = (e: MouseEvent): void => {
    if (!this._dragArmed) return;
    const dx = e.clientX - this._dragStartPointerX;
    const dy = e.clientY - this._dragStartPointerY;
    if (!this._dragging) {
      // 移动超过阈值才真正进入拖拽,避免误触。
      if (Math.abs(dx) < 3 && Math.abs(dy) < 3) return;
      this._dragging = true;
      this._root.classList.add("dragging");
      document.body.style.userSelect = "none";
    }
    const newX = Math.max(MIN_BLOCK_X, this._dragStartBlockX + dx);
    const newY = Math.max(MIN_BLOCK_Y, this._dragStartBlockY + dy);
    // 碰撞检测:不允许与其它 block 重叠,重叠则保持原位。
    const rect: Rect = {
      x: newX,
      y: newY,
      w: this._block.size.width,
      h: this._root.offsetHeight,
    };
    if (this._callbacks.collides(this._block.id, rect)) {
      return;
    }
    this._block.position.x = newX;
    this._block.position.y = newY;
    this._root.style.left = `${newX}px`;
    this._root.style.top = `${newY}px`;
  };

  private readonly _onDragEnd = (): void => {
    document.removeEventListener("mousemove", this._onDragMove);
    document.removeEventListener("mouseup", this._onDragEnd);
    const wasDragging = this._dragging;
    this._dragging = false;
    this._dragArmed = false;
    this._root.classList.remove("dragging");
    document.body.style.userSelect = "";
    if (wasDragging) {
      this._callbacks.onChange(this._block);
    }
  };

  private readonly _onResizeStart = (e: MouseEvent): void => {
    e.preventDefault();
    e.stopPropagation();
    this._resizing = true;
    this._resizeStartX = e.clientX;
    this._resizeStartW = this._block.size.width;
    document.body.style.userSelect = "none";
    document.addEventListener("mousemove", this._onResizeMove);
    document.addEventListener("mouseup", this._onResizeEnd);
  };

  private readonly _onResizeMove = (e: MouseEvent): void => {
    if (!this._resizing) return;
    const newW = this._resizeStartW + (e.clientX - this._resizeStartX);
    if (newW < 160) return; // 最小宽度
    // 宽度变化也可能导致与右侧 block 重叠,同样检测。
    const rect: Rect = {
      x: this._block.position.x,
      y: this._block.position.y,
      w: newW,
      h: this._root.offsetHeight,
    };
    if (this._callbacks.collides(this._block.id, rect)) {
      return;
    }
    this._block.size.width = newW;
    this._root.style.width = `${newW}px`;
  };

  private readonly _onResizeEnd = (): void => {
    document.removeEventListener("mousemove", this._onResizeMove);
    document.removeEventListener("mouseup", this._onResizeEnd);
    this._resizing = false;
    document.body.style.userSelect = "";
    this._callbacks.onChange(this._block);
  };

  constructor(block: BlockData, callbacks: BlockCallbacks) {
    this._block = block;
    this._callbacks = callbacks;

    // 根元素
    this._root = document.createElement("div");
    this._root.className = "task-board-block";
    this._root.style.position = "absolute";
    this._root.style.display = "flex";
    this._root.style.flexDirection = "column";
    this._root.style.boxSizing = "border-box";
    // 高度随内容自适应:不设 height,仅给最小高度,内容多则撑高。
    this._root.style.minHeight = "120px";
    this.applyGeometry();

    // 标题栏(拖拽手柄)
    const header = document.createElement("div");
    header.className = "tb-block-header";
    header.style.flexShrink = "0";
    header.style.padding = "8px 10px";
    header.style.cursor = "grab";
    header.addEventListener("mousedown", this._onHeaderMouseDown);

    this._titleInput = document.createElement("input");
    this._titleInput.type = "text";
    this._titleInput.className = "tb-block-title";
    this._titleInput.value = block.title;
    this._titleInput.placeholder = "标题";
    this._titleInput.style.width = "100%";
    this._titleInput.style.boxSizing = "border-box";
    this._titleInput.style.cursor = "text";
    this._titleInput.style.background = "transparent";
    this._titleInput.style.border = "none";
    this._titleInput.style.outline = "none";

    const commitTitle = (): void => {
      if (this._block.title !== this._titleInput.value) {
        this._block.title = this._titleInput.value;
        this._callbacks.onChange(this._block);
      }
    };
    this._titleInput.addEventListener("blur", commitTitle);
    this._titleInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        this._titleInput.blur();
      }
    });

    header.appendChild(this._titleInput);

    // 删除整个 block
    const delBlockBtn = this.makeActionButton("✕", () => {
      this._callbacks.onDeleteBlock(this._block);
    });
    delBlockBtn.title = "删除 Block";
    header.appendChild(delBlockBtn);

    this._root.appendChild(header);

    // 任务列表容器:自然高度,内容多则 block 变高(不内部滚动)。
    this._tasksContainer = document.createElement("div");
    this._tasksContainer.className = "tb-block-tasks";
    this._tasksContainer.style.flex = "0 1 auto";
    this._tasksContainer.style.padding = "4px 8px";
    this._root.appendChild(this._tasksContainer);

    // 底部"新建任务"
    const newTaskBtn = document.createElement("button");
    newTaskBtn.type = "button";
    newTaskBtn.className = "tb-block-new-task";
    newTaskBtn.textContent = "+ 新建任务";
    newTaskBtn.style.flexShrink = "0";
    newTaskBtn.style.boxSizing = "border-box";
    newTaskBtn.style.width = "calc(100% - 16px)";
    newTaskBtn.style.margin = "8px";
    newTaskBtn.style.cursor = "pointer";
    newTaskBtn.addEventListener("click", () => {
      this._block.tasks.push(createDefaultTask());
      this._callbacks.onChange(this._block);
      this.update(this._block);
    });
    this._root.appendChild(newTaskBtn);

    // 右下角宽度调整手柄
    const resizeHandle = document.createElement("div");
    resizeHandle.className = "tb-resize-handle";
    resizeHandle.style.position = "absolute";
    resizeHandle.style.right = "0";
    resizeHandle.style.bottom = "0";
    resizeHandle.style.width = "16px";
    resizeHandle.style.height = "16px";
    resizeHandle.style.cursor = "nwse-resize";
    resizeHandle.style.zIndex = "5";
    resizeHandle.addEventListener("mousedown", this._onResizeStart);
    this._root.appendChild(resizeHandle);

    this.renderTasks();
  }

  get el(): HTMLElement {
    return this._root;
  }

  /** 当前 block 的实际矩形(高度取渲染后的 offsetHeight) */
  getRect(): Rect {
    return {
      x: this._block.position.x,
      y: this._block.position.y,
      w: this._block.size.width,
      h: this._root.offsetHeight,
    };
  }

  update(block: BlockData): void {
    this._block = block;
    this.applyGeometry();
    // 标题输入框正被编辑时不覆盖其值,避免打断输入。
    if (document.activeElement !== this._titleInput) {
      this._titleInput.value = block.title;
    }
    this.renderTasks();
  }

  destroy(): void {
    document.removeEventListener("mousemove", this._onDragMove);
    document.removeEventListener("mouseup", this._onDragEnd);
    document.removeEventListener("mousemove", this._onResizeMove);
    document.removeEventListener("mouseup", this._onResizeEnd);
    document.body.style.userSelect = "";
    this._root.remove();
  }

  // ---- 几何 ----
  private applyGeometry(): void {
    this._root.style.left = `${this._block.position.x}px`;
    this._root.style.top = `${this._block.position.y}px`;
    this._root.style.width = `${this._block.size.width}px`;
    // 高度不设固定值,随内容自适应。
  }

  // ---- 任务渲染 ----
  private renderTasks(): void {
    while (this._tasksContainer.firstChild) {
      this._tasksContainer.removeChild(this._tasksContainer.firstChild);
    }
    for (const task of this._block.tasks) {
      this.renderTask(task, this._tasksContainer, 0);
    }
  }

  private renderTask(task: TaskData, container: HTMLElement, depth: number): void {
    const row = document.createElement("div");
    row.className = "tb-task-row";
    row.style.display = "flex";
    row.style.alignItems = "center";
    row.style.gap = "6px";
    row.style.padding = `4px 2px`;
    row.style.paddingLeft = `${depth * 16 + 2}px`;

    // 逾期高亮
    if (isOverdue(task)) {
      row.classList.add("tb-task-overdue");
      row.style.boxShadow = "inset 2px 0 0 var(--text-error)";
    }

    // 优先级色条(高/中,none 不显示)
    const prioMeta = PRIORITY_META[task.priority];
    if (prioMeta.cls) {
      const bar = document.createElement("span");
      bar.className = "tb-prio-bar " + prioMeta.cls;
      bar.style.flexShrink = "0";
      bar.style.width = "4px";
      bar.style.height = "1.2em";
      bar.style.borderRadius = "2px";
      row.appendChild(bar);
    }

    if (task.hasSubtasks) {
      // 硬性要求:父任务无 checkbox,完成状态由子任务决定(只读)。
      const content = this.makeTaskContent(task, "600");
      row.appendChild(content);

      row.appendChild(
        this.makeActionButton("+ 子任务", () => {
          task.subtasks.push(createDefaultTask());
          this._callbacks.onChange(this._block);
          this.update(this._block);
        })
      );
      row.appendChild(this.makeEditButton(task));
      row.appendChild(this.makeDeleteButton(task));
      container.appendChild(row);

      // 缩进的子任务列表
      const subList = document.createElement("div");
      subList.className = "tb-subtask-list";
      container.appendChild(subList);
      for (const sub of task.subtasks) {
        this.renderTask(sub, subList, depth + 1);
      }
    } else if (task.quantity) {
      // 量化任务:不显示普通 checkbox,改用计数按钮显示进度,达标自动完成。
      const content = this.makeTaskContent(task, "400");
      row.appendChild(content);

      row.appendChild(this.makeCountButton(task));
      row.appendChild(this.makeEditButton(task));
      row.appendChild(this.makeDeleteButton(task));
      container.appendChild(row);
    } else {
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.className = "tb-task-checkbox";
      cb.checked = task.completed;
      cb.style.flexShrink = "0";
      cb.addEventListener("change", () => {
        task.completed = cb.checked;
        this._callbacks.onChange(this._block);
        this.update(this._block);
      });
      row.appendChild(cb);

      const content = this.makeTaskContent(task, "400");
      row.appendChild(content);

      row.appendChild(this.makeEditButton(task));
      row.appendChild(this.makeDeleteButton(task));
      container.appendChild(row);
    }
  }

  /**
   * 任务内容列:可编辑文本 + 行内属性徽章(时间跨度/重复/量化进度)。
   * 徽章紧随任务名同一行,而非下方。属性在弹窗中设置后在此处可见。
   */
  private makeTaskContent(task: TaskData, fontWeight: string): HTMLElement {
    const wrapper = document.createElement("div");
    wrapper.className = "tb-task-content";
    wrapper.style.flex = "1 1 auto";
    wrapper.style.display = "flex";
    wrapper.style.flexWrap = "wrap";
    wrapper.style.alignItems = "center";
    wrapper.style.gap = "6px";
    wrapper.style.minWidth = "0";

    const text = this.makeEditableText(task, fontWeight);
    wrapper.appendChild(text);

    // 行内徽章:量化进度、时间跨度、重复(均紧随任务名)
    this.appendInlineBadges(wrapper, task);

    return wrapper;
  }

  /** 把属性徽章按顺序追加到容器(任务名之后,同一行) */
  private appendInlineBadges(container: HTMLElement, task: TaskData): void {
    const q = formatQuantity(task);
    if (q) {
      container.appendChild(
        this.makeBadge(q, quantityMet(task) ? "tb-badge-quant-met" : "tb-badge-quant")
      );
    }
    const hasTs = task.timespan.start || task.timespan.due;
    if (hasTs) {
      const overdue = isOverdue(task);
      container.appendChild(
        this.makeBadge(formatTimespan(task.timespan), overdue ? "tb-badge-overdue" : "tb-badge-ts")
      );
    }
    if (task.repeat.mode !== "none") {
      container.appendChild(this.makeBadge(describeRepeat(task.repeat), "tb-badge-repeat"));
    }
  }

  /** 生成一个小徽章 span */
  private makeBadge(label: string, cls: string): HTMLElement {
    const b = document.createElement("span");
    b.className = "tb-badge " + cls;
    b.textContent = label;
    b.style.padding = "0 6px";
    b.style.borderRadius = "8px";
    b.style.border = "1px solid var(--background-modifier-border)";
    b.style.whiteSpace = "nowrap";
    b.style.fontSize = "var(--font-ui-smaller)";
    if (cls.includes("overdue")) {
      b.style.color = "var(--text-error)";
      b.style.borderColor = "var(--text-error)";
    } else if (cls.includes("quant-met")) {
      b.style.color = "var(--text-success, var(--interactive-accent))";
      b.style.borderColor = "var(--text-success, var(--interactive-accent))";
    }
    return b;
  }

  /** 量化任务的计数按钮:显示当前进度,点击 +1,达标后变完成态 */
  private makeCountButton(task: TaskData): HTMLButtonElement {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "tb-count-btn";
    const q = task.quantity!;
    btn.textContent = `+1 (${q.current}/${q.target})`;
    btn.style.flexShrink = "0";
    btn.style.cursor = "pointer";
    btn.style.padding = "0 6px";
    btn.style.fontSize = "var(--font-ui-smaller)";
    btn.disabled = quantityMet(task);
    if (btn.disabled) {
      btn.style.opacity = "0.6";
      btn.style.cursor = "default";
    }
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      incrementQuantity(task);
      this._callbacks.onChange(this._block);
      this.update(this._block);
    });
    return btn;
  }

  private makeEditButton(task: TaskData): HTMLButtonElement {
    return this.makeActionButton("⚙", () => {
      this._callbacks.onEditTask(task, this._block);
    });
  }

  private makeDeleteButton(task: TaskData): HTMLButtonElement {
    const btn = this.makeActionButton("✕", () => {
      this._callbacks.onDeleteTask(task, this._block);
    });
    btn.title = "删除任务";
    return btn;
  }

  /**
   * 构建一个可编辑的任务文本元素(contenteditable)。
   * 失焦或回车时把内容回写到 task.text 并通知宿主持久化。
   * 编辑中不触发 update 重建,避免打断输入。
   */
  private makeEditableText(task: TaskData, fontWeight: string): HTMLSpanElement {
    const text = document.createElement("span");
    text.className = "tb-task-text";
    text.textContent = task.text;
    text.setAttribute("contenteditable", "true");
    text.setAttribute("spellcheck", "false");
    text.style.flex = "1 1 auto";
    text.style.fontWeight = fontWeight;
    text.style.cursor = "text";
    text.style.outline = "none";
    text.style.minWidth = "20px";
    text.style.wordBreak = "break-word";

    const commit = (): void => {
      const next = text.textContent ?? "";
      if (next !== task.text) {
        task.text = next;
        this._callbacks.onChange(this._block);
      }
    };
    text.addEventListener("blur", commit);
    text.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        text.blur();
      }
    });
    return text;
  }

  private makeActionButton(label: string, onClick: () => void): HTMLButtonElement {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "tb-task-action";
    btn.textContent = label;
    btn.style.flexShrink = "0";
    btn.style.cursor = "pointer";
    btn.style.padding = "0 4px";
    // 阻止冒泡,避免触发宿主(view)层级的点击处理或拖拽。
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      onClick();
    });
    return btn;
  }
}
