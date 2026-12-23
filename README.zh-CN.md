<div align="center">

# Quire · 书帖

**本地优先、纯文本驱动的长篇小说原生桌面创作工作台**

[English](./README.md) | 简体中文

[![Release](https://img.shields.io/github/v/release/upuphero/quire?style=flat-square)](https://github.com/upuphero/quire/releases/latest)
[![CI](https://img.shields.io/github/actions/workflow/status/upuphero/quire/ci.yml?style=flat-square&label=CI)](https://github.com/upuphero/quire/actions/workflows/ci.yml)

</div>

---

**Quire（书帖）** 是一款基于 **Tauri v2 + React** 构建的轻量跨平台桌面小说创作工具（安装包仅约 3 MB），专为 10 万～200 万字级长篇连载设计。

它**没有私有数据库，不内置 API Key，拒绝平台锁死**——整部小说就是一个干净的 **Markdown + YAML + Git** 本地文件夹。你可以零干扰纯手写，也可以与外部 AI 工具（如 Antigravity、DeepSeek Harness、Cursor、Claude Code 等）并排打开同一目录协作，同时确保 AI 永远无法私自改动你的正式正文。

---

## 核心特色

- **纯文本真相源，永不锁死**：正文、大纲蓝图、人物卡、世界观、伏笔表全部是标准 Markdown / YAML。离开 Quire，随时用 Obsidian、VS Code 或记事本直接打开读写。
- **不存 API Key，零风险并排协作**：不内置反代和中转网关，直接复用你电脑上现有的外部 AI 工具，与 Quire 左右分屏协作。
- **防毁稿编辑器与中英双语适配**：
  - 专为小说定制的受限 Markdown 编辑器：中文输入法（IME）防打断保护、标点零转义（`——`、`……`、`“”` 及 `1. ` / `- ` 开头对话原样保存）、SHA-256 乐观锁与原子写盘。
  - 支持 `ZH / EN` 一键切换排版、双口径精准字数统计（核心字词数 + 对齐网文平台的含标点非空总字符数），以及一键**【复制发布稿】**（自动补齐两个全角空格首行缩进）。
- **清样收件箱与两层 Diff 审校**：
  - 外部 AI 的初稿、润色稿、挑刺批注、蓝图和状态补丁统一落入 `proposals/`，Quire 毫秒级监听并亮起红点。
  - 审校改稿支持**外层按段落块勾选采纳/保留 + 块内字符级精确红删绿增**，自动检测陈旧基准（`base_sha256`）与非空初稿防误覆写；命中“AI 腔”套话自动标黄波浪线，鼠标划选新套话即可一键拉黑。
  - 审稿批注支持点击 `> 原文摘录` 直接在编辑器中定位高亮对应段落。
- **故事圣经与单人物纵向时间轴**：
  - 按当前卷章顺序自动推算每位角色在每章的位置、状态、目标变化与随身物品（绿增 / 红删）；调序导致“先丢后拿”时自动标红提示时间线冲突。
  - 内置伏笔看板（按数组索引差精准提醒临近到期伏笔）、人物卡、世界观、分卷滚动摘要与文风/禁用词管理。
- **内置 Git 安全存档与双端同步**：底栏实时显示 Git 状态，支持一键创建本地存档点（Checkpoint）与安全快进同步（`git pull --ff-only && git push`，带 30 秒超时与分叉无损中止保护）。

---

## 下载与安装

前往 [**GitHub Releases**](https://github.com/upuphero/quire/releases/latest) 下载最新版本：

| 平台 | 文件 | 使用说明 |
| :--- | :--- | :--- |
| **Windows（安装版）** | `Quire_*_x64-setup.exe` *（推荐）* 或 `.msi` | 双击安装即可，后续新版直接覆盖安装，小说与配置全保留。 |
| **Windows（绿色免安装）** | `Quire_*_x64-portable.zip` | 解压后直接双击 `Quire.exe` 即可运行，无需安装。 |
| **macOS（Apple Silicon）** | `Quire_*_aarch64.dmg` | 拖入「应用程序」后，首次打开前在终端执行一次：<br>`xattr -cr /Applications/Quire.app` |

> **自动检查更新**：从 `v0.1.1` 起，启动时会自动静默检查 GitHub Releases，有新版时会在启动页和底栏亮起 **「发现新版本 · 前往下载」** 提醒，也可在右下角设置弹窗手动点击【检查更新】。

---

## 三步快速上手

1. **打开或新建小说目录**
   - 双击打开 Quire，点击 **「打开已有小说目录」**（包含 `novel.config.yaml` 的文件夹），或点 **「初始化新小说目录」** 一键在空文件夹生成标准模板。
2. **沉浸手写与管理章节**
   - 左栏支持新建章节、拖拽调整章节顺序（磁盘文件名如 `c001.md` 永不改名，界面章号自动重算）与软归档（不删文件，随时恢复）。
   - 写完可点顶栏 **【复制发布稿】** 直接粘贴到起点、晋江、番茄等平台；底栏可随时点 **【本地存档】** 或 **【安全同步】**。
3. **配合外部 AI 引擎审稿与起草（可选）**
   - 打开右侧抽屉 → **AI 桥接**，点击 *规划蓝图 / 起草本章 / 逻辑挑刺 / 文笔润色 / 定稿同步* 一键复制拼好路径和哈希的指令，切到外部 AI 粘贴执行。
   - AI 写完进入 `proposals/` 后，切到左栏 **收件箱** 逐段对比、勾选采纳并自动归档。

---

## 小说数据目录结构

小说手稿目录与 Quire 软件代码完全分离（建议把你的小说目录单独托管在 GitHub **Private 私有仓**）：

```text
my-novel/
├── novel.config.yaml      # 书名、动态章节顺序、软归档列表与导出缩进偏好
├── chapters/              # 正式正文（.md，建议通过 Hook 对 AI 设为只读）
├── blueprints/            # 分章蓝图：本章目标、剧情节拍与章末钩子（.yaml）
├── characters/            # 人物卡（.md + YAML Frontmatter 初始状态与物品）
├── worldbuilding/         # 世界观、势力与地理设定（.md）
├── style/
│   ├── guide.md           # 叙事规范与作者文风样章
│   └── banned-phrases.yaml # AI 腔禁用套话黑名单（审校自动高亮）
├── state/
│   ├── foreshadowing.yaml # 全局伏笔追踪表
│   ├── arc_summaries.md   # 分卷/阶段剧情滚动摘要
│   └── snapshots/         # 分章状态快照（c001.yaml，一章一文件，Git 零冲突）
└── proposals/             # AI 提案清样区（初稿/改稿/批注/蓝图/状态补丁）
    └── archive/           # 已采纳或已拒绝的历史提案归档
```

---

## 本地开发与测试

**环境要求**：Node.js 22+、pnpm 9+、Rust stable（`1.91+`）及 Tauri 系统编译依赖（Windows 需 MSVC C++ 生成工具；macOS 需 Xcode Command Line Tools）。

```bash
# 安装前端依赖
pnpm install

# 前端类型检查与单元测试
pnpm typecheck
pnpm test

# Rust 微内核单元测试
cargo test --manifest-path src-tauri/Cargo.toml

# 启动桌面端开发预览
pnpm tauri dev

# 打包当前平台安装包
pnpm tauri build
```
