# 草稿历史、结构审阅与配置复用

[English](DRAFT_HISTORY.md) | **简体中文**

安装后可使用任一编辑器或 CLI；历史属于当前编辑会话和编辑目标。

两种编辑器默认都用 **Ctrl+R** 重做，历史为空时会显示提示。在组件目录的类型或实例列表中，也可以用当前的撤销和重做键。若 Client 中已有的目录返回键占用了其中一个键，请用页脚显示的替代键。[键盘操作](EDITORS.zh-CN.md#keyboard-controls)

在设置中选择**变更与历史**，或按 **Ctrl+T** 打开该页。页内默认用 **U** 撤销、**R** 重做。改键后，在[快捷键面板](EDITORS.zh-CN.md#customize-keyboard-shortcuts)选中动作并按 `?`，可对照主列表、目录和历史页的实际按键。文本输入、分类选择、其他选择器和管理器处理各自的按键。结束输入或关闭这些子页面后，可以在原列表或表单继续使用草稿历史。

内置 Client 使用 Ctrl+/ 或 Ctrl+_ 撤销。在 Unix 上，Claude 可能在 Client 收到 Ctrl+Z 前挂起整个进程，本机 2.1.312 已观察到这一行为。外部编辑器通过终端原始输入接收 Ctrl+Z 并执行撤销。[Claude 终端冲突说明](https://code.claude.com/docs/en/keybindings#terminal-conflicts)

## 历史与变更审阅

每次确认的组件、表单、颜色、布局、分组、预设或导入操作计为一步。在目录中新增实例或切换启用状态也按时间顺序计入这份历史，因此在目录内可以撤销此前在其他编辑页面做出的修改。在组件表单内撤销或重做时，保留仍存在的选中实例和字段。数值输入可以临时预览。Enter 确认只记一步，取消恢复原值。无变化操作和取消审阅不新增记录。撤销后重新编辑会清除重做分支。

历史仅属于当前编辑会话与目标，最多保留 100 步、16 MiB 序列化快照。超限会移除最早记录并提示。确认保存显示配置或明确丢弃并重载会建立新边界，重新打开编辑器没有旧历史。撤销不会改变已保存的快捷键、界面语言、数据源授权、命令执行和 Claude 独立 Apply 的结果。

审阅从“已保存基线 → 草稿”开始。翻阅时比较方向持续可见。Enter 展开区段，Page Up/Down 翻阅详情。样例用生产渲染器和固定观测展示当前比较对象。切换比较对象时加载对应样例。导出只写入你选择的文件。

## 并发修改与未知保存

保存冲突保留草稿和历史。**C** 再次读取当前编辑目标的配置。读取成功后，用 **Tab** 在“基线 → 草稿”“基线 → 当前文件”“当前文件 → 草稿”之间切换。要查看重试将覆盖的内容，打开**当前文件 → 草稿**并展开相关区段。**E** 将草稿导出到新的便携文件，并清除机器授权绑定。C 和 E 是默认键，实际按键与可用操作以当页为准。

在导出表单中按 Enter 可写入新文件。目标已存在或无法写入时，表单会在路径旁给出原因。修改路径后可再次按 Enter。导出成功后，显示草稿的保存状态与导出前一致。

明确选定的用户默认、命名方案或项目目标发生并发修改时，直接打开此冲突审阅。写入已被拒绝，结果明确：本地草稿与另一编辑器已保存的配置都保留。审阅中读取当前目标失败，不会把已知拒绝变为保存结果未知。

**L** 请求丢弃并重载，须再按 Enter 明确确认。读回同一目标和安装后，可按 **K** 采用审阅中的修订并返回原编辑页面。结果会标出目标和草稿是否待存。有待存差异时，按页面显示的保存键显式重试，也可按提示重新查看将覆盖的差异。再次发生并发修改时仍会拒绝旧修订。目标变化后，先选择继续编辑的目标再保存。[项目目标选择](PROFILES.zh-CN.md#选择编辑目标)

保存结果未知时，草稿和历史变更冻结，直到现有已保存状态检查给出明确结果。仍可比较和导出。重试及重载都不能绕过归属、修订、事务或恢复检查。

## 结构调整与对齐

删除被引用组件、解组、把对齐实例组成组或修改行布局，可能打开结构审阅。页面列出受影响关系，并预览完整有效候选。失效引用及不足两个引用的列会被移除；仍违反同行、spacer 侧向或顺序约束的关系会明确建议移除。无关关系保留，不猜测替代组件。

**A** 将结构操作及引用修复一起接受为一次可撤销操作，**Q** 或 Escape 取消。草稿变化后提案失效。CLI 结构命令保留默认拒绝行为，提供明确审阅：

<!-- docs-example: alignment-review -->
```text
claude-statusline config instance main remove INSTANCE_ID --dry-run
claude-statusline config instance main remove INSTANCE_ID --expected-revision TARGET_REV --accept-alignments ALIGNMENT_IDS
```

将 `INSTANCE_ID` 替换为所选实例，`TARGET_REV` 与 `ALIGNMENT_IDS` 使用返回的 `expected_revision` 和准确的逗号分隔修复关系 ID。`config group`、`config layout` 提供相同控制，最终修订检查在配置锁内执行。候选无法满足结构规则、修订变化或修复列表不匹配时，保留已保存配置；取消编辑器审阅则保留原草稿。

## 复制视觉样式

打开目标组件详情中的**复制／粘贴视觉样式**，选择当前草稿、便携文件、方案导出文件或已保存方案作为来源，再选择来源组件及要复制的视觉字段。审阅时核对来源和目标的名称、作用域及实例序号。不兼容字段可见但不可勾选。

复用文件时，按 Enter 读取输入的路径。读取失败时，表单显示原因并保留路径供修改。较长的错误可用 Page Up/Down 翻阅。

白名单包含前景／背景色、两类渐变、标签、图标及支持的格式覆盖，来源继承值会恢复目标继承。目标指标类型、数据源绑定、文字内容、顺序、优先级、宽度及可见性保留。审阅差异后按 **A** 接受。零差异复制不新增历史。如果结果显示仍有待存修改，按提示返回编辑页，再按保存键。

```bash
claude-statusline config import source.json \
  --style-from main:source --style-to main:destination \
  --style-fields foreground,background,label --dry-run
```

实际应用时重复同一选择，并增加审阅返回的 `--expected-revision TARGET_REV --source-revision SOURCE_REV`。来源文件或目标修订变化均会拒绝。单方案文件使用 `--profile-file`，或对应的 `config profile import` 入口。目标参数为 `--user`、`--profile NAME` 或 `--project PATH`。

## 复用完整分组

设置中的**复用完整分组**会为所选组的组件、分组及对齐关系分配新 ID，保留主组件、联动可见性、共享 Powerline 背景和必要行／spacer。已有显式行保留，导入片段追加在后。

审阅保留所选来源、目标和作用域。已存方案为空时，可返回选其他来源。当前作用域没有组时，可切换作用域或选择含组的来源。

组外引用必须明确处理：**X** 在待审阅、扩选依赖和排除组外对齐之间切换。需要自动转显式布局时，**L** 单独允许转换。没有这些明确选择时，不完整候选不能接受。**Tab** 切换 ID／依赖与语义差异，两者均可翻页。**A** 接受为一次草稿操作，**Backspace** 返回选择。

```bash
claude-statusline config import source.json --groups main:group-id \
  --references expand --explicit-layout --dry-run
```

实际应用同样需要审阅返回的目标修订及来源修订。跨配置导入清除本机来源绑定，并列出未解决引用。接受后按 **B** 打开现有来源管理器，明确选择类型、作用域兼容的本机来源，也可暂时保留未绑定。绑定不会启用来源、批准自动执行或触发刷新。同一草稿内的普通整组复制保留既有本地绑定行为。

另见[组件组合](COMPOSITION.zh-CN.md)、[外观](APPEARANCE.zh-CN.md)、[来源](EXTENSIONS.zh-CN.md)、[CLI 参考](reference/cli.zh-CN.md)及[终端示例与来源记录](images/draft-history-reuse/README.zh-CN.md)。

## 历史截图说明

v3.13.0 Native 简中界面的此入口曾未翻译（[#180](https://github.com/fbincon/claude-code-statusline/issues/180)）；[v3.14.0 已修复并验证实际样式／分组／历史入口](development/history/deliveries/draft-history-and-reuse.zh-CN.md)。历史截图保留原软件包身份。
