# 渲染与 Unicode 契约

[English](rendering.md) | **简体中文**

生产主／子代理行、共享 TypeScript 预览和双编辑器使用固定 Unicode 18.0 列宽及扩展字符簇边界。歧义字符占一列。终端或字体可能采用不同字形表现；本契约定义应用布局，不代表所有物理终端。

## 可复现 Unicode 数据

`tools/unicode/data.json` 保留所需 wcwidth 0.9.1 数据表及原模块摘要；`provenance.json` 记录 Unicode 版本、数据与官方一致性文件摘要。npm 包及源码归档包含 MIT／Unicode 声明，生成的 Native 表也保留声明。产品元数据声明 `MIT AND Unicode-3.0`，项目自身代码仍为 MIT。

当前生成器是 `tools/generation/resources.ts`。修改其规范输入后运行：

```bash
npm run generate
npm run generate:check
```

普通生成离线完成，无需安装 Python 或 wcwidth。修改固定 Unicode／参考版本须明确调整生成器并完成适用产品验收。[Python 归档](../../archive/python/README.zh-CN.md)保留原 Python 生成流程和数据表编码，不从当前 main 重新生成。

可打印 ASCII 快速路径不初始化 Unicode 表。Core 与 Native 测试使用官方 Unicode 18.0 GraphemeBreakTest 和共享列宽样例。宽度规则逐个完整字符簇应用：`a` 后的 ZWJ 不能吞掉无关的 `b`。运行时分簇和宽度不导入 wcwidth，也不依赖宿主 Unicode 数据库；生成数组仅在非 ASCII 处理需要时初始化。

## 样式与边界

支持前景、背景和粗体样式。SGR 累积生效，`0` 重置受支持属性，`22` 取消粗体，`39`／`49` 分别恢复默认前景／背景。保留 ANSI 0–255 色槽和 RGB，支持分号／冒号扩展颜色格式；非法颜色组不能变成其他命令。

可见行先分簇再关联样式。同一簇内出现 SGR 时，以首个可见字符的样式绘制，后续转换仍影响下一簇。裁剪和换行不拆簇，有样式的行恢复状态并在末尾复位。不可拆簇宽于整个视口时用省略号表示；普通 CJK／emoji 簇可放入两列生产最小宽度。

不可信输入的控制字符继续清理。ZWJ、变体选择符和 emoji 标签作为 Unicode 文本保留，不开放 ANSI 注入。已验证的 OSC 8 链接经过适用样式和列宽处理后保留。固定预览不运行实时采集、不执行 Git、不写持久状态。[共享契约](contracts.zh-CN.md)。

## 编辑器绘制与捕获

原生预览在独立的浅色或深色区域中应用 span 背景。默认背景恢复预览底色，留白使用预览区域的颜色。外部编辑器用 `packages/tui/src/drawing/canvas.ts` 生成有界帧和 ANSI 输出，按探测到的 0/8/16/256 色能力映射颜色。选中选项时反显可见内容，行末填充使用终端默认背景。平台终端适配器管理原始输入、缩放和终端恢复。文本绘制与编辑保留完整字素，重绘内容变短时清除旧行。

共享输入视口按本地化标签和同一行的其他内容所剩的终端列宽容纳完整字素簇。只有当前可编辑字段携带光标范围。光标在下一个可见字素簇的原单元格上反显。字段为空、光标位于值末尾，或下一个字素簇宽于输入区域时，用一格反显空白标记光标。外部编辑器在所有受支持的色深下使用 ANSI 反显。Native 编辑器使用宿主主题色提供光标对比度。

