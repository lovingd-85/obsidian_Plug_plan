import { Plugin, WorkspaceLeaf } from "obsidian";
import { BoardStorage } from "./storage/storage";
import { TaskBoardView, VIEW_TYPE_TASK_BOARD } from "./view/TaskBoardView";

export default class TaskBoardPlugin extends Plugin {
  storage!: BoardStorage;

  async onload() {
    this.storage = new BoardStorage(this);

    this.registerView(
      VIEW_TYPE_TASK_BOARD,
      (leaf) => new TaskBoardView(leaf, this)
    );

    this.addCommand({
      id: "open-task-board",
      name: "打开任务管理看板",
      callback: () => this.activateView(),
    });

    this.addRibbonIcon("list-checks", "任务管理看板", () =>
      this.activateView()
    );
  }

  async onunload() {
    // 视图由 Obsidian 自动清理
  }

  async activateView() {
    const { workspace } = this.app;
    let leaf: WorkspaceLeaf | null = null;
    const existing = workspace.getLeavesOfType(VIEW_TYPE_TASK_BOARD);
    if (existing.length > 0) {
      leaf = existing[0];
    } else {
      leaf = workspace.getLeaf("tab");
      await leaf.setViewState({ type: VIEW_TYPE_TASK_BOARD, active: true });
    }
    workspace.revealLeaf(leaf);
  }
}
