# 会话内 Client 配置编辑器

[English](native.md) | **简体中文**

日常操作见[配置编辑器](../EDITORS.zh-CN.md)，本页维护实现与验收说明。

原生容量和恢复使用有界可见帧。容量指南记录投影预算和固定宿主的验证要求。[实现与验收](native-capacity.zh-CN.md)

从 v1.3.0 起提供当前 Claude Code 终端 session 内的 Client TUI。`/statusline-configure-native` 打开 Mod 面板；`/statusline-configure` 通过平台启动器打开外部 TypeScript TUI。正式版默认启用两者，按偏好及宿主版本分别降级。

## 源码结构与检查

原生编辑器 Mod 源码位于 `mods/statusline-native`，安装身份为 `statusline-native@claude-statusline-local`。`hooks/register.ts` 注册宿主 hooks，负责配置编辑器生命周期、保存、关闭和输入批次串行处理。`hooks/task-details.ts` 负责任务窗格、任务观测和输入。`hooks/host.ts` 处理共用的后端请求及进程错误。

2.1.289 和 2.1.294 等旧版宿主会在加载模块时检查钩子如何使用 `$`。将 `$.env.get`、`$.process.run` 等调用保留在钩子所在的文件内，向共享后端提供对应操作的回调。即使 TypeScript 检查通过，把 `$` 传给导入的函数也可能导致两个命令都无法加载。

`lib/editor/` 负责草稿、排序及数值规则。`lib/client/` 负责消息校验、按键和设置。`lib/session.ts` 生成独立的有界可见帧。`ui/client/` 负责 Client 输入和绘制，`ui/components/` 提供共享板块，`ui/layout.ts` 计算单元格预算。测试对应 backend、client、editor、integration、UI。外部 TypeScript 界面位于 `packages/tui`，平台启动器独立维护，双编辑器共用 CLI 配置服务。

`ui/client/help.ts` 根据状态选择底部快捷键并计算换行预算。绘制与键盘分页共同使用 `editorLayout`。完整提示组换行放在 `ui/components/shortcuts.ts`。大标题 **Configure Status Line** 使用宿主主题强调色。Main/Subagents 优先显示 Tab、选择方向键和当前切换键，随后显示搜索或清筛，再显示 A/D/X（添加／复制／移除）等组件操作。Settings 用 H 展开或收起偏好，展开后显示 A。逐项格式用 Ctrl+G 返回。普通字母快捷键在非编辑且无 Ctrl/Meta 时兼容 ASCII 大小写。Esc 仍由宿主管理。

