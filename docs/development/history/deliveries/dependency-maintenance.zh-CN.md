# 验收与构建工具依赖维护

[English](dependency-maintenance.md) | **简体中文**

本次 2026-12-23 的 CI 维护交付更新可选验收依赖，并将根目录构建工具迁移至 tar 8。本次交付不创建产品版本、标签、Release 或 npm 发布。

## 变更

| 领域 | 结果 |
| --- | --- |
| 验收依赖 | `tools/acceptance/package-lock.json` 中更新 `hono` 4.13.18 → 4.13.28（[#345](https://github.com/fbincon/claude-code-statusline/pull/345)）与 `cross-spawn` 7.0.6 → 7.1.2（[#336](https://github.com/fbincon/claude-code-statusline/pull/336)）；registry 完整性一致，依赖清单未变。 |
| 验收生命周期脚本审查 | `cross-spawn` 7.1.2 声明 `prepare: husky`；从 registry 安装依赖不会执行 `prepare`，且仓库验收依赖安装使用 `--ignore-scripts`。 |
| 构建 tar 依赖 | 根目录开发依赖 `tar` 7.5.22 → 8.0.2（[#334](https://github.com/fbincon/claude-code-statusline/pull/334)）；lockfile 移除其五个传递依赖并声明 Node `>=22`，由固定的 Node 24.21.0 工具链支持。 |
| 构建工具迁移 | `tools/build` 及其测试改用 `createSync`、`listSync` 与 `ReadEntrySync.bytes()`，替换 tar 7 的 `sync: true` 选项、`tar.c`／`tar.t` 别名及流式条目处理器。 |
| 范围 | 未改产品运行时、内置依赖、公开接口或存储格式；未改 Dependabot 配置。 |

## 源码身份

- 任务前基线：`1ee5d40f`。
- 验收依赖更新分别合并为 `fc287c9f`（#345）和 `05587246`（#336）。
- tar 8 迁移提交 `3de705a5` 位于 PR #334；交付记录提交、最终 head 及本地产物／回执摘要记录于 PR #334 评论。

## 验证与限制

| 检查 | 实际结果 |
| --- | --- |
| Registry 完整性（`hono` 4.13.28、`cross-spawn` 7.1.2） | 两项 sha512 摘要均与更新后的 lockfile 一致。 |
| `npm ci --ignore-scripts --no-audit --no-fund --dry-run`（两份验收 lockfile） | 通过；各解析 105 个软件包。 |
| `npm ci --ignore-scripts --no-audit --no-fund`（根目录 tar 8 lockfile） | 通过；安装 15 个软件包。 |
| `npm run build` | 通过。 |
| `node --test dist/typescript/tools/build/test/*.test.js dist/typescript/tools/benchmarks/test/installed.test.js dist/typescript/tools/acceptance/test/short-history.test.js` | 41 项通过，0 项失败。 |
| #345 与 #336 的 `npm run ci:plan` 及 `npm run ci:check --task linux` | `acceptance` 与 `actions` 均通过；结果记录于 PR 评论。 |
| #334 的 `npm run ci:plan --compare` 及 `npm run ci:check --task linux` | 路线为 `maintenance`；包比较 `equivalent: true`，无成员变化；`acceptance`、`actions`、`benchmarks`、`build`、`docs`、`generation` 与 `packaging` 检查均通过。 |
| `npm run docs:check` | 7,995 个本地链接，0 错误 |
| `git diff --check` | 通过。 |

仅运行了本地 Linux 检查；未调度 Windows 与 macOS 计划任务。未执行产品、安装、官方宿主、终端、物理或付费验收。issue #96 的六个既有缺口仍未验证。未修改冻结记录与 Python 归档。
