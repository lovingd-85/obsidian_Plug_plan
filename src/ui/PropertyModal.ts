import { App, Modal, Setting } from "obsidian";
import { Priority, RepeatMode, TaskData } from "../types";

/** ISO 字符串 → "YYYY-MM-DD"(date input 所需值),无则空串 */
function isoToDate(iso: string | null): string {
  if (!iso) return "";
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(iso);
  return m ? m[1] : "";
}

/** ISO 字符串 → "HH:mm"(time input 所需值),无时间部分则空串 */
function isoToTime(iso: string | null): string {
  if (!iso) return "";
  const m = /[ T](\d{2}:\d{2})/.exec(iso);
  return m ? m[1] : "";
}

/** date + time → ISO;无 date 则 null */
function combineDateAndTime(date: string, time: string): string | null {
  const d = date.trim();
  if (!d) return null;
  const t = time.trim();
  return t ? `${d}T${t}` : d;
}

const WEEKDAY_DEFS: { code: number; label: string }[] = [
  { code: 1, label: "周一" },
  { code: 2, label: "周二" },
  { code: 3, label: "周三" },
  { code: 4, label: "周四" },
  { code: 5, label: "周五" },
  { code: 6, label: "周六" },
  { code: 0, label: "周日" },
];

const REPEAT_MODES: { value: RepeatMode; label: string }[] = [
  { value: "none", label: "不重复" },
  { value: "daily", label: "每天" },
  { value: "weekly", label: "每周" },
  { value: "monthly", label: "每月" },
  { value: "custom", label: "自定义" },
];

const PRIORITIES: { value: Priority; label: string }[] = [
  { value: "none", label: "无" },
  { value: "low", label: "低" },
  { value: "medium", label: "中" },
  { value: "high", label: "高" },
];

/**
 * 编辑任务属性弹窗。
 * 内部维护深拷贝 this._task,任何控件改动即(防抖)实时回调 onSave(深拷贝);
 * 用户改完直接关闭弹窗(✕ / Esc)即可,无保存按钮。
 *
 * 界面分组(每节一个标题 + 紧凑控件行,标签与控件同行):
 *  ① 计划  —— 重要级别 / 时间跨度(起始·截止)
 *  ② 重复  —— 模式 / (custom) 星期 / 间隔
 *  ③ 进度  —— 量化计数(目标值·当前计数) / 子任务
 */
export class PropertyModal extends Modal {
  private _task: TaskData;
  private readonly _onSave: (task: TaskData) => void;
  private _saveTimer: number | null = null;

  constructor(app: App, task: TaskData, onSave: (task: TaskData) => void) {
    super(app);
    this._onSave = onSave;
    this._task = JSON.parse(JSON.stringify(task));
  }

  onOpen(): void {
    this.titleEl.setText("任务属性");
    this.contentEl.addClass("tb-prop-modal");

    this._renderPlanSection();
    this._renderRepeatSection();
    this._renderProgressSection();
  }

  onClose(): void {
    this._flushSave();
    this.contentEl.empty();
  }

  /** 防抖实时保存:50ms 内多次改动合并为一次 onSave。 */
  private _scheduleSave(): void {
    if (this._saveTimer !== null) {
      window.clearTimeout(this._saveTimer);
    }
    this._saveTimer = window.setTimeout(() => {
      this._saveTimer = null;
      this._onSave(JSON.parse(JSON.stringify(this._task)));
    }, 50);
  }

  private _flushSave(): void {
    if (this._saveTimer !== null) {
      window.clearTimeout(this._saveTimer);
      this._saveTimer = null;
      this._onSave(JSON.parse(JSON.stringify(this._task)));
    }
  }

  /** 章节标题 */
  private _heading(text: string): void {
    new Setting(this.contentEl).setName(text).setHeading();
  }

  // ===== ① 计划 =====
  private _renderPlanSection(): void {
    this._heading("计划");

    // 重要级别
    new Setting(this.contentEl)
      .setName("重要级别")
      .addDropdown((dd) => {
        for (const p of PRIORITIES) dd.addOption(p.value, p.label);
        dd.setValue(this._task.priority);
        dd.onChange((value) => {
          this._task.priority = value as Priority;
          this._scheduleSave();
        });
      });

    // 起始时间:标签 + 日期 + 时间 同行
    new Setting(this.contentEl).setName("起始").then((s) => {
      this._mountDateTime(
        s,
        "tb-start-date",
        "tb-start-time",
        isoToDate(this._task.timespan.start),
        isoToTime(this._task.timespan.start),
        (date, time) => {
          this._task.timespan.start = combineDateAndTime(date, time);
          this._scheduleSave();
        }
      );
    });

    // 截止时间
    new Setting(this.contentEl).setName("截止").then((s) => {
      this._mountDateTime(
        s,
        "tb-due-date",
        "tb-due-time",
        isoToDate(this._task.timespan.due),
        isoToTime(this._task.timespan.due),
        (date, time) => {
          this._task.timespan.due = combineDateAndTime(date, time);
          this._scheduleSave();
        }
      );
    });
  }

