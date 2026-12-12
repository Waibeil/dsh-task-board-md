# dsh-task-board-md

**[English](#english) · [中文](#中文)**

A small task-board panel for [DeepSeek Harness](https://github.com/deepseek-ai) (DSH) that renders a plain Markdown task file (`PM/state/TASKS.md`) as a four-quadrant board, with a project sidebar and a second-level view for each project.

A personal experiment, extracted from a private workspace. It works well for our own layout, but the parsing rules are opinionated and the code has not been battle-tested across different setups. Issues and corrections are very welcome — we are still learning.

- Read-only: the panel never writes to the task file and never calls a model.
- Zero build step: plain `client.js` / `index.js`, loaded by DSH as a client plugin.
- Data path is configurable through the host route; defaults follow the `PM/state/TASKS.md` layout.

## Install

```bash
dsh plugin add dsh-task-board-md
# or: node tools/plugin-toggle.mjs enable <plugin-id>
```

Then open the sidebar entry **看板 / Board**.

## What it renders

- Four normal quadrants (`紧急且重要` / `紧急但不重要` / `不紧急但重要` / `不紧急不重要`) plus special sections (`已完成`, `持续项`).
- Cards show a project badge parsed from a leading `[Pxx 简称]` tag.
- **Projects panel**: one row per project, with its task IDs listed inline.
- **Project page**: click a project to open a modal listing its tasks (ID / state / title).
- **Task detail**: click a task ID to preview the original Markdown line.
- **Tidy completed**: moves rows whose state contains 已完成 into the 已完成 section, after backing the file up to `TASKS.md.bak-<timestamp>`; the board also displays those rows there without writing anything.

## Layout contract (as used here)

```md
## 紧急且重要

| # | 任务标题 | 任务详情 | 状态 |
|---|---|---|---|
| **T001** | example | [P01 治理] detail | 处理中 |
```

The parser is deliberately forgiving but expects `|`-separated rows and one task per row.

## Status

Early. The project page is new (2026-12). Known gaps: no search, no drag-and-drop, no custom section mapping. Use it as a starting point rather than a finished product.

## License

MIT — see [LICENSE](LICENSE).

---

## 中文

给 [DeepSeek Harness](https://github.com/deepseek-ai)（DSH）用的一个小看板：把纯 Markdown 的任务文件（`PM/state/TASKS.md`）渲染成四象限看板，右侧带项目栏，项目可以点开二级页看关联任务。

**个人实验**，从私有工作区里抽出来的。它对我们自己的表格结构很好用，但解析规则比较宽、也比较“有主见”，没在别的环境大量验证过。欢迎提 issue 指正——我们还在摸索。

- **只读**：不写任务文件、不调模型；
- **零构建**：就是 `client.js` / `index.js`，DSH 按客户端插件加载；
- 数据路由可配，默认对齐 `PM/state/TASKS.md` 的结构。

### 能看到什么

- 四个普通象限 + 特殊区（已完成 / 持续项）；
- 卡片带项目徽标（行首 `[Pxx 简称]`）；
- **项目栏**：一行一个项目，直接列出任务编号；
- **项目二级页**：点项目弹出该项目的任务列表（编号 / 状态 / 标题）；
- **任务详情**：点编号预览 TASKS.md 原始行。
- **整理已完成**：把四个象限里状态含「已完成」的行搬进「已完成」区；写入前自动备份 `TASKS.md.bak-<时间戳>`，失败不动原文件。看板本身也会把这些行显示在「已完成」区（只影响显示，不写盘）。

## 状态

早期版本，项目二级页是 2026-12 新加的。已知缺口：没有搜索、不能拖拽、区名不能自定义。先当起点用，别当成品。
