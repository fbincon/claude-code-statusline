# 扩展实现与验收

[English](extensions.md) | **简体中文**

本页说明扩展注册、校验、数据源管理、命令执行与链接处理契约。配置与示例见[扩展指南](../EXTENSIONS.zh-CN.md)；原始实现与发布证据见[交付记录](history/deliveries/extensions.zh-CN.md#扩展实现与验收)。

## 职责与契约

- core 验证独立版本的数据源、标量观测、范围、受限 JSON Pointer 与新鲜度。显示引用使用不透明本机绑定，便携导入导出明确清除绑定 ID。
- 现有组件目录统一声明受影响组件的能力，共享表单、CLI 字段校验及配置解释使用相同描述；旧有无作用格式覆盖保持可读。
- 平台适配器限制文件读取及进程输出。POSIX 使用进程组，Windows 使用关闭即终止的 Job Object。[Windows 监督程序](../../packages/platform/src/windows-source-exec.ts)在[创建进程时就将它加入作业](https://devblogs.microsoft.com/oldnewthing/20230209-00/?p=107812)，只允许[继承三个标准流的句柄](https://learn.microsoft.com/en-us/windows/win32/api/processthreadsapi/nf-processthreadsapi-updateprocthreadattribute)，核验作业归属后才恢复执行。启动期间发生超时时，即使工具仍处于挂起状态，关闭作业也能终止它。监督程序不把参数拼进 Shell 代码。
  POSIX 通过 `execve` 交接执行，避免 `execvp` 在无法识别可执行格式时隐式回退至 `/bin/sh`；旧 Node 运行时也使用相同规则，参见 [exec 接口契约](https://man7.org/linux/man-pages/man3/exec.3.html)。
  Windows 监督程序使用独立 Node 进程和现有原生适配器，避免每条命令启动 PowerShell 并编译 C#。用户命令通过独立序列化的环境块获得最小环境及调用方的 HOME，不继承完整宿主环境。包管理先进入独立恢复副本再加载原生代码，替换原安装时不会锁住自身适配器。
- cli 管理独立注册表事务、有时限的刷新任务、修订检查、观测缓存和 GitHub 查询。每个任务有独占执行标记、期限、取消状态与源修订。渲染不启动刷新；本地 JSON 渲染可维护最近有效值缓存。并发观测在本地锁内重新检查已有发布，再合并结果。发布发生冲突时可以重读来源。新鲜度仍使用来源提供的观测时间，诊断只读且不发布缓存。
- 自动刷新先检查已获批准的来源需要哪些输入，再按需查询仓库。只需要会话的命令不查询分支。调度器记录已核验的字段，在派发前复核授权和租约。命令返回 `unsupported` 且值为 null 时，撤回该上下文的旧值。普通超时仍可显示上次的成功值。
- 调度器持有配置锁时登记新自动任务，再启动工作进程。读取失败时不能认定没有任务在运行。完整读出后若发现 UTF-8、JSON 或任务结构无效，会跳过该条记录。前台时间不足时，即使目录很小，后台扫描也能保存进度。[任务历史检查](../../packages/cli/test/source-job-directory.test.ts)
- 布局迁移会核验两套路径中的来源租约和作业占用记录。工作进程仍活跃或无法核实时，迁移会暂缓切换。迁移保留已保存的授权、原始作业记录及观测。读取器根据所选布局中的记录重建派生的终态作业索引。参见[迁移与来源存储](../EXTENSIONS.zh-CN.md#新鲜度分享与链接)。
- 双编辑器复用同一数据源状态机，前端只适配绘制与通信。源保存、显示 Save 和宿主 Apply 分开。绑定检查共用组件和来源的类型规则。已保存的不兼容引用仍可编辑，渲染与显示诊断按不支持的绑定处理。
- 链接目标附着于带样式的字素与预览片段，截断和换行重新构造闭合 OSC 8 区间；分隔符与装饰不继承前一链接。外部输入不能注入原始控制序列。

完整的[交付记录](history/deliveries/extensions.zh-CN.md#扩展实现与验收)已归入开发历史。下方链接直达迁移章节。

- <a id="已完成的验收与交付"></a>[已完成的验收与交付](history/deliveries/extensions.zh-CN.md#已完成的验收与交付)
- <a id="源码与自动化门禁"></a>[源码与自动化门禁](history/deliveries/extensions.zh-CN.md#源码与自动化门禁)
- <a id="安装行为与证据边界"></a>[安装行为与证据边界](history/deliveries/extensions.zh-CN.md#安装行为与证据边界)
- <a id="公开交付"></a>[公开交付](history/deliveries/extensions.zh-CN.md#公开交付)
- <a id="修正与恢复"></a>[修正与恢复](history/deliveries/extensions.zh-CN.md#修正与恢复)