  /** 把 date+time input 挂到指定 Setting 的控件区 */
  private _mountDateTime(
    setting: Setting,
    dateCls: string,
    timeCls: string,
    dateValue: string,
    timeValue: string,
    onChange: (date: string, time: string) => void
  ): void {
    const dateInput = document.createElement("input");
    dateInput.type = "date";
    dateInput.className = dateCls;
    dateInput.value = dateValue;

    const timeInput = document.createElement("input");
    timeInput.type = "time";
    timeInput.className = timeCls;
    timeInput.value = timeValue;

    const fire = (): void => onChange(dateInput.value, timeInput.value);
    dateInput.addEventListener("change", fire);
    timeInput.addEventListener("change", fire);

    setting.controlEl.append(dateInput, timeInput);
  }

  // ===== ② 重复 =====
  private _renderRepeatSection(): void {
    this._heading("重复");

    const customContainer = this.contentEl.createDiv({ cls: "tb-repeat-custom" });
    customContainer.style.display =
      this._task.repeat.mode === "custom" ? "" : "none";

    new Setting(this.contentEl).setName("重复模式").addDropdown((dd) => {
      for (const m of REPEAT_MODES) dd.addOption(m.value, m.label);
      dd.setValue(this._task.repeat.mode);
      dd.onChange((value) => {
        const mode = value as RepeatMode;
        this._task.repeat.mode = mode;
        this._task.repeat.weekdays = [];
        if (mode !== "custom") this._task.repeat.interval = 1;
        customContainer.empty();
        if (mode === "custom") this._renderCustomRepeat(customContainer);
        customContainer.style.display = mode === "custom" ? "" : "none";
        this._scheduleSave();
      });
    });

    if (this._task.repeat.mode === "custom") {
      this._renderCustomRepeat(customContainer);
    }
  }

  private _renderCustomRepeat(container: HTMLElement): void {
    for (const def of WEEKDAY_DEFS) {
      new Setting(container).setName(def.label).addToggle((tg) => {
        tg.setValue(this._task.repeat.weekdays.includes(def.code));
        tg.onChange((on) => {
          const arr = this._task.repeat.weekdays;
          const idx = arr.indexOf(def.code);
          if (on && idx === -1) arr.push(def.code);
          else if (!on && idx !== -1) arr.splice(idx, 1);
          this._scheduleSave();
        });
      });
    }

    new Setting(container).setName("间隔(每 N 周期)").addText((text) => {
      text.inputEl.type = "number";
      text.inputEl.min = "1";
      text.setValue(String(this._task.repeat.interval));
      text.onChange((value) => {
        const n = Number(value);
        if (!Number.isFinite(n) || n < 1) {
          this._task.repeat.interval = 1;
        } else {
          this._task.repeat.interval = Math.floor(n);
        }
        this._scheduleSave();
      });
    });
  }

  // ===== ③ 进度(量化 + 子任务) =====
  private _renderProgressSection(): void {
    this._heading("进度");

    // 量化计数开关
    const quantSetting = new Setting(this.contentEl).setName("量化计数");
    const updateQuantDesc = (on: boolean): void => {
      quantSetting.setDesc(
        on ? "达到目标值自动完成" : "普通任务,手动勾选完成"
      );
    };
    const inputsContainer = this.contentEl.createDiv({ cls: "tb-quant-inputs" });

    const renderInputs = (): void => {
      inputsContainer.empty();
      const quant = this._task.quantity;
      if (!quant) return;

      new Setting(inputsContainer).setName("目标值").addText((text) => {
        text.inputEl.type = "number";
        text.inputEl.min = "1";
        text.setValue(String(quant.target));
        text.onChange((value) => {
          const n = Math.floor(Number(value));
          if (Number.isFinite(n) && n >= 1) {
            quant.target = n;
            if (quant.current > n) quant.current = n;
            this._scheduleSave();
          }
        });
      });

      new Setting(inputsContainer).setName("当前计数").addText((text) => {
        text.inputEl.type = "number";
        text.inputEl.min = "0";
        text.setValue(String(quant.current));
        text.onChange((value) => {
          const n = Math.floor(Number(value));
          if (Number.isFinite(n) && n >= 0) {
            quant.current = Math.min(n, quant.target);
            this._scheduleSave();
          }
        });
      });
    };

    quantSetting.addToggle((tg) => {
      tg.setValue(this._task.quantity !== null);
      updateQuantDesc(this._task.quantity !== null);
      tg.onChange((value) => {
        this._task.quantity = value ? { target: 1, current: 0 } : null;
        updateQuantDesc(value);
        renderInputs();
        this._scheduleSave();
      });
    });
    renderInputs();

    // 子任务开关
    const subSetting = new Setting(this.contentEl).setName("子任务");
    const updateSubDesc = (on: boolean): void => {
      subSetting.setDesc(
        on ? "主任务复选框隐藏,由子任务决定完成" : "主任务独立完成"
      );
    };
    subSetting.addToggle((tg) => {
      tg.setValue(this._task.hasSubtasks);
      updateSubDesc(this._task.hasSubtasks);
      tg.onChange((value) => {
        this._task.hasSubtasks = value;
        updateSubDesc(value);
        this._scheduleSave();
      });
    });
  }
}