当前采集工具位于 `tools/acceptance`：`capture:editor` 在真实 PTY 中运行匹配的已安装外部编辑器，`capture:render` 用明确字体重建已记录终端单元格。输出标明软件包／源码、单元格输入、裁剪、渲染器和字体摘要。`capture:native-capacity` 提供实际宿主 Native 捕获覆盖，其独立要求见[候选验收](testing.zh-CN.md#candidate-build-and-isolated-installation)及[容量／恢复](native-capacity.zh-CN.md)。

重建验证记录的终端输出，不证明物理终端字体或人工验收。方法标识与脱敏复现输入见[图片来源](../images/README.zh-CN.md)和 [SHOWCASE-01 采集](showcase.zh-CN.md)。历史 Python／pyte 命令保留在冻结归档及原始捕获记录，不属于当前开发流程。

## 条件显示与逐项外观

可见性使用渲染的同一惰性 Git／实时快照和未舍入用量；仅完整零值／干净证据触发隐藏，不从格式化文本反推观测。主题提供语义前景，逐项颜色覆盖包含标签／图标的完整样式值；已启用风险前景优先。共享颜色规则位于 `packages/core/src/rendering/colors.ts`。

Powerline 宽度包含分隔符、配置的内边距和首尾装饰。普通行、分组行及含弹性留白的行使用同一套外缘宽度规则。组件省略或缩短时优先保留外缘。适配后按剩余预算为可见色块绘制能放下的留白和装饰，空段不画端饰。最终绘制沿用色块的实际边缘颜色，行末恢复终端样式。组件前景渐变适用于普通分隔。Powerline 背景和连续行渐变适用于有色 Powerline 输出。[Powerline 适配规则](../APPEARANCE.zh-CN.md#色块控制与跨行配色)

<a id="component-icons"></a>

## 组件图标

共享图标目录按作用域和组件类型提供候选字形。精选装饰模型、当前目录，以及适用的 Git 或 Git 分支。丰富使用各适用类型的第一个候选。简约使用单列符号。按固定的 Unicode 表计算字形与紧随其后的空格。实体终端上的字形和对齐效果取决于字体支持及终端的列宽处理。

渲染先拟合正文，再利用剩余空间显示继承的装饰。新风格的图标必须同时满足实例宽度限制和实际行宽。添加图标时保留正文、换行、组件可见性、指标呈现与对齐。Powerline 还需计入原先为内边距和分隔符保留的空间。每条 AgentRow 使用宿主扣除树形缩进后的正文宽度。有无装饰的输出复用同一份观测。

实时主栏使用宿主可见宽度限制继承的图标，即使正文仍采用独立渲染的宽度预算。[主栏回调宽度](#main-callback-width)

AgentRow 整批流式响应还有 4 MiB 上限。添加自动图标后如果会超限，渲染器会复用已采集的数据，省去自动图标重绘整批，保留个人图标、宿主顺序、行数限制和上游显示决定。若正文响应本身就超限，Claude 保留原有行。

个人固定图标参与原有拟合，遵循通常的裁剪和省略规则。继承的生命周期符号承载状态。来源失败、陈旧或不可用的标记也属于正文，独立于装饰。样式与链接使用共享渲染规则。见[图标优先级](contracts.zh-CN.md#icon-presets)和[自适应指标](adaptive-row-scenarios.zh-CN.md)。

## 组件实例与布局

`packages/core/src/config/instances.ts` 负责身份、旧版映射及纯实例编辑，CLI 配置服务通过既有归属／修订事务应用规则。`packages/core/src/rendering/components.ts` 共享主／子行适配，包括文本及每个适用行的单个弹性留白。同一帧复用观测，各副本独立格式化；Native 生成模块复用相同纯规则。[组件组合](../COMPOSITION.zh-CN.md) · [共享契约](contracts.zh-CN.md)。

普通子代理行用同一套分隔规则测量候选宽度和绘制适配后的组件。渲染时先去掉空内容，再判定相邻单元，弹性留白两侧分别处理。普通组件、重复实例、显式分组和自适应表示应使用同一套测试规则。命令回调、AgentRow 批次、预览和输入诊断都使用这个渲染器。[子代理渲染器](../../packages/core/src/rendering/subagents.ts) · [分隔符规则](../reference/cli.zh-CN.md#分隔符和语义分组)

## TypeScript 开发渲染器

生产 TypeScript 入口支持 `render`（UTF-8 JSON stdin、主行 stdout）和旧式 `render-subagents` 命令（每个有效 ID 一条紧凑 NDJSON）。两者接受 UTF-8 BOM，静默忽略无效输入，并在显示配置无效时使用默认值。这两种调用使用 `CLAUDE_CONFIG_DIR` 选择配置目录。当前编辑器协议返回两种作用域的语义 span，宿主 padding 仅应用于主栏预览。

<a id="main-callback-width"></a>

### 主栏回调宽度

实时输入带有宿主版本，且 `CLAUDECODE=1`、`COLUMNS` 可用时，主栏 Powerline 用 `max(0, COLUMNS - 4 - 2 × statusLine.padding)` 拟合正文和装饰。减去的四格是 Claude Code 在左右各留的两格。渲染器读取所选配置目录中的用户设置，无法取得 padding 时用零。宿主实际生效的设置可能与该文件不同。[Claude Code 终端宽度](https://code.claude.com/docs/en/statusline#size-output-to-the-terminal)

独立输出和其他分隔样式的正文采用 `COLUMNS - 2`，默认 118 格，最少两格。宽度缺失或不可用时，实时 Powerline 也沿用此回退。算得可见宽度为零时，实时 Powerline 不输出主栏行。预览和诊断使用调用方请求的宽度。对照主栏 stdout 与宿主最终画面，可以定位宿主是否又裁剪了行尾。

### 子代理行接入

AgentRow Mod 将宿主的 `kind`、`type`、`taskStatus` 分别映射为渲染任务的 `type`、`agentType`、`status`。它按宿主行 ID 排列任务，提供扣除树形缩进后的逐行正文宽度。共享渲染器为符合条件且可容纳正文的行分配名额，并按输出顺序在各行之间延续 Powerline 配色。Mod 将带样式的正文写入 `body`，行首指针、树连接符和行操作由宿主处理。[子代理行与三种作用域](../reference/cli.zh-CN.md#子-agent-行与三种作用域)

AgentRow 布局稳定时，Mod 在后台刷新指标，继续使用上一次完整的批次结果。结果包含自定义正文和用于隐藏行的空正文。批次变慢或采集途中收到 token 更新时，上一份正文继续可用。每个布局同时只运行一个批次。Mod 合并后续输入，再用最新观测补刷。

会话、安装绑定、行顺序、宽度或嵌套关系变化时，旧结果失效。新布局可以在取消旧请求时启动自己的批次。后端确认自定义行已停用或路由已变更后，Mod 释放旧正文。宿主逐行请求和绘制，对新行首次回答最多等待 300 ms。[官方渲染位置](https://code.claude.com/docs/en/plugins/mods/reference#render-sites)

已验证的 AgentRow 会话中，列表里的任务全都结束且保持稳定、没有项目绑定、输出不依赖变化中的观测时，可以复用已有正文。可能显示外部值、继承强度或迟到结束时间的模板走完整渲染。每五秒刷新仍会启动后端，核验当前路由与会话证据，并要求任务输入与配置字节得到相同的签名才继续复用。任务、绑定或显示设置变更时重新完整计算。会话验证或渲染归属失效时交还宿主。

Mod 回归用模拟后端记录一次完整批次，以及第 5、10、15 秒的三次复查。三次结果均匹配时保留可见及空正文，且触发零次重绘。[Mod 回归](../../mods/statusline-agent-rows/tests/rows.test.ts)

`RenderEnvironment` 连接时钟、路径及所选观测。重复组件共享 Git、用量、实时、分支差异及任务快照。使用外部绑定的渲染批次读取一份来源注册表，按组件类型及来源作用域过滤，再采集实际需要的 Git 字段。来源和上下文相同时，多行可以共用同一观测。因此，全局 JSON 源可以服务多个工作树中的任务，无需查询 Git。格式化结果不参与计数。已结束代理用生命周期或 Native turn 证据冻结最近一次可信执行的时长。宿主提供会话项目根时，子代理路径可以相对该根显示，链接仍保留原始绝对路径。十二种小型状态栏语言包与 UI 词库分离。Unicode 18 排版数据固定，载荷大小写转换及旧十进制解析保留冻结 Python 3.14／UCD 16 的兼容语义。