两个编辑器共用 Core 的组件搜索按键判断。Client 先结束搜索编辑，再执行结果导航，或用当前生效的 Ctrl 组合键打开选中项详情。Page Up/Down 使用页脚变化后的结果列表分页预算。搜索提示显示当前可用操作及其绑定。[组件搜索步骤](../EDITORS.zh-CN.md#find-items-and-inspect-requirements)

两端沿用 Core 的列表和表单分页规则，各自使用当前视图的可用行数。绘制和按键处理采用同一容量，以选中项 ID 确定当前页。表单先按稳定的分组 ID 分页，再翻译标题。长报告和说明保留逐行阅读。[Core 导航实现](../../packages/core/src/editor/navigation.ts) · [编辑器导航](../EDITORS.zh-CN.md#pages-and-navigation)

Core 维护共用设置的顺序、适用编辑器、标签、操作提示和保存范围。Client 与终端编辑器各自处理输入，按设置类型应用到显示、宿主或独立偏好。展开 Claude 偏好时，Client 将这些选项接在基础设置之后。[共用设置描述](../../packages/core/src/editor/settings.ts) · [设置分组](../EDITORS.zh-CN.md#settings-groups)

32×12 下先缩短说明，再省略 V/R/Esc 等次要提示；详情／计数行让出空间，保留当前操作、选中项及一行实际样例预览。缩放保留状态，绘制与导航使用同一预算重新计算。本次展示改动不改变协议或配置 schema。

快捷键面板使用[共享控制器](../../packages/core/src/editor/shortcut-settings.ts)。左右方向键在列表中切换范围，在操作区选择按钮，在冲突详情中切换冲突。筛选按动作 ID 保留选中项。[面板布局](../../packages/core/src/editor/shortcut-view.ts)为绘制和 Page Up／Page Down 提供相同的可见行预算。32×12 下优先显示恢复指引和冲突信息，其次显示可选键位详情。[可滚动详情](../../packages/core/src/editor/shortcut-review.ts)按分派规则逐页列出按键，建议键须通过整套候选配置校验。终端和 Client 使用各自的主题绘制共享的按钮和按键片段。[使用步骤](../EDITORS.zh-CN.md#customize-keyboard-shortcuts)

开发使用 Node.js 24.21.0／npm 11.19.0、匹配的后端和固定宿主。每个宿主重新生成官方声明，不能复用其他版本类型。固定宿主清单和适用容量检查由 [CI 维护](ci-maintenance.zh-CN.md)及[容量／恢复](native-capacity.zh-CN.md)定义，2.1.296 类型声明缺口单独报告。

```bash
npm ci --prefix mods/statusline-native --ignore-scripts --no-audit --no-fund
npm run mods:prepare -- --plugin mods/statusline-native
claude plugin validate --strict mods/statusline-native
claude plugin test mods/statusline-native
npm run --prefix mods/statusline-native typecheck
```

源码后端先运行 `npm run build`，将插件的 `backendExecutable` 设为 Node 绝对路径，`backendArgs` 设为包含已编译 `packages/cli/dist/src/entry.js` 绝对路径的 JSON 数组；持久安装的 `install` 自动写入绑定。

Native Mod 注册 `/statusline-configure-native` 和 `/statusline-task`；外部编辑器启动器属于独立接入。依赖、宿主生成声明和原始验证记录不进入运行资源；普通检查不调用模型。

<a id="theme-rendering"></a>

## 主题绘制

`ui/theme.ts` 集中维护宿主颜色职责：正文及粗体快捷键使用 `text`，标题和活动页签使用 `suggestion`，普通说明和边框使用 `inactive`，错误使用 `error`。主界面使用 `text`／`inverseText` 明确配对，选中行交换这组前景和背景。辅助色避免再叠加终端淡化。宿主按实际应用的普通、色弱、ANSI、auto 或自定义主题解析这些颜色；仅编辑主题偏好不会应用。恢复按钮使用受支持的 primary 样式，并保留在 Client 外部。

`ui/components/preview.ts` 在仅用于界面的 `light`（`#ffffff`）或 `dark`（`#17191e`）底色上绘制生产前景 span 及按单元格宽度填充的空格，包括加载／错误、空白和溢出行。RGB 保留原值；ANSI 使用 `ansi256(0..15)`，避免命名颜色映射改变终端色槽。无色 span 使用终端默认前景。主界面背景限定在标题、正文、页脚和框线。宿主会把停靠 Pane 中 Client 的默认背景单元格重绘为侧边栏底色，因此透明／default 属性无法在该位置还原终端背景。实现保留框内预览，并提供独立于 Palette 的 **Preview background (UI only)**。宿主 hooks 读写插件范围内的 `preview-background` 存储键；选择立即记住，写入失败恢复原选择，缺失／无效值默认深色。该偏好不进入显示草稿、可移植文件或后端协议。标题显示两项选择，64 列以下使用短标题。编辑器不查询终端背景的精确 RGB；需要时比较 `default` 与 `ansi`。

[Linux 浅色／深色捕获来源](../images/README.zh-CN.md#主题终端捕获)。图片是实际终端单元格的裁剪重建，与系统截图及真人验收分别记录。

![浅色主题原生编辑器](../images/archive/python-era/tui/native/linux/themes/main-light.png)

![深色主题原生编辑器](../images/archive/python-era/tui/native/linux/themes/main-dark.png)

## 编辑器行为

编辑器通过 `focus: true` 请求宿主聚焦面板。点击编辑器正文后，Client 开始接收键盘输入。Esc 将键盘交还 Claude，面板关闭由宿主管理。[配置编辑器](../EDITORS.zh-CN.md)

选择**继续编辑**关闭确认页并保留当前页面和选中项。宿主在 `full` 布局下可通过 API 将键盘焦点交给 Client。停靠或内嵌窗格请求窗口焦点，并提示点击编辑器正文。全屏窗格的焦点请求被拒绝时也会显示该提示。

可见任务、来源及包进度自动刷新时，会在读取前及应用结果前查询宿主，确认对应窗格仍然显示。完整报告留在宿主，自动刷新与手动键入引起的更新共用投影预算。[任务浏览与版本审核](task-version-review.zh-CN.md)

面板请求正文 72×24，实际空间与位置由宿主分配。正文不足 32×12 时，提示显示宿主分配的尺寸和所需最小尺寸。绘制与导航共用布局预算，缩放后保留草稿及选中字段。启用与禁用实例均保留位置，仅启用项渲染；互斥规则来自共享 catalog。

组件目录的类型列表、实例列表和已配置列表共用草稿历史。撤销和重做时恢复仍有效的插入位置和选中项 ID，并清除上一条目录提示。Client 的快捷键解析保留已有的目录返回键，必要时在目录内为历史操作使用可用键。[草稿历史操作](../DRAFT_HISTORY.zh-CN.md#历史与变更审阅)

预览使用固定样例及生产格式，最多显示三行并报告溢出行数。样例宽度取自容量适配后的可见帧，缩放后若宽度和预览对象均相同，可复用原结果。预览可见时，宿主至多读取一个样例并保留最新待处理请求。预览隐藏后暂停样例读取。在已加载的导入审阅页滚动时，候选配置不变就复用已有样例。

Client 按顺序保留输入。在上一次回复到达前，可以继续发送不带修饰键的 ↑／↓。未确认的按键数量达到 `ARROW_WINDOW` 后，后续方向键先在本地排队，等回执腾出空间后成批发送。窗口尺寸变化或按下其他键时，可以立即发送队首尚未确认的输入。重试沿用原序号，回执持续推进时不重发。绘制失败时停止输入和重试，防止后续消息覆盖故障通知。

宿主跳过已确认的事件，依次执行每个新按键，包括在列表边界反向的操作，然后为整批按键返回一帧完整画面。在尺寸稳定的草稿页移动选中项时，Client 直接显示回复。切换页签、打开弹窗或收到新样例等操作仍会请求宿主重绘窗格。

检查当前选中项时，使用 `ui.find({ in: clientKey, key })` 或 `ui.drawn({ in: clientKey })` 读取已挂载 Client 的内容。外层 Pane 上一次绘制的 props 可能早于直接回复。完整草稿保留在宿主，旧 props、旧 epoch 和迟到预览不能替换当前状态。[投影与容量](native-capacity.zh-CN.md#展示边界)

重复执行原生命令会请求聚焦现有面板并保留草稿。外部 TUI 和 Client 可同时打开；保存共用短期文件锁和打开时版本，先保存者生效，旧草稿提示冲突且不覆盖新配置。Client 冲突时保留草稿，r 明确丢弃重载。保存结果未知时，从当前页面返回编辑器，按 K 只读核对原提交目标。核对后编辑器保持打开。

Claude 外观、时间、标题及模型、effort、thinking、fast 行为使用 `$.config.list()` 的真实行。选中行显示最后确认的宿主值、待应用值及限制。可用操作随字段类型和编辑权限变化。没有待应用项时就地提示。有待应用偏好时，Apply 逐项复查当前值、提供者、字段类型及锁定状态，再提交并显示逐项结果。Apply 与显示 Save 分开。Finish 遇到待应用的 Claude 偏好时返回相应设置页。

Client 故障时保留宿主已接收的草稿。Client 外保留 Retry/Close 按钮供加载失败时恢复。宿主与 Client 共用两个翻译按钮的单元格预算，包含装饰与间距。长标题在控件前省略。窄窗格切换为紧凑按钮，并按字素边界缩短标签。2.1.287/2.1.288 保留预检查、内部绘制异常处理和原生恢复按钮。较新宿主还通过兼容观察器处理 `ui.fault`，显示独立宿主恢复页。

<a id="client-page-hierarchy-footer-and-pagination"></a>

## Client 页面层级、底部提示与分页

用户操作说明迁至[配置编辑器：Client 分页与底部提示](../EDITORS.zh-CN.md#client-pagination-and-footer)。布局预算、宿主颜色角色及可见帧实现见上方[源码结构与检查](#源码结构与检查)、[主题绘制](#theme-rendering)及[编辑器行为](#编辑器行为)。

<a id="external-terminal-editor-page-regions-and-footer"></a>

## 终端编辑器的区域与底部提示

用户操作说明迁至[配置编辑器：终端页面区域与底部提示](../EDITORS.zh-CN.md#terminal-page-regions-and-footer)。外部实现仍位于 `packages/tui`，现行测试入口见[测试与验收](testing.zh-CN.md)；[v3.16.0 采集](../images/typescript/v3.16.0/README.zh-CN.md)保留原始版本身份。

## 外部 TUI

`packages/tui` 在共享纯编辑规则及注入后端之上实现外部终端编辑器。`session.ts` 打开会话、读取描述、配置和界面偏好，并运行事件循环。`state.ts` 保存编辑器状态，并把草稿操作交给共享 Core 管理器。`drawing.ts` 与 `drawing/` 绘制带颜色的单元格帧。`layout.ts` 计算视口尺寸和共享导航所用的容量。`setup.ts` 运行持久安装流程，`task-viewer.ts` 提供只读任务页面，`theme.ts` 映射编辑器调色板。该包只依赖 `@fbincon/statusline-core` 与 `@fbincon/statusline-platform`。

`claude-statusline configure [--config-dir PATH] [--user|--profile NAME_OR_ID|--project PATH]` 是直接启动入口。`/statusline-configure` 斜杠入口要求 schema v1 的 `experimental_slash_tui` 偏好及已核验的 Claude Code 2.1.258+ 宿主，随后使用平台启动器；`install --experimental-slash-tui` / `--no-experimental-slash-tui` 持久化该入口。启动器选择终端适配器，并传递私有请求／结果目录、nonce、截止时间及后端 `LaunchSpec`；配置锁内会再次复核撤销。

编辑器通过注入的 `Backend.request` 边界调用当前 UI 协议操作，通过 `Backend.control` 执行包管理进程操作。CLI 提供可取消的 `Backend.observe`，用于读取可见进度、检查库修订、生成样例和诊断文件。读取在终端输入循环之外完成，界面只接纳当前请求的结果。编辑器以 `read` 的 revision 打开，并使用该 revision 提交 `apply`。冲突保留草稿。已安装前端与后端资源必须匹配。详见 [CLI 参考](../reference/cli.zh-CN.md#协议与-schema-版本)、[响应封装](contracts.zh-CN.md#传输与操作)及[修订与事务](contracts.zh-CN.md#revision-与事务)。

用户操作见[配置编辑器：终端页面区域与底部提示](../EDITORS.zh-CN.md#terminal-page-regions-and-footer)。历史对等与回归证据保留在[外部 TUI 对等记录](history/migration/external-tui-parity.zh-CN.md)和[外部 TUI 回归记录](history/migration/external-tui-regressions.zh-CN.md)；终端单元格重建不代表人工桌面验收。

快捷键预设、动作分派和冲突场景由共享 core 定义。先解析分端覆盖和继承，再计算页面内的替代键。录入、分派及映射表之外的直接按键处理都要保留宿主能区分的修饰键信息。外部编辑器优先为带标签的搜索框分配列宽，再排布操作提示，搜索输入错误显示在说明区。下方的 Linux 安装后 `--editor-shortcuts` 流程在隔离配置中覆盖共用改键与恢复、跨端覆盖及重读、拒绝不支持的修饰键组合、目录重做和最小窗口冲突审阅。用 `--only-case` 可复现单项流程，单独运行只覆盖所选用例。

## 持久安装与恢复

```bash
claude-statusline install --experimental-slash-tui --native-editor
claude-statusline doctor
```

在受信任终端中重启 Claude Code，再选择任一命令。`--experimental-slash-tui` / `--no-experimental-slash-tui` 只控制外部入口；`--native-editor` / `--no-native-editor` 只控制 Client。正式版新安装默认都启用；明确关闭优先，历史 Python 预览版默认都关闭，TS 预览依据 [TS-06 修订](typescript-migration/ts-06/README.zh-CN.md)保留稳定默认值。外部需 2.1.258+，Client 需 2.1.287+，低版本或未知版本分别暂挂，显式启用也不因版本不兼容使基础安装失败。升级后重装恢复。外部关闭保存 schema v1 的 false，不再删除文件；旧版无记录按正式默认处理。若旧原生迁移曾移除已启用的外部 skill/hook，重装会恢复本工具所属资源。Mod 不再注册外部命令名，也不再声明 `primaryCommand`。

当前布局的原生插件市场源位于所选 Claude 目录中的 `claude-statusline/marketplaces/statusline-native`，旧布局使用 `statusline-native`。安装器核验资源清单，经本地市场命令安装，并绑定绝对后端路径、配置目录及后端版本。复用缓存须核实归属、清单和协议。第三方原生资源会阻止该入口安装，外部资源冲突则在启用外部入口时检查。参见[文件职责](contracts.zh-CN.md#file-responsibilities)。

布局迁移保留市场和插件 ID，通过宿主市场命令更新已注册的源位置，再核验注册结果、缓存、后端绑定和启用状态。在 Claude 中主动禁用的选择会跨重装及解除接入保留。参见[迁移与恢复](../USER_GUIDE.zh-CN.md#migrate-installation-layout)。

禁用原生只移除核实所属的原生插件、市场和资源。外部入口保留自身偏好及资源。卸载保留显示配置、偏好、备份及运行数据。失败报告实际状态。Doctor 分别检查资源、绑定及启用情况，并将这些检查与会话加载区分。只有工具记录的暂挂才会自动恢复。safe/bare、管理策略及 `disableAllHooks` 可阻止加载。更换为旧包前，请核对目标支持的布局和接入。参见[降级步骤](../PACKAGE_MANAGEMENT.zh-CN.md#downgrade-layout)。

低版本或无法识别的宿主对已核验所属的原生插件，在安装锁内仅关闭其 enabledPlugins 项并记录工具暂挂，备份设置及 owner 后原子写入，失败回滚。该路径不调用较新 Mod API；主动禁用不转成工具暂挂。参见[用户安装组合](../USER_GUIDE.zh-CN.md#编辑器安装组合与兼容性)。

## Linux 验收

自动 Linux 运行器使用隔离配置，仅发送本地斜杠命令，记录终端单元格、版本及源码状态；图像是实际终端输出重建，不是系统像素截图或真人验收。安装验收覆盖终端保存／取消和共享协议持久化；Mod 验收验证实际支持宿主和绑定，不代表人工焦点或同一对话中的桌面行为。

先将 `ARTIFACT` 和 `SOURCE_COMMIT` 设为构建包及其不可变提交。

```bash
npm run test:installed -- --artifact "$ARTIFACT" --commit "$SOURCE_COMMIT" --report dist/validation/native/installed.json
npm run test:mods -- --artifact "$ARTIFACT" --commit "$SOURCE_COMMIT" --report dist/validation/native/mods.json
npm run capture:native-capacity -- --editor-shortcuts --artifact "$ARTIFACT" --commit "$SOURCE_COMMIT" --output dist/validation/native/editor-shortcuts
npm run capture:native-capacity -- --component-picker --artifact "$ARTIFACT" --commit "$SOURCE_COMMIT" --output dist/validation/native/component-picker
npm run capture:native-capacity -- --editor-usability navigation-latency --artifact "$ARTIFACT" --commit "$SOURCE_COMMIT" --output dist/validation/native/navigation-latency
```

导航诊断分别打开英语、简体中文的已安装窗格，等样例显示后，分别测试单按、定时连按和一次写入多个方向键，覆盖中途反向、列表边界和紧接着按 Enter。它检查最终选中项、切换目标、移动期间的样例请求次数，以及保存文件的内容和权限。每个用例的 `navigation-latency.json` 记录实际发键时间、终端字节偏移、观测到的选中行，以及最后一次发键到选中项到位的耗时。比较时应使用相同宿主、终端尺寸和夹具。终端提供同步帧标记时按标记识别帧边界，否则按每段连续 PTY 输出的最后一次观测检查顺序。耗时会随宿主调度而变化，测量范围到终端输出为止，不含物理键盘和显示器延迟。

验证组件搜索时，检查首个导航键即可操作结果、Tab 保留当前页签及选中项、当前 Ctrl 组合键可从搜索框打开详情。核对组件目录继承的查询和分类。验收分页时，在两个编辑器中跨过页边界并缩放视口，核对可见条目和选中字段。验收目录时，分别在主栏与子代理范围内检查停用、撤销和重做前后的草稿及焦点，并覆盖含有多个实例的组件类型。

固定候选需核实实际加载、首次点击、Space/Enter、切页和排序、数值 Ctrl+G、保存/完成/取消、Esc 焦点及关闭、窄窗/CJK、偏好、冲突和继续同一 session。Windows/macOS 真人检查与 CI 分开记录。

> **适用范围：** 下方验收记录是特定版本的历史人工验收证据，不是现行安装或验证步骤；现行检查见上文。索引见[验收记录](history/acceptance-records.zh-CN.md#目录与版本索引)。

## 稳定版验收记录

v1.2.0 在晋升稳定版前，已获维护者确认 Linux、Windows 11、macOS 14.5 的完整真人清单通过。原始结论保留在 v1.2.0 发布文档；未提供的架构与终端信息保持未知。

## v1.3.0 验收状态

2026-10-04 维护者明确确认 v1.3.0a1 的新原生控件界面在 Linux、Windows、macOS 真人验收通过。本次确认未补充架构、终端和宿主输出。a1 与 a2 的真人验收分别记录。

同日维护者另行明确确认 **v1.3.0a2 的 Linux、Windows、macOS 真人验收通过**。此次确认未附终端、架构、宿主版本或独立报告，相关元数据保持未知。正式 v1.3.0 沿用 a2 的 Client 交互，仅调整版本/描述及安装默认与降级策略；这些变更另经回归、真实 Linux PTY、打包和安装验证。自动检查不计作真人验收；本轮不运行付费计时套件。

## Claude Code 2.1.289 交互反馈

2026-10-04 稍后，维护者提供了[三张实际终端截图](../images/archive/README.zh-CN.md#会话内-client-截图)，均可见 Claude Code 2.1.289，并反馈 Linux、Windows 会话内 Client 可以正常使用；macOS Client 面板可以打开，但交互不正常，尚未找到并验证有效的鼠标配置。本次反馈未提供后端或源码版本、准确系统版本、架构与终端版本。

上面的历史发布验收记录保留原有范围。本次 macOS 问题仍未解决，面板打开或自动 CI 通过均不代表鼠标传递、键盘焦点及编辑操作已验证。[官方鼠标报告检查步骤](../USER_GUIDE.zh-CN.md#macos-鼠标报告与-client-焦点)作为建议记录，不宣称已验证修复。

后续 macOS 验收应记录宿主、后端、终端版本、终端鼠标报告设置，以及是否经过 tmux 或 SSH；核实首次点击、Tab／方向键／Space、保存重开、丢弃及返回同一会话后，才记录通过。本次文档更新不提供新的 macOS 验收运行结果。

参考：[实际版本 Mod 类型](https://code.claude.com/docs/en/plugins/mods/create)、[官方测试](https://code.claude.com/docs/en/plugins/mods/test)、[本地 marketplace](https://code.claude.com/docs/en/plugin-marketplaces)。

## Phase 4 编辑器验收

> **Python／Curses 时期历史记录。** 本节保留 TypeScript 之前实现的 Phase 4 编辑器验收。当前 TypeScript 编辑器及其检查见上方章节。

当时，Main/Subagents 用 Ctrl+E 打开逐项格式；Layout 管理显式行边界、优先级与终端列宽；Settings 将预设／导入展开为未保存草稿，另行导出，并展开宿主实际外观／时间／标题／行为行。Ctrl+G 恢复输入或返回列表，Enter 接受字段。curses 保留旧 Enter 保存并增加任意页 Ctrl+S，使用 raw 模式避免 XON/XOFF 吞键。

当时从安装的候选 wheel 运行 [`archive/python/tools/native_mod_acceptance.py`](../../archive/python/tools/native_mod_acceptance.py) `--persistent --advanced --report-dir dist/validation/<new-directory>`，检查 120×30／80×48 两种尺寸、两种持久入口、中文标签／路径、ANSI 调色板、显式分行／优先级／宽度保存、预设／导出／导入验证、取消不写入及跨编辑器回读。原始日志保持私有。Linux／Windows 及 macOS 可用入口人工验收已于 2026-10-05 确认，之前报告的 macOS Client 输入问题仍未解决。

## v1.5.0 正式验收

2026-10-05，维护者确认 Phase 4 在 Linux、Windows，以及 macOS 的独立 TUI／CLI 入口人工验收通过；未提供具体 OS、架构、终端和宿主版本。本次确认不表示此前 macOS 会话内 Client 输入问题已修复。

正式版调整包／Mod 版本及发布默认值，格式、布局、可移植文件、宿主应用与已验收输入行为沿用已验证预览。自动 CI／PTY 与代理视觉检查分别记录；历史图片保留 a1 文件名、捕获哈希及原始源码提交。

## v1.6.0 正式版验收

维护者确认、编辑器默认设置及 macOS Client 输入限制见[历史验收记录](history/acceptance-records.zh-CN.md#v160-正式版验收)。

## 终端背景预览

按终端深浅选择 **Preview background (UI only)**，与 Claude 实际主题独立。下列重建捕获使用明确的终端默认色和 xterm 调色板分析夹具，不代表新配置的物理终端或真人验收。

| 终端／Claude 主题 | default | ANSI |
| --- | --- | --- |
| light / light | [Preview](../images/archive/python-era/tui/native/linux/preview-backgrounds/light-terminal-light-theme-default.png) | [Preview](../images/archive/python-era/tui/native/linux/preview-backgrounds/light-terminal-light-theme-ansi.png) |
| light / dark | [Preview](../images/archive/python-era/tui/native/linux/preview-backgrounds/light-terminal-dark-theme-default.png) | [Preview](../images/archive/python-era/tui/native/linux/preview-backgrounds/light-terminal-dark-theme-ansi.png) |
| dark / light | [Preview](../images/archive/python-era/tui/native/linux/preview-backgrounds/dark-terminal-light-theme-default.png) | [Preview](../images/archive/python-era/tui/native/linux/preview-backgrounds/dark-terminal-light-theme-ansi.png) |
| dark / dark | [Preview](../images/archive/python-era/tui/native/linux/preview-backgrounds/dark-terminal-dark-theme-default.png) | [Preview](../images/archive/python-era/tui/native/linux/preview-backgrounds/dark-terminal-dark-theme-ansi.png) |

[捕获来源](../images/README.zh-CN.md#原生预览背景捕获)。

## 界面语言

设置页增加独立的**界面语言（立即保存）**。宿主在打开／重新加载时读取 `read_ui_preferences`，通过独立效果执行 `set_ui_language`。Client 保留当前页面／选中项／搜索／输入，语义消息在切换或冻结端口复制后仍可翻译。写入失败恢复此前界面语言，关闭或旧 epoch 不覆盖新状态。Claude 偏好 Apply 与显示 Save 继续独立；搜索同时包含中英文名称／说明、ID 和自定义标签。

[Linux 双语采集](../images/README.zh-CN.md#双语终端采集)展示四页及中英文语言选项。持久化 PTY 使用明确浅色预览底色，真实宿主在该复用器路径将 RGB 量化为 256 色；直接主题 PTY 另行验证 RGB。此记录不代表新的人类或其他平台焦点验收。见[语言实现](i18n.zh-CN.md)。
