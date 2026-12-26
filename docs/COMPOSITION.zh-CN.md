# 组件与布局

[English](COMPOSITION.md) | **简体中文**

编辑器完整键位、预览与保存操作见[配置编辑器](EDITORS.zh-CN.md)。安装后，在任一编辑器中编排布局并保存显示草稿。

共享撤销／重做、当前文件比较、对齐修复审阅及样式／整组复用见[草稿历史与复用](DRAFT_HISTORY.zh-CN.md)。

组件类型描述一个值，例如模型或 token 数量；实例决定这个组件如何出现在状态栏中。
同一类型可以添加多次，每个实例独立设置标签、格式、颜色、条件和宽度。
保存、重新打开和导出会保留每份实例的身份与设置。

可选择「左右布局」或「重复指标」预设体验不同的布局。
在编辑器中展开预设会替换显示草稿，保存后生效。

## 文档导航

- [使用任一编辑器](#使用任一编辑器)
- [保留显式行的换行位置](#explicit-row-boundaries)
- [Unicode 文本与终端列宽](#unicode-文本与终端列宽)
- [静态文字与弹性留白](#静态文字与弹性留白)
- [组件分组](#组件分组)
- [显式主行的对应列对齐](#显式主行的对应列对齐)
- [自适应指标与连续背景](#自适应指标与连续背景)
- [CLI](#cli)
- [迁移、导入导出与恢复](#迁移导入导出与恢复)

## 使用任一编辑器

在 Claude Code 中打开 `/statusline-configure-native`，或在终端运行
`claude-statusline configure`。主状态栏和子代理页面显示已配置的实例，包括禁用项。
同一类型的多个实例以 `(2)` 等序号区分，序号随当前顺序变化。

| 已配置列表操作 | 原生 / 外部 |
| --- | --- |
| 打开组件目录 | Client 用 A 或 Ctrl+A，终端编辑器用 Ctrl+A |
| 复制选中实例 | D / Ctrl+D |
| 从草稿中移除选中实例 | X / Ctrl+X |
| 启用或禁用选中实例 | Enter / Space |
| 编辑选中实例 | Ctrl+E |
| 移动选中组件或它所在的分组 | 左／右方向键 |
| 搜索／选择分类 | `/`／Ctrl+F |
| 清除列表的搜索和分类 | Ctrl+G |

在**已配置组件**中，选择分类后会显示该分类已配置的实例数（含禁用项）与尚未配置的类型数。排序前请清除搜索和分类。在搜索框中按上下方向键可直接选择匹配的组件。[查找组件并查看条件](EDITORS.zh-CN.md#find-items-and-inspect-requirements)

**组件目录**打开时继承列表的分类和搜索。每行对应当前作用域中的一个组件类型。`[x]` 表示该类型至少有一个启用实例，`[–]` 表示已有实例且全部禁用，`[ ]` 表示尚未配置。同一类型有多个实例时，`(1/2)` 表示两个实例中启用了一个。页脚统计当前筛选命中的所有页中有多少类型已启用。

- 在未配置类型上按 Enter 或 Space，添加一个已启用的实例。如果该类型只有一个实例，同样的键会原地启用或禁用它。例如，添加后可以再按一次禁用。实例保留在草稿中，目录行显示 `[–]`。
- 同一类型有多个实例时，按 Enter 或 Space 打开**组件实例**。列表显示各实例的标签、顺序和启用状态，打开时没有默认选中项。用方向键选择实例，再按 Enter 或 Space 启用或禁用。选中项会保留，可以切换回原状态，也可以移到另一个实例。
- 可在同一个目录连续编辑和添加。新实例按添加顺序插在原选中实例或其所在组之后。每次接受的变更写入草稿并更新预览。要为已有类型再加一个实例，在已配置列表按 D（原生）或 Ctrl+D（外部）复制。
- 在目录的类型列表中，按当前逐项详情键（默认为 Ctrl+E）查看该类型的只读**来源与启用条件**，按 Ctrl+G 返回。在实例列表和组件目录中，按 Ctrl+G 或屏幕所示的返回键逐层返回。终端使用 Esc，原生默认使用 Q。回到已配置列表时会恢复原筛选。最近修改的实例若符合筛选，则选中该实例，否则选中原条目或首个匹配项。
- 在目录的类型列表或实例列表中均可直接撤销或重做。Client 默认用 Ctrl+/ 撤销，终端编辑器默认用 Ctrl+Z 撤销，两端均默认用 Ctrl+R 重做。按键有变化时，以目录显示的键为准。两种列表和编辑器的其他页面共用同一份草稿历史。[草稿历史](DRAFT_HISTORY.zh-CN.md#历史与变更审阅)

例如，先后添加两个尚未配置的类型，再撤销第二次添加。第二个类型会恢复为 `[ ]`。接着添加另一种类型，其实例会排在首次添加的实例后面。撤销启停操作时，目录标记、实例计数与草稿预览会原地更新。变更后同类型实例少于两个时，实例列表会返回目录中的对应类型。

复制保留全部选项并生成新 ID，禁用保留行内位置。移动或移除实例时，按[显式换行规则](#explicit-row-boundaries)调整分行。
使对齐失效时，可在草稿改变前打开[结构审阅](DRAFT_HISTORY.zh-CN.md#结构调整与对齐)。
这些操作都只修改草稿。原生界面按 S／F、外部界面按 Ctrl+S 保存；原有关闭／取消操作
放弃未保存的编辑。Claude 宿主偏好仍单独 Apply。缩放窗口、切换语言或保存冲突均保留草稿。

原生界面使用 A／D／X 字母键，避免宿主截获 Ctrl+D 等控制键。搜索框或其他文本字段聚焦时，字母用于输入。

同一子代理模板可以同时启用 `status-elapsed`、`status` 和 `elapsed`。
宽度足够时，各项按配置顺序显示。

<a id="explicit-row-boundaries"></a>

## 保留显式行的换行位置

在**布局**中设置「在某组件前换行」时，换行位置跟随该实例。在任一编辑器或通过 CLI 调整顺序时，仍在该实例前换行。整组位于行首时，换行保持在整个组之前，组内首项改变后也一样。CLI 用实例 ID 区分同一类型的多个副本。

例如，主状态栏是 `模型 X │ Git 令牌`，原先在 Git 前换行。将 `X` 移到 Git 后面，结果是 `模型 │ Git X 令牌`。把它移回 Git 前面会回到上一行末尾。移动 Git 本身会带着换行一起移动。Git 移到布局第一项时，原先的首行消失。编辑器中的撤销可以恢复该换行。

禁用或按条件隐藏实例会保留原有位置。批量排序时，禁用的独立实例和整组禁用的分组保留位置。部分成员启用时，禁用的成员随整组移动。删除行首实例时，由该行的下一实例接续。删去最后一项时，该行随之移除。

同一规则适用于 `config order`、`config group main move`，以及通过 `config set-items` 或 `config apply --items` 调整主栏启用项顺序。依赖旧行长度的脚本可以用 `config layout --by-instance explicit` 明确指定分行。编辑器中如需调整换行，请使用**布局**页。应用包含布局的预设或导入时，采用其中指定的分行。[CLI 语法](reference/cli.zh-CN.md#explicit-layout-command)

<a id="unicode-text-and-terminal-widths"></a>

## Unicode 文本与终端列宽

换行、截断和编辑器预览保留完整扩展字符簇，包括组合音标和组合 emoji。歧义字符默认一列，普通 CJK／emoji 簇为两列；受支持的 Node 版本和两个编辑器使用相同布局规则。实际字形仍取决于终端与字体。

截断在完整字素边界结束并追加 `…`；保存的标签、图标和路径保持原值。退格删除一个完整文本簇。调色板属于显示草稿；原生浅／深预览底色仍是独立界面偏好。

## 静态文字与弹性留白

`text` 原样显示最多 256 个 Unicode 码点的文字，可设置标签、图标、前景／背景颜色、
优先级和最大宽度。不接受换行、终端转义和其他控制字符。`${model}` 等内容作为原文保留，
不会执行替换或翻译。

`spacer` 填充适配内容后的剩余宽度。放在两组内容中间可分隔左右内容，放在开头可使内容
右对齐，放在末尾可使内容左对齐。留白没有颜色、指标条件或宽度覆盖选项。

- 主状态栏自动布局支持文字，继续自动换行；添加留白前需在布局页面切换为显式分行。
- 每个显式主行和单行子代理模板最多一个留白，禁用的留白也计入此限制。
  切换回自动布局前需先移除主状态栏留白。
- 每个实例只有一个位置；需要再次显示时请复制。行边界保留禁用实例，重新启用时恢复原位；
  添加实例会扩展它插入的那一行。
- 窄窗口先压缩留白，再按优先级、最大宽度和完整字素裁剪内容。对齐不会额外产生续行，
  也不会改变 Agent 顺序。
- 隐藏项、空文字和仅含留白的行不会产生空白状态栏行；非空文字可以独立显示。
  Powerline 会在适配后重新计算边界，弹性间隔采用终端默认背景。

子代理模板对每个 Agent 独立生效。模板实例 ID 与宿主协议中的 Agent ID 相互独立。
重复组件共享原始观测、分别格式化，因此复制不会重复扫描会话、执行 Git 或累计用量。

## 组件分组

在任一编辑器的设置中打开**组件分组**，或按 **Ctrl+B**。在「范围」行按 Enter 或左右方向键，可在主栏与子代理模板之间切换。当前范围具备连续的合格成员及主指标时，才可**创建分组**。条件不足时，按提示去对应的组件列表添加或调整成员。在表单选择首个成员、末尾成员及主指标，在**应用到草稿**上按 Enter 接受变更。返回编辑器后保存显示配置。取消表单会保留原草稿。

分组至少包含同一作用域内两个连续且未分组的实例，弹性空隙除外。显式主栏布局要求整组位于同一行。至少一个成员必须是可作主指标的组件。在分组操作页，可打开成员详情读取完整名称，再编辑或移除。装饰默认跟随主指标的最终可见性，包括布局省略。其他指标保留自身条件。关闭联动后装饰独立显示。自动布局将组保留在同一行，先缩减装饰和次要指标再处理主指标。整组的省略优先级取自主指标。

在主状态栏和子代理列表中，左／右方向键让选中的组件与相邻项交换顺序。选中组内任一成员会移动整组，相邻分组也会整组移动，组内顺序保持不变。在显式布局 `X A │ [B C] D` 中将 `A` 右移一次，得到 `X │ [B C] A D`，换行仍在分组 `[B C]` 前。[显式换行规则](#explicit-row-boundaries)

使用 classic 或 compact 时，组内成员之间用空格连接。主栏与子代理行中相邻且可见的独立项，都采用语义分隔规则，主栏启用列对齐时也一样。共享 Powerline 使用主指标背景形成一个色块，各成员保留前景和阈值色，关闭共享后重新使用各自已保存的背景。[分隔符和语义分组](reference/cli.zh-CN.md#分隔符和语义分组)

操作包括编辑、整组移动、分配新 ID 的整组复制及解组。删除主指标会解组并保留其他实例，受影响的对齐关系需要结构审阅。单项复制会在原组之后插入独立副本。无法生成有效候选的操作保留草稿。

```bash
claude-statusline config group main list --json
claude-statusline config group main create cost-block --members LABEL_ID,COST_ID --primary COST_ID --powerline on
claude-statusline config group main set cost-block linked on
claude-statusline config group main copy cost-block
claude-statusline config group main move cost-block --before OTHER_ID
claude-statusline config group main ungroup cost-block
```

将大写占位符替换为 `config instance main list` 中的实例 ID；`subagent` 使用同样操作。`set` 支持 `primary`、逗号分隔的 `members`、`linked on|off`、`powerline on|off`。方案保存/复制及导入导出保留分组，不授予来源访问或自动刷新权限。[实现与验收](development/history/deliveries/m4-m7-delivery.zh-CN.md)。

## 显式主行的对应列对齐

打开 **布局 → 对齐显式主行**。创建关系前，先启用显式布局，并准备至少两条在同一侧有合格单位的主栏行。为每列选择各参与行中的一个组件或整个组。左右键选择，“添加列”增加下一列，“应用到草稿”接受关系，再按保存键写入。选择已有关系时，先核对行及成员，再编辑或移除。详情可查看完整名称和 ID。

每列至少包含两个不同的显式主行，每行至多一个单位，各行列顺序必须一致。组成员只能以整组参与，单位不能重复用于其他列。一个关系占用参与行对应的左侧或右侧，同一侧不允许多个关系重叠。自动换行、子代理模板及跨作用域关系不参与对齐。

先按可见性和组件最大宽度测量，再使用每列可见成员的最大宽度。其他可见行仍需要该列时，隐藏成员保留列位；整列隐藏时收起，整行隐藏时不输出。spacer 两侧独立计算，剩余宽度交给 spacer，右侧列保持靠右。Powerline 单位保留完整色块与端帽，单位之间使用终端默认背景留白，隐藏项不留下孤立分隔符或端帽。

若新增留白使任一参与行超宽，该帧的关联行取消对齐留白，再执行原有优先级、装饰收缩及完整字素裁剪。结构中的 spacer 被禁用时也采用此回退。解释／诊断会报告 `alignment_collapsed`，宽度足够时报告 `alignment_active`。共享同一物理行的关系共同使用宽度预算，也共同回退。

```sh
claude-statusline config alignment list
claude-statusline config alignment set summary --columns 'instance:ROW1_MODEL,instance:ROW2_MODEL;group:ROW1_USAGE,group:ROW2_USAGE'
claude-statusline config alignment remove summary
```

将大写占位符替换为实际单位 ID。逗号连接同列成员，分号分隔各列。普通组件／组复制不自动加入对齐；完整方案复制和主区导入保持引用与单位一致。

删除、移动、解组或调整行／布局模式可能使关系失效。编辑器可在结构审阅中展示完整有效候选及受影响关系 ID：**A** 将操作与修复一起接受为一次可撤销编辑，**Q** 或 Escape 取消且不改变草稿。草稿变化后提案失效。CLI 默认拒绝未经接受的修复，先预演再明确接受：

<!-- docs-example: alignment-review -->
```text
claude-statusline config instance main remove INSTANCE_ID --dry-run
claude-statusline config instance main remove INSTANCE_ID --expected-revision TARGET_REV --accept-alignments ALIGNMENT_IDS
```

将 `INSTANCE_ID` 替换为所选实例，其他占位符使用返回的 `expected_revision` 和准确的逗号分隔修复关系 ID。`config group` 和 `config layout` 支持相同审阅参数。候选无效、修订变化或修复列表不匹配时，拒绝操作并保留已保存配置；也可以自行修改或移除关系。[结构审阅详情](DRAFT_HISTORY.zh-CN.md#结构调整与对齐)。

默认布局不启用对齐；`quota-cost` 等完整方案包含显式对齐关系，应用前应审阅候选。

## 自适应指标与连续背景

自适应指标在保持自定义标签、图标及百分比含义的同时参与宽度适配；自动布局保留正常换行。连续背景仅用于启用颜色的 Powerline，spacer 和显式背景打断渐变区间，对齐留白保持无色。完整选项和绘制规则见[外观指南](APPEARANCE.zh-CN.md#自适应指标)及[连续行背景](APPEARANCE.zh-CN.md#连续行背景)。

使用[完整方案](SCHEMES.zh-CN.md)选择布局示例并审阅候选。方案不授予来源权限；当前规则见上方及[外观控制](APPEARANCE.zh-CN.md#自适应指标)；原始 v3.14.0 场景及其兼容性证据见[历史实现与场景记录](development/history/deliveries/adaptive-row-scenarios.zh-CN.md)。

## CLI

命令使用与编辑器相同的配置校验与事务。`main`、`subagent` 表示作用域。
实例 ID 的具体格式无需解析，可通过 `list --json` 获取；类型名称和 ID 均不翻译。

```sh
claude-statusline config preset left-right
claude-statusline config instance main list --json
claude-statusline config instance main copy context-remaining
```

实际执行 `config preset` 写入时，已安装的状态栏须归本工具管理。见[配置操作的前置条件](reference/cli.zh-CN.md#操作目标前置条件与效果)。

复制命令在保存结果后输出新 ID。将下列 `INSTANCE_ID` 替换为实际值：

```sh
claude-statusline config instance main set INSTANCE_ID label 上下文
claude-statusline config instance main set INSTANCE_ID max-width 24
claude-statusline config instance main disable INSTANCE_ID
claude-statusline config instance main enable INSTANCE_ID
claude-statusline config instance main move INSTANCE_ID --after git
claude-statusline config instance main remove INSTANCE_ID
claude-statusline config instance main add text --text '项目 ◆'
```

`add TYPE_ID [--after INSTANCE_ID] [--text TEXT]` 未指定参照时追加到末尾；
`copy INSTANCE_ID` 紧接原实例插入，源实例属于分组时插到整组之后；`move` 必须且只能指定 `--before` 或 `--after`。
`set` 支持已有组件选项，包括 `tokens`、`context-window-size` 等支持的数值组件的 `number-format`，以及文字组件的 `text` 内容。将作用域改为 `subagent` 即可编辑其单行模板。

主状态栏可使用 `config layout --by-instance explicit ROW...` 指定行，每个参数以逗号分隔 ID。
全部已配置实例（包括禁用项）必须按实例顺序各出现一次。也可以在编辑器中调整行边界。
例如刚应用、尚未修改的左右布局预设可执行：

```sh
claude-statusline config layout --by-instance explicit model-with-effort,git,spacer,context-remaining
```

旧类型命令继续支持唯一匹配的指标，遇到多个匹配时明确报错。
批量类型选择、排序和布局命令不接受含重复类型、文字或留白的配置，请改用实例命令或编辑器，
以完整保留布局。类型目录 JSON 新增 `instance_ids`、`enabled_instance_ids`、`instance_only`；
没有唯一启用位置时，`position` 为 null。

在显式行或组件组合中，按唯一类型启禁用会保留已有位置。简单自动布局的旧类型选择仍沿用启用时追加到末尾的行为；实例启禁用命令始终保留位置。

## 迁移、导入导出与恢复

显示配置保存有序实例、分组、可选显式行对齐、自适应呈现和逐项图标选择。两个编辑器要求 TypeScript 后端与 Native 资源相匹配。可移植配置与方案外层格式、界面偏好及运行时观测协议分别独立演进。[协议与 schema 版本](reference/cli.zh-CN.md#协议与-schema-版本)

旧显示 schema 在内存中规范化，每个作用域内的规范类型 ID 作为确定性迁移身份。
启用顺序、显式行、语言和已禁用类型的自定义选项均保留。
读取、预览和导入审阅保留已保存文件。实际写入通过既有备份及原子事务保存所需格式。

导出保留 ID、选项和行引用。导入审阅区分新增、移除、启停、排序和选项变化；接受导入只替换
草稿，保存仍检查最初读取的配置版本。其他编辑器已修改配置时，需先协调或重新加载。

降级前先保存兼容的显示和 Profile 文件，或用 `recover --restore-config BACKUP_ID` 恢复适用备份。计划再次升级时可先导出现有设置。引入组件实例之前的格式无法表达重复实例和弹性布局。具体步骤见[版本兼容](USER_GUIDE.zh-CN.md#版本兼容)。

## 相关指南

- [外观](APPEARANCE.zh-CN.md)
- [内置显示方案](SCHEMES.zh-CN.md)
- [草稿历史与复用](DRAFT_HISTORY.zh-CN.md)
