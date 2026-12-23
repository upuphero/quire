# Quire（书帖）

简体中文 | [English](./README.en.md)

一个本地优先的长篇小说桌面写作工具，用 Tauri v2 + React 写的小体量客户端（安装包 3 MB 左右）。

做它的初衷很简单：写长篇的时候想要一个像样点的桌面编辑器，所有稿子都以普通 Markdown 和 YAML 存在自己电脑里，用 Git 做备份和跨设备同步；平时纯手写，需要时可以把外部 AI 工具（Antigravity、DSH、Cursor、Claude Code 等）开在旁边帮忙审稿或起草，但不内置 API Key，也不允许 AI 直接改正式正文。

## 主要功能

- **纯文本存储**：正文、大纲、人物卡、世界观、伏笔和状态快照全是普通文件，不用 Quire 也能用 Obsidian 或 VS Code 接着写。
- **防丢稿保存**：写入前校验 SHA-256 哈希，先写临时文件再原子替换；中文输入法打字过程中不会触发自动保存或刷新打断。
- **中英文排版与导出**：支持中英文视图切换、汉字/词数与网文平台口径双字数统计，顶部点一下就能复制带两格全角空格缩进的纯文本去发书。
- **收件箱与逐段对比**：AI 写的初稿、润色稿、批注、蓝图和状态补丁都放在 `proposals/` 里。改稿支持按段落勾选采纳或保留原文，段落里会标出具体改了哪几个字；命中自定禁用词表会标黄，划选新套话也能直接加进黑名单。
- **蓝图、伏笔与人物时间轴**：写作时右侧可以对照蓝图节拍、看快到期的伏笔、点批注里的原句直接跳到正文对应位置。故事圣经里能直接编辑人物卡、世界观、分卷摘要和文风，还能按章节顺序查看每个人物的状态和随身物品变化（如果调换章节顺序导致“还没拿到就先丢了”，会标红提醒）。
- **章节调序与 Git 存档**：左侧直接拖拽调整章节顺序，磁盘文件名（如 `c001.md`）不会跟着改名，删章默认软归档不删文件；底栏可以看 Git 状态，顺手打本地存档点或执行 `git pull --ff-only && git push`。

## 下载

安装包都在 [Releases](https://github.com/upuphero/quire/releases/latest) 里：

- **Windows 安装版**：下载 `Quire_*_x64-setup.exe`（或 `.msi`）双击安装。以后升级直接覆盖安装，小说和设置不会丢。
- **Windows 绿色版**：下载 `Quire_*_x64-portable.zip`，解压后直接运行里面的 `Quire.exe`。
- **macOS (Apple Silicon)**：下载 `Quire_*_aarch64.dmg`，把 `Quire.app` 拖进「应用程序」。没有买苹果开发者证书，第一次打开前需要在终端执行一次：
  ```bash
  xattr -cr /Applications/Quire.app
  ```

`v0.1.1` 及之后的版本启动时会顺便查一下 GitHub 有没有新版本，有更新会在底栏提示，也可以在右下角设置里手动检查。

## 怎么用

1. 打开 Quire，选一个已有的小说文件夹（里面有 `novel.config.yaml`），或者选个空文件夹让它帮你初始化一套目录。
2. 平时直接在写作台码字就行，停笔会自动保存。
3. 需要 AI 帮忙时，在右边抽屉切到「AI 桥接」，点一下复制对应的任务指令，粘到外部 AI 工具里跑。AI 把结果写进 `proposals/` 后，切到左侧「收件箱」逐段审阅合并。

## 小说目录长什么样

软件代码和小说稿子是分开的，建议把你的小说目录单独放进一个 GitHub 私有仓库：

```text
my-novel/
├── novel.config.yaml       # 书名、章节排序、归档章节、导出缩进设置
├── chapters/               # 正式正文 (.md)，建议用 Hook 禁止 AI 直接改这里
├── blueprints/             # 分章蓝图 (.yaml)
├── characters/             # 人物卡 (.md)
├── worldbuilding/          # 世界观设定 (.md)
├── style/
│   ├── guide.md            # 文风说明与样章
│   └── banned-phrases.yaml # 禁用词表
├── state/
│   ├── foreshadowing.yaml  # 伏笔表
│   ├── arc_summaries.md    # 分卷摘要
│   └── snapshots/          # 每章一份状态快照 (c001.yaml)
└── proposals/              # AI 输出区
    └── archive/            # 已采纳或拒绝的历史提案
```

## 本地开发

需要 Node.js 22+、pnpm 9+、Rust 1.91+（Windows 需要 MSVC C++ Build Tools，macOS 需要 Xcode Command Line Tools）。

```bash
pnpm install
pnpm typecheck
pnpm test
cargo test --manifest-path src-tauri/Cargo.toml

# 启动本地开发窗口
pnpm tauri dev

# 本地打包
pnpm tauri build
```
