# 会话确认期间的子代理行稳定性

[English](subagent-row-confirmation.md) | **简体中文**

本次 2026-11-30 的功能交付修复 issue #319 合并后终端复查发现的会话确认竞态。交付沿用现有产品版本，不创建标签、Release 或 npm 发布。[Issue #319](https://github.com/fbincon/claude-code-statusline/issues/319)

## 变更

| 领域 | 结果 |
| --- | --- |
| Mod 确认 | 安装锁忙时可延后签发确认票据。返回不带票据的批次前，重新核对路由、会话和配置，再提供已核验的自定义正文及隐藏回答。 |
| 路由和归属 | 为各平台的排他锁争用提供明确错误类型。批次继续校验安装归属、当前会话、已审核的输入及恢复日志。接管归属明确的 legacy 回调仍需要成功确认会话。 |

## 源码身份

- 前序工作包括 [#321](https://github.com/fbincon/claude-code-statusline/pull/321) 和 [#322](https://github.com/fbincon/claude-code-statusline/pull/322) 的刷新与可见名额、[#323](https://github.com/fbincon/claude-code-statusline/pull/323) 和 [#324](https://github.com/fbincon/claude-code-statusline/pull/324) 的配置与外观，以及 [#325](https://github.com/fbincon/claude-code-statusline/pull/325) 和 [#326](https://github.com/fbincon/claude-code-statusline/pull/326) 的来源、性能与包恢复。前序提交与验证见[原交付记录](subagent-row-stability.zh-CN.md)。
- #326 受审 head `5305ea624a95a79ba90fd55c688a665e8e138ff6` 与合并提交 `3d5564efa3b61df3a177bf6507bdb6cb3613bb9c` 均对应源码树 `c03f81ceef6f8ab12ee65afd7dd12e2c6471458f`。受审工程包和托管包 SHA-256 依次为 `6e7a8f8f1f298be0a17b61669a183f76fab95c8c8d91168beac241f6152b6e5e` 和 `d7c92a34d83b8714484f929af619986ffc6bc8fb643e14432fa9ff5c340e8359`，两者源码归档 SHA-256 同为 `ea4440e6669efd498bd1a7dfac2fb4a38cab24a2169e55bde7b8cd9e7934aa1e`。[PR #326](https://github.com/fbincon/claude-code-statusline/pull/326) · [GitHub 合并提交](https://github.com/fbincon/claude-code-statusline/commit/3d5564efa3b61df3a177bf6507bdb6cb3613bb9c)
- 本次基线为该合并提交，两次独立构建生成同一工程包，SHA-256 为 `12b84335746728c15881a6cbe94d70cd7d281159d3b3b691fcaa00cba04086dd`，源码归档 SHA-256 为 `5a6f85069b04f358be878311e1f0e7bce05394af65a120598a0a34c9b84ccaa8`。实现提交为 `2cafbb150f8bc076b3d2ac76cbf9f96e260fbcda`。最终受审提交、实装包、主线合并与镜像核验见 issue #319 的后续修复 PR。

## 验证与限制

| 检查 | 实际结果 |
| --- | --- |
| #326 主线打包和集成 | 差异检查及构建通过。原受审工程包和主线重构工程包各通过七项集成冒烟。主线自动触发的两项 CodeQL 作业通过。[CodeQL](https://github.com/fbincon/claude-code-statusline/actions/runs/46281521357) |
| #326 主线 2.1.332 终端失败 | 限额一的慢刷新首轮先显示一行自定义，288 ms 后切为五条原生行。六个静稳画面一直显示五条原生行，持续到自定义首绘后 5.281 秒。第 5.702 秒恢复一条自定义行。独立 tmux 重放与九个取样边界均吻合。自然负荷、慢批及批中 token 更新通过，限额一重测也通过。原失败保留为间歇性故障证据，ANSI SHA-256 为 `5c833a58f94984acf683a398b07ac05507cd7aacecf01af0f5f9d6d2576bd55c`。2.1.324 单独复验显示两条原生行。 |
| 实装锁重叠 | 独立进程持有安装锁，主线实装包使用同一获授权布局。首批返回一个自定义正文和一个隐藏回答。重叠批次返回协议 `pass`，释放锁后会话确认恢复 Mod 回答。实装失败日志 SHA-256 为 `dfd7904de8802b95a88c64105ba3b6e24613868029223d49d3407af10acac097`。定向测试用独立进程占用锁，分别验证 Mod 和 standby 下的首次票据与已有票据，并验证路由或已审核输入变化时仍返回 `pass`。 |
| 后续候选验收 | 实现提交通过全部 42 项 CLI 和平台定向测试。修复前有五项锁争用回归失败。中间提交 `a048f818` 上，迟到停用的回归依然失败。两条锁路径均复核无票据时的路由与输入后通过。受审与合并包的精确收据见后续 PR。 |

`95e74952cc4eed682e3f6cb18383b0b0238c03de` 首次实装配置与迁移矩阵通过 31/32 项，工程包 SHA-256 为 `eb1728661360520c40e2a2585b2945e83ff2cd31390773234ea63ed2e05dd554`。CLI 首次配置 Mod 的失败捕获实际显示两条青色 `General Purpose` 名称，会话已验证。宿主用光标跳过一个词间空格，原判定丢掉该默认色单元格。原判定在三个截点分别识别零、一、一条自定义行，修正后均为两条，与独立 tmux 重放一致。原生、混排和第三方行仍可区分。同包用原判定重试该项也通过。仅变更验收工具的提交 `459d226bb31179d81d91483a73698f3d70a36e6a` 通过五项定向源码测试。原收据 SHA-256 为 `eb3282a6953c2bd57121df51f2c0c941479d9b8f869641e47f7005206f3c62c6`。

### 前序付费终端

两场 2.1.332 均使用五个真实后台代理，在完整自定义首绘后观察 25 秒并跨五次实际刷新。热态闪回、混排和活动行消失均为零。

| 受审工程包源码 | 终端与用量 |
| --- | --- |
| `0ce38e6da78f1fd819fb9666264f5790fb21f767`，包 SHA-256 `0afa3a1815a8867eb6018c7544561b461878f8348d0601096ebc523eb37be256` | 49 个 ANSI 重放截点。29 次尝试中有 28 次完整用量，估算 USD 0.0285645。一次连接重置预留 USD 0.50，保守上界 USD 0.5285645。 |
| `5305ea624a95a79ba90fd55c688a665e8e138ff6`，使用上文的受审工程包 | 41 个 tmux 画面变化及 45 个 ANSI 重放截点。模型省略可选字段 `run_in_background`，原存活判定失败。独立复核以五个官方异步启动结果绑定五个代理，最早于 54.326 秒结束，晚于规定的 30.765 秒。30 次调用均有完整用量，估算 USD 0.0337482。 |

两场共 59 次尝试、58 次完整用量，计入连接重置预留后，保守上界为 USD 0.5623127，同一代理预算为 USD 10。供应商账单未核验。两份付费结果分别对应上表工程包。[付费详情和成对性能](https://github.com/fbincon/claude-code-statusline/pull/326)

### 前序托管诊断

#28 在受审提交 `0ce38e6da78f1fd819fb9666264f5790fb21f767` 上通过，#29 由用户主动取消，以腾出 CI 并发。80 项作业最终有 21 项通过、12 项失败、38 项取消和九项跳过。失败包括六项包恢复交接夹具（`Error: journal`）、2.1.326 或 2.1.332 的五项严格 Native 容量检查，以及一项历史 Windows 固定源码摘要过期。2.1.332 的 TS5097 容量夹具留待后续，macOS 包恢复修正与定向复验见 #326。[#28](https://github.com/fbincon/claude-code-statusline/actions/runs/46274933992) · [#29](https://github.com/fbincon/claude-code-statusline/actions/runs/46274941123) · [#31](https://github.com/fbincon/claude-code-statusline/actions/runs/46279462509)

Windows 2025／2.1.289 作业的十次 Native 稳定性复跑均通过，中位数为 2,011.55 ms，限时 20 秒。实际源码摘要 `8d6b212f0f32117b12ed6809ab750bcb4240a439c52677bb9e2367173073c591` 与任务起始源码相同。历史固定摘要 `cfb8a91b5879a251db987a166b9fc7040de8b25f92e7904ce2697b0a13e44e77` 过期，导致收据发布失败。[历史 Windows 作业](https://github.com/fbincon/claude-code-statusline/actions/runs/46274941123/job/141385365979)

六项既有验收缺口仍保留。原始终端和私有会话证据保存在本机。[Issue #96](https://github.com/fbincon/claude-code-statusline/issues/96)
