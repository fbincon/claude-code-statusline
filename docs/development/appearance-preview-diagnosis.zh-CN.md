# 外观、样例场景与显式文件诊断

[English](appearance-preview-diagnosis.md) | **简体中文**

本页说明外观归属、确定性预览场景与显式文件诊断。原始实现与发布证据见[交付记录](history/deliveries/appearance-preview-diagnosis.zh-CN.md#外观样例场景与显式文件诊断)。

## 职责与行为

Core 维护主题注册表、渐变预设、会话内预览选择、配色候选、文件诊断展示及渲染决策。Platform 保留有界只读文件访问；CLI 解析指定文件并编排诊断。双编辑器适配相同纯状态。原生投影仅发送可见文本和样式片段，候选、场景定义和完整报告留在宿主。

八个主题保留 `classic`、`dark`、`light`、`terminal`，新增 `ocean`、`ember`、`slate`、`blossom`。十一个渐变保留原有三个，新增 `glacier`、`lagoon`、`flame`、`copper`、`steel`、`sage`、`petal`、`twilight`。预设保存展开后的 RGB 色标。颜色候选先预览，接受仅改变显示草稿；显示 Save 与宿主偏好及来源授权继续独立。

确定性场景为当前草稿、快速预设、候选或比较对象提供样例观测。正常和少量子代理场景各有一个运行中、一个已完成的代理。大量子代理场景共 24 个代理，其中 12 个在运行。零值和子代理已全部结束场景提供已完成行，活动数为零。无子代理场景没有子代理行。主标签和活动子代理数使用同一套场景观测。[场景标识](../reference/cli.zh-CN.md#方案与项目)

Ctrl+V 切换场景，Ctrl+W 切换自动／40／80／120 列，Ctrl+N 推进预览行。实际宽度不超过预览空间。切换场景保留草稿和采集器设置。返回结果须与当前预览对象、场景和有效宽度一致才会采用。

Core 根据实际预览请求计算输入和设置来源标签、列宽及内边距。主栏内边距受传入列宽限制，至少为内容留出两列。子代理行的宿主内边距为零。CLI 命名方案预览使用固定样例和零列宿主内边距。编辑器按审阅中的候选、草稿或对照页中已保存快照的内边距排版。

`diagnose_file` 使用当前草稿、所选作用域、可选采集时间读取明确指定的路径，默认 `include_local:false`。已有 CLI `diagnose` 保留默认加入缓存及 `--input-only` 开关。文件操作不保存、不采集、不修复、不启动来源。报告标明来源、输入／诊断时间、会话身份和证据范围。两种编辑器都可用 Ctrl+G 从报告返回表单，再返回原编辑页面。外部终端还可使用 Esc。

在报告中按 R，根据上次报告解析出的路径、当时的草稿及目标标签、作用域、可选输入时间和证据选项再次发起只读请求。宽度取按键时的可见报告宽度。可见报告只接收当前请求的结果。失败时状态显示错误，报告保留上次成功的详情、渲染输出及诊断时间。参见[文件诊断操作](../DIAGNOSTICS.zh-CN.md#在双编辑器中诊断文件)。

## 接口与兼容

主题、样例预览与文件诊断使用当前显示 schema 和编辑器协议。预览与逐项说明可带 `scenario` 元数据。文件诊断可逐行附带 `style_reasons`，提供稳定原因码及背景主实例身份。Portable／profile 封装、来源存储、runtime 和 UI preferences 保持各自版本。旧 schema 读取只在内存中规范化，显式保存保留备份／迁移；旧 schema 不接受新主题。升级时安装匹配的前后端资源；降级前恢复兼容备份。当前接口版本见 [CLI 参考](../reference/cli.zh-CN.md#协议与-schema-版本)；历史引入值见[交付记录](history/deliveries/appearance-preview-diagnosis.zh-CN.md#验证与交付)。

样式原因来自生产渲染，区分颜色关闭、背景渐变不适用、组主实例控制背景、阈值前景、ANSI 转换及中性背景对比度保护。样例证据始终是合成数据，不证明现场可用性。文件诊断保留既有的历史时间过滤和逐代理证据规则。

完整的[交付记录](history/deliveries/appearance-preview-diagnosis.zh-CN.md#外观样例场景与显式文件诊断)已归入开发历史。下方链接直达迁移章节。

- <a id="验证与交付"></a>[验证与交付](history/deliveries/appearance-preview-diagnosis.zh-CN.md#验证与交付)
- <a id="源码与必需门禁"></a>[源码与必需门禁](history/deliveries/appearance-preview-diagnosis.zh-CN.md#源码与必需门禁)
- <a id="本地观察与测试机恢复"></a>[本地观察与测试机恢复](history/deliveries/appearance-preview-diagnosis.zh-CN.md#本地观察与测试机恢复)
- <a id="已发布渠道"></a>[已发布渠道](history/deliveries/appearance-preview-diagnosis.zh-CN.md#已发布渠道)
