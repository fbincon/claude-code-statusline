# 本地数据源、GitHub 检查与链接

[English](EXTENSIONS.md) | **简体中文**

扩展能力按需启用。显示组件引用本机注册的数据源；添加组件、导入方案、选择项目都不会自动启用源。外部值不计入官方任务、token 或费用总量。

## 文档导航

- [数据源、组件与权限](#数据源组件与权限)
- [使用两个编辑器配置](#使用两个编辑器配置)
- [本地 JSON 数据源](#本地-json-数据源)
- [GitHub PR 与 CI 检查](#github-pr-与-ci-检查)
- [命令数据源](#命令数据源)
- [自动刷新与执行](#自动刷新与执行)
  - [GitHub 自动刷新](#github-自动刷新)
  - [命令自动执行](#命令自动执行)
  - [共享租约与失败处理](#共享租约与失败处理)
- [Windows 路径与 PowerShell](#windows-路径与-powershell)
- [新鲜度、分享与链接](#新鲜度分享与链接)
  - [过期、陈旧值与分享](#过期陈旧值与分享)
  - [已验证链接](#已验证链接)
- [操作与故障排查](#操作与故障排查)
  - [可读状态与已保存检查详情](#可读状态与已保存检查详情)
  - [故障排查](#故障排查)
  - [绑定清单与清理](#绑定清单与清理)
- [接口兼容](#接口兼容)
- [相关指南](#相关指南)

<a id="注册启用绑定与执行"></a>

## 数据源、组件与权限

**数据源定义**是描述可选值来源及其适用项目、会话或代理的本机保存记录。编辑定义会产生新的**审核修订**；**启用**授权该准确修订。**绑定**将兼容显示实例关联到数据源。**任务**是一次有时限的刷新，**观测**是其缓存结果；**TTL** 与**新鲜度**描述结果可用的时长。**自动策略**单独允许适用活跃会话按间隔刷新；**租约**是会话维持自动工作的可续期声明。**身份／上下文**是限定数据源范围的项目、worktree、会话、代理、分支和 HEAD 组合。

| 操作 | 效果 |
| --- | --- |
| 注册／编辑 | 保存本机源定义，保持停用，等待审查 |
| 审查并启用 | 授权准确的来源修订；本身不启动命令或 GitHub 请求 |
| 绑定组件 | 将兼容显示实例关联到源；编辑器中的绑定随显示草稿保存 |
| 手动刷新 | 明确启动或加入一个有时限的任务 |
| 审查自动策略 | 单独允许适用活跃会话按间隔刷新；与显示保存独立 |

导入方案和项目绑定不能授予这些权限。

## 使用两个编辑器配置

打开 **设置 → 数据源**，或在文本输入框之外按 **Ctrl+Y**。选择添加数据源，再选择本地 JSON、GitHub 或命令类型。星号标出必填项，校验失败时焦点移到对应字段。对于内容为 `{"value":42}` 的 JSON 文件，输入该文件的路径，取值规则保留默认的 `/value`。Tab 或 Enter 移动到下一字段。使用表单保存键（默认 Ctrl+S）将数据源保存为停用状态。命令参数使用 JSON 数组，输入映射使用 JSON 对象。

保存前若有其他写入者修改了来源库，冲突复核会保留已填字段。按提示的重读键（默认 R）读取最新来源库。如果当前来源也已修改，先对照已存值和自己的编辑。继续时保留自己改过的字段，其他字段采用最新值，再用表单的保存键提交审阅过的修订。离开复核的确认默认保留输入。原来源已删除时，仍可在复核中查阅已填值。新增来源的 ID 已被占用时，请换一个 ID。

在来源列表、操作、观察和绑定页，可用名称和 ID 区分同名来源。对停用的来源选择“审查并启用”，检查解析后的文件或程序路径、GitHub 仓库或命令参数和输入映射，以及作用范围。滚动可查看完整详情。按 Enter 保存当前修订的授权。编辑数据源会撤销授权，需要再次审查。启用本身不会执行命令或查询 GitHub。[自动策略](#自动刷新与执行)需单独审核。

通过主栏或子代理页面的组件选择器添加 `external-value`、`github-pr` 或 `github-ci`。使用“绑定到组件”选择兼容实例，核对所选实例的启停和旧来源、新来源。Tab 查看完整实例和来源详情，Ctrl+G 回到原选中行，在列表上按 Enter 确认绑定。如果已有此类组件，先核对来源所需的项目、会话或代理范围。绑定会创建或复用本机注册表中的映射，“解除组件绑定”清除显示草稿内的引用。成功提示出现后，可直接按页面显示的**保存**键写入组件变更。默认情况下，外部 Ctrl+S 保存并退出，内置 S 保存并继续。停用来源仍需启用后才能提供值。来源定义和授权独立于显示草稿保存。

两种编辑器和 `source bind` 都允许 `external-value` 绑定 JSON 和命令来源，主状态栏的 `github-pr` 和 `github-ci` 绑定 GitHub 来源。已有不兼容引用可在编辑器中修复。打开引用所属的显示目标，解除组件绑定或改绑兼容来源，然后保存。

对已启用的来源选择“立即刷新”，可启动或加入一个有时限的任务。来源操作、观测详情或已保存的检查页面打开时，两端编辑器都会跟踪进度。页面按同一任务 ID 查询，任务完成后读取已发布的观测。超时仍是暂定结果时，编辑器会降低读取频率，等待执行器发布最终记录。用当页显示的按键（默认 U）暂停或继续跟踪。暂停时仍可按重读键单次读取本机已保存的状态。如果任务结束时选中行显示**操作已不可用**，重新选中可用操作后再按 Enter。详见[进度操作](EDITORS.zh-CN.md#follow-task-and-job-progress)。

按 Ctrl+G 从详情返回当前来源的操作页，再按一次返回来源列表。打开列表、返回列表或使用列表的重读键时，编辑器会更新来源定义，并按 ID 保留所选来源。外部编辑器检测到当前列表有变化时会提示重读。在你操作前保留原选择和草稿。退出列表时，编辑器释放自己的刷新需求。其他消费者或适用的自动租约可以让任务继续执行。

<a id="本地-json"></a>

## 本地 JSON 数据源

数据文件示例：

```json
{"value":0,"observed_at":"2026-10-23T08:00:00Z"}
```

将以下定义保存为 `queue-source.json`，路径替换为实际绝对路径：

<!-- docs-example: local-source -->
```json
{
  "kind": "json",
  "name": "队列",
  "scope": {"project": null, "session": null, "agent": null},
  "ttl_seconds": 300,
  "settings": {
    "path": "/absolute/path/queue.json",
    "pointer": "/value",
    "observed_at_pointer": "/observed_at",
    "unit": "项"
  }
}
```

注册、审查、启用并绑定：

```bash
claude-statusline source add queue --file queue-source.json --json
claude-statusline source review queue --json
claude-statusline source enable queue --review REVIEW_REVISION --json
claude-statusline config instance main add external-value
claude-statusline source bind queue --instance INSTANCE_ID --scope main --json
```

使用前述命令实际返回的 `review_revision` 和实例 ID。`source bind` 保存所选显示目标，可通过 `--profile NAME` 或 `--project PATH` 指定目标。`--config-dir PATH` 放在 `source` 后面。路径支持空格和中文。

JSON Pointer 支持对象键和数组索引；`~0` 代表 `~`，`~1` 代表 `/`，不支持表达式或脚本执行。值必须为字符串、有限数值或布尔值。缺失/null 与 `0`、`false`、空字符串有不同含义。

文件上限为 1 MiB，拒绝链接、设备、FIFO、无效 JSON 和读取中变化的文件；建议生产工具通过原子替换写入。若文件包含 `version`，必须为 `1`；若包含 `source_id` 或 `scope`，必须匹配注册项和当前上下文。

渲染仅读取已选中且已启用的 JSON 源，同一帧中的重复实例共享观测。缺少观察时间时标记新鲜度未知。读取失败时可以显示最近发布的有效值，并明确标注错误。并发读取按顺序发布缓存。停用会阻止之后的外部文件读取。

<a id="github-pr-与-ci"></a>

## GitHub PR 与 CI 检查

沿用仓库主机上已有的 `gh` 登录；此功能不登录或切换账号。在项目／worktree 中检查当前账号及分支：

```sh
gh auth status --hostname github.com
git rev-parse --show-toplevel
git branch --show-current
git rev-parse HEAD
```

按分支查询时会查找所选仓库中的开放 PR，PR 的 head 提交必须与本地 HEAD 一致。将下方 `/absolute/project`、`owner/repository` 和 `your-gh-login` 替换为工作树的绝对根目录、仓库及已认证账号，将完整定义保存为 `forge-source.json`。

<!-- docs-example: github-source -->
```json
{
  "kind": "github",
  "name": "项目检查",
  "scope": {
    "project": "/absolute/project",
    "session": null,
    "agent": null
  },
  "ttl_seconds": 300,
  "settings": {
    "host": "github.com",
    "repository": "owner/repository",
    "branch": null,
    "account": "your-gh-login",
    "pr": null
  }
}
```

新建来源默认跟随当前检出分支。在 JSON 中填写 `"branch": null`，或在任一编辑器中将「PR 源分支」留空。要固定来源，请填写准确的 PR 源分支名，例如 `feature/example`。源分支是 PR 提交改动的分支。固定为 `main` 时，查询从 `main` 发起的 PR。若多个开放 PR 共用源分支，请固定该分支，并将 `pr` 设为要查看的 PR 编号。

注册后审阅返回的定义，使用准确的 `review_revision` 启用。添加两个主栏组件，分别用返回的实例 ID 绑定：

<!-- docs-example: github-workflow -->
```text
claude-statusline source add forge --file forge-source.json --json
claude-statusline source review forge --json
claude-statusline source enable forge --review REVIEW_REVISION --json
claude-statusline config instance main add github-pr
claude-statusline source bind forge --instance PR_INSTANCE_ID --scope main --json
claude-statusline config instance main add github-ci
claude-statusline source bind forge --instance CI_INSTANCE_ID --scope main --json
claude-statusline source refresh forge --project '/absolute/project' --json
claude-statusline source diagnose forge --project '/absolute/project' --json
```

将 `REVIEW_REVISION`、`PR_INSTANCE_ID` 和 `CI_INSTANCE_ID` 替换为实际命令结果。这些命令保存用户默认；最终的 `source bind` 与显示目标写入要求归属本工具的安装，部分 `config` 写入可在安装前完成。绑定时先完成[设置](SETUP.zh-CN.md)。全程使用同一配置目录，可通过 `source --config-dir PATH ...` 和 `config --config-dir PATH ...` 明确指定。

若项目已绑定命名方案，请编辑并绑定该目标，而不是独立的用户默认；参见[编辑目标](PROFILES.zh-CN.md#选择编辑目标)。

符合条件的分支和提交首次刷新前，诊断显示 `not_refreshed`。刷新成功后查看观测和检查汇总，再在该项目的状态栏中查看缓存结果。来源在已审核的主机与仓库查询适用分支，并核对 PR 源分支引用和提交是否与本地检出一致。`no_pr` 和 `no_checks` 表示查询成功且无 PR 或无检查。`github-pr` 和 `github-ci` 为独立于宿主 `pr` 的组件。

跟随模式切换分支后，已审核的自动刷新可查询新检出的分支。手动刷新可运行 `claude-statusline source refresh forge --project /absolute/project --json`。检出其他分支时，固定来源会显示分支不匹配及其固定分支。要改用跟随，编辑原来源并将 `branch` 和 `pr` 设为 `null`，审阅并启用新修订。原组件绑定继续有效。若使用自动刷新，请再次审核自动策略。[GitHub 自动刷新](#github-自动刷新)

默认手动刷新，总时限为 30 秒；渲染读取已发布观测，不运行 `gh`。缓存身份包含项目/worktree、账号、主机、仓库、分支、HEAD 和本地认证上下文。身份变化会使旧结果失效。凭据留在 `gh` 的认证机制中，不写入源配置、导出或诊断。

检查摘要区分失败、等待、通过、取消、跳过、未知、无检查、无 PR。失败优先于等待；通过要求至少一项成功，且没有失败、等待、取消或未知项。全部跳过仍显示跳过。该结果总结已观测检查，不代表 GitHub 合并资格或分支保护结论。

<a id="命令"></a>

## 命令数据源

此只读示例使用已安装的 Node 输出 `42`。将两处项目路径替换为实际存在的绝对目录，将完整定义保存为 `answer-source.json`：

<!-- docs-example: command-source -->
```json
{
  "kind": "command",
  "name": "示例答案",
  "scope": {
    "project": "/absolute/project",
    "session": null,
    "agent": null
  },
  "ttl_seconds": 300,
  "settings": {
    "executable": "node",
    "args": [
      "-p",
      "String(42)"
    ],
    "cwd": "/absolute/project",
    "input": {},
    "output": "text",
    "timeout_ms": 5000
  }
}
```

启用前审阅解析后的程序路径和参数，再绑定 `external-value` 实例并明确执行：

<!-- docs-example: command-workflow -->
```text
claude-statusline source add answer --file answer-source.json --json
claude-statusline source review answer --json
claude-statusline source enable answer --review REVIEW_REVISION --json
claude-statusline config instance main add external-value
claude-statusline source bind answer --instance INSTANCE_ID --scope main --json
claude-statusline source refresh answer --project '/absolute/project' --json
claude-statusline source diagnose answer --project '/absolute/project' --json
```

使用返回的 `review_revision` 和实例 ID，沿用上文同一归属安装及配置目录。启用／绑定不会执行命令。刷新前结果为 `not_refreshed`；刷新成功后任务完成，诊断显示有效文本值 `42`，已绑定组件在匹配项目中显示该值。失败时检查任务／观测原因，不把缺失输出视为零。手动检查成功后，自动执行仍需另行审阅才会开启。

保存时解析可执行程序位置，执行时使用字面参数，不经过 Shell。无法识别可执行格式的文本会失败，不会隐式转入 Shell。脚本需明确指定解释器。更改程序、参数、路径或输入后必须重新审查启用。

stdin 是仅包含选定映射的 JSON 对象。可用字段为 `project`、`session`、`agent`、`branch`、`head`，例如 `{"working_project":"project"}`；默认对象为空。子进程只继承必要系统环境，不自动接收模型或托管平台凭据。命令以当前用户权限运行，这不是操作系统沙箱。

文本输出清理为单行，以执行结束时间作为观察时间。`output: "json"` 要求输出下列独立版本契约的全部字段：

```json
{
  "version": 1,
  "source_id": "command-source-id",
  "scope": {"project": "/absolute/project", "session": null, "agent": null},
  "observed_at": "2026-10-23T08:00:00Z",
  "state": "valid",
  "value": 42,
  "unit": null
}
```

状态为 `valid`、`missing`、`partial`、`error` 或 `unsupported`；有效结果必须包含标量值。`observed_at` 可为 null，表示新鲜度未知。超时默认 5 秒，可配置 100 毫秒至 30 秒；stdout/stderr 总量上限 1 MiB。超时、取消、非零退出、输出超限及格式错误分别记录，同时终止后代进程，防止其保留管道。

如果命令已无法确认所请求数据的归属，返回 `"state": "unsupported"` 且 `"value": null`，即可撤回该上下文上一次成功的值。即使下一次请求超时，也不会再显示这个旧值。仅暂时缺少数据且之前的值仍适用时，使用 `missing`。

手动调用方仍保留需求时达到执行时限，任务记录为失败、原因 `timeout`，保留实际可用的执行诊断，并发布可供 `source diagnose` 检查的错误观测。仅仅达到 deadline 不表示调用方取消。明确取消或释放全部适用消费者仍独立处理，过时的来源修订或上下文身份不能发布结果。

`source refresh ID` 等待完成；`--no-wait` 返回任务 ID，供 `source status JOB_ID` 和 `source cancel JOB_ID` 使用。中断等待中的 CLI 仅释放自身消费者；`--no-wait` 返回后仍保留需求至完成或原 deadline 的超时结果发布。命令源同一时间只运行一个刷新。GitHub 按来源修订和上下文身份合并刷新；手动刷新登记独立消费者，不改写自动任务的初始身份。停用、删除、编辑会取消旧任务，配置修订与上下文检查会拒绝迟到结果。

## 自动刷新与执行

手动刷新始终是显式操作。自动刷新按来源单独审核，默认关闭。启用后，即使原生计时和实时指标均关闭，也需要 Runtime 插件。设置向导、安装预演及 `doctor` 会说明这个要求。参见[共享租约与失败处理](#共享租约与失败处理)。

### GitHub 自动刷新

先“审核并启用”来源，再在任一编辑器选择“审核自动刷新”。核对已保存的开关和间隔，以及准备写入的值，翻阅详情时也能看到它们。尚无已存策略时，页面给出建议的默认间隔。←/→ 每次调整 60 秒，Enter 保存本机策略，Ctrl+G 取消本次修改。默认间隔取来源有效期，限制在 60–86400 秒。CLI 支持该范围内任意整数。

```bash
claude-statusline source review forge --json
claude-statusline source auto-on forge --review REVIEW_REVISION --interval 300 --json
claude-statusline source diagnose forge --project /absolute/project --json
claude-statusline source auto-off forge --json
```

使用实际返回的审核修订。策略保存在本机且不导出；编辑、停用或删除来源会撤销策略，显式关闭自动刷新也会撤销。策略保存与显示保存及宿主安装分开。如果运行时 Mod 尚未安装或配置自动刷新，执行 `claude-statusline install`（或应用宿主集成），再重启 Claude。要求 Claude 2.1.289 及以上；原生计时、高级实时指标和原生编辑器可继续关闭。

活跃会话需要匹配项目／会话范围，且检出具有可用 HEAD 的分支，才会派发刷新。固定来源还要求分支名相符。跟随来源可以沿用同一次自动授权，刷新活跃会话中检出的各个分支和提交。多个会话对同一来源和身份共用任务。

诊断显示关闭／等待／运行／退避／暂停、间隔、下次尝试、最近尝试和最近成功时间。认证、权限、账户和身份失败暂停自动尝试，需手动重试成功或重新审核。认证环境变化需要重新审核自动策略。编辑来源撤销自动审核；停用、删除会取消任务。“关闭自动刷新”保留已启用来源和缓存；过期／错误标记仍生效，身份不匹配时隐藏旧值。

渲染、预览、导入及项目绑定均不派发刷新，JSON 源不参与自动调度，命令须按[命令自动执行](#命令自动执行)的规则独立审核，本机策略不进入便携导出。无适用会话显示 `waiting/no_session`；不支持的宿主或未配置运行时集成无法续租。

### 命令自动执行

先审核并启用准确命令，再通过前面 [GitHub 自动刷新](#github-自动刷新)中的 `auto-on` 入口单独审核自动执行。命令自动许可默认关闭，初始间隔为 **300 秒**，允许 60–86400 秒，与 `ttl_seconds` 独立。编辑来源撤销旧执行许可及自动许可；读取旧注册表不会补授许可。

运行时 Mod 按下文所述续订共享租约。仅已确认的项目、会话及本地代理传递审核过的输入映射；无法确认代理／项目归属时等待，不猜测。不安装常驻服务。同一命令来源串行，相同实际输入共享任务，不同上下文公平轮转并保留独立结果。繁忙时跳过，不积压补跑。

### 共享租约与失败处理

运行时按适用来源所需的字段核验工作树。只需要会话的命令无需查询 Git。未安装 Git 时，已核验的普通目录仍可用作项目。当前目录或上级目录存在仓库标记时，需要可用的 Git 程序。查询超时或访问失败不能证明目录位于仓库之外。需要项目时，在本次心跳中，主会话与它的子代理对同一目录共用一次查询。不同目录轮流优先使用本次心跳的时间预算。未经核验的目标不能取得项目租约。如果工作树响应较慢，导致执行中的任务失去所有适用的消费者，任务可能被取消。后续心跳可再次核验。升级后如果任务历史较长，第一次自动刷新可能需要多个心跳周期。短时后台进程可协助读完历史，不执行来源命令。

运行时 Mod 每五秒为每个适用的活跃会话续租；十五秒未收到心跳后租约失效。会话结束会关闭对应租约，没有适用租约时停止自动工作；不安装常驻服务或守护进程。多个会话与手动消费者对同一数据源和身份分别保留需求：结束一个会话／编辑器或关闭自动刷新，不会取消其他仍适用的消费者；明确取消仍会停止整项任务。

新会话的第一次心跳可能早于首条会话数据。若接收会话 ID 的 JSON 命令在该会话首次自动刷新时正常退出并返回 `missing`，调度器会等待一个已授权的间隔再尝试。此结果须与调度器记录的自动任务一致，且此前没有已记录的超时或失败。此次不记录成功，其他会话仍可调用该命令。连续缺失、成功后再缺失，以及请求失败均按指数退避，最长一天。缺失程序、输出格式错误、认证、权限、账户、身份和配置失败会暂停自动尝试，直到成功手动重试或重新审核。读取旧注册表不会授予权限。编辑来源会同时撤销旧执行许可和自动审核。

worker 等待最终锁时，过期读取可以先按超时暂记反馈。后续确认成功会清除此暂记退避，并记录真实完成时间；最终需要暂停的失败采用实际原因，不重复计算同一次尝试。worker 结算和后续生命周期 tick 会收敛到相同反馈。孤立任务保留有界重试／退避，旧任务不能改写较新反馈；迟到结果不能写入已修改来源。

## Windows 路径与 PowerShell

PowerShell 中使用 `claude-statusline.cmd` 调用 CLI，将相同定义保存为 UTF-8 JSON。JSON 来源的 `settings.path`、GitHub 和命令来源的 `scope.project`（以及命令的 `settings.cwd`）都可使用 `"C:\\Work\\Example Project"` 或 `"C:/Work/Example Project"` 表示同一路径。PowerShell 单引号参数中的反斜杠按原样保留，JSON 则需要将每个反斜杠写两次。路径支持空格和中文。

<!-- docs-example: source-powershell -->
```powershell
claude-statusline.cmd source --config-dir 'C:\Users\Example\Claude Config' add answer --file 'C:\Work\Example Project\answer-source.json' --json
claude-statusline.cmd source --config-dir 'C:\Users\Example\Claude Config' review answer --json
claude-statusline.cmd source --config-dir 'C:\Users\Example\Claude Config' enable answer --review REVIEW_REVISION --json
claude-statusline.cmd config --config-dir 'C:\Users\Example\Claude Config' instance main add external-value
claude-statusline.cmd source --config-dir 'C:\Users\Example\Claude Config' bind answer --instance INSTANCE_ID --scope main --json
claude-statusline.cmd source --config-dir 'C:\Users\Example\Claude Config' refresh answer --project 'C:\Work\Example Project' --json
claude-statusline.cmd source --config-dir 'C:\Users\Example\Claude Config' diagnose answer --project 'C:\Work\Example Project' --json
```

替换路径和返回值占位符，先对同一配置目录完成设置。GitHub 流程采用相同命令名／路径替换。CLI 的 npm `.cmd` 包装入口与来源的 `settings.executable` 相互独立：命令来源按字面 argv 运行程序，不会隐式通过 `cmd.exe` 执行 `.cmd`／`.bat`。Node 脚本使用 `node`／`node.exe`，脚本路径作为独立参数；不要将整条 Shell 命令填入 `executable`。

<a id="新鲜度与分享"></a>

## 新鲜度、分享与链接

### 过期、陈旧值与分享

有效期默认 300 秒，可设为 1 至 86400 秒。过期或刷新失败时可以保留最后已知值，但必须加前置状态标记；时间未知也会标记。身份不匹配时不展示旧值。完整时间、范围及任务原因见数据源诊断。所有预览使用固定样例，不读取源文件、不查询 GitHub、不执行命令。

数据源 ID 区分大小写。即使文件系统将 `Build` 与 `build` 视为同名，两个 ID 的观测仍分别保存。只有来源 ID、保存的修订和上下文均匹配时，才会采用旧缓存。读取时保留旧文件原样。无法确认观测归属时，请通过已授权的刷新获取新值。

便携导出保留来源提示，清除本机绑定 ID。即使已有同名来源，导入时仍须明确绑定。

当前布局下，所选 Claude 目录使用 `claude-statusline/config/sources.json` 保存来源定义、`claude-statusline/state/sources/` 保存私有观测和任务记录。旧安装在迁移前继续读取 `claude-statusline-sources.json` 和 `statusline_runtime/sources/`。配置恢复覆盖数据源注册文件。凭据请另行保存。参见[布局迁移](USER_GUIDE.zh-CN.md#migrate-installation-layout)。

<a id="链接"></a>

### 已验证链接

支持链接的组件详情提供 `off`（默认）、`auto`、`on`。当前目录、项目名称、宿主 PR、GitHub PR/CI、子代理目录可链接到校验后的 HTTP(S) URL 或本地文件；目标缺失时保留纯文本。只有用户点击才打开目标，配置和渲染不会自动打开。

`auto` 使用终端提示，包括 `FORCE_HYPERLINK`；未知终端或未确认的复用器回退为文本。`on` 明确要求输出 OSC 8。外部编辑器预览保留链接，原生预览在宿主不提供链接绘制时保留可读标签。实际点击还取决于 Claude Code 和终端，参见[官方状态栏说明](https://code.claude.com/docs/en/statusline#osc-8-links-not-clickable)。

## 操作与故障排查

### 可读状态与已保存检查详情

**查看来源观测**与 `source diagnose ID` 给出来源访问权限、自动策略、实际检查的上下文、最近一次相关尝试和结束结果。来源管理中的只读检查使用编辑器的生效项目和已知会话。主动刷新时请核对该来源适用的范围，任务页跟踪这次刷新已核验的上下文。

刷新完成后可能仍无新值。若保留上次成功值，请核对原观测时间与新鲜度。JSON 值没有观测时间时，新鲜度为未知。已观测的零是可用值。

用 CLI 检查指定上下文时，可传入 `--project PATH` 和适用的 `--session ID` 或 `--agent ID`。省略项目时，使用来源已配置的项目，未配置则使用当前工作目录。**高级 JSON 详情**和 `source diagnose ID --json` 提供本机排查所需的已保存详情。分享时运行 `source diagnose ID --redact`。报告保留权限、尝试、完成状态、值是否可用、来源和新鲜度，去除私有值及关联标识。参见[来源诊断参数](reference/cli.zh-CN.md#数据源管理)。

分享版报告只有在所检查的上下文有匹配的自动刷新任务记录时，才将 `automatic.attempt_recorded` 设为 `true`。缺少相应证据时返回 `null`，包括调度器用手动刷新的时间初始化排程时。

GitHub 检查详情保留名称、状态、已验证 HTTP(S) 链接、仓库、分支、HEAD 和采集时间。方向键按每页十六条浏览保存的观测，打开页面不会查询 GitHub。未知、缺失、取消、跳过及过期保留原含义；先前成功保留的旧检查详情仍使用原始时间。

“取消刷新”先展示当前上下文中正在运行的任务。确认后，将为所有消费者停止该任务。“关闭自动刷新”释放自动需求，保留适用的手动消费者。“停用来源”阻止该来源启动新任务并取消其未完成的任务。

### 故障排查

| 现象 | 含义与下一步 |
| --- | --- |
| `not_refreshed` | 尚无成功观测。审查数据源，执行显式刷新，再检查诊断。 |
| `branch_mismatch` | 固定的 PR 源分支与当前检出分支不符。`view.fields` 提供 `configured_branch` 和 `current_branch`。切回固定分支，或编辑来源以跟随当前分支。 |
| `detached` / `not_repository` | 当前检出没有关联分支或可用的 HEAD。切换到已有提交的分支后刷新。 |
| `paused/scope` | 检查的上下文超出已批准的项目、会话或代理范围。请核对上下文和已登记的来源作用域。 |
| `waiting`（`scheduled` / `no_session`） | `scheduled` 表示等待下一次自动尝试。`no_session` 表示适用的上下文缺少所需会话或没有活跃租约。请检查会话和 Runtime 接入。 |
| `backoff` / `paused` | 临时失败正在退避重试，或认证／身份失败暂停了自动工作。手动重试或重新审核自动策略。 |
| 陈旧或隐藏的值 | 过期值标记为陈旧，错误标记保留最后值并显示错误，身份不匹配时抑制旧值。检查诊断中的新鲜度和上下文身份。 |
| 命令超时、非零退出或输出非法 | 任务失败，而不是产生零值。检查有界任务摘要和已发布的错误观测。 |
| `no_pr` / `no_checks` | 查询成功，但没有匹配的 PR 或检查；两者都不代表 CI 通过。检查分支／HEAD、`pr` 选择和仓库。 |
| Windows 路径或 `.cmd` 失败 | 使用 `claude-statusline.cmd`、UTF-8 JSON 和转义反斜杠；将 `settings.executable` 与 CLI 包装入口分开。 |
| 版本或资源不匹配 | 重新安装集成，确保前后端资源来自同一包；当前版本见 [CLI 参考](reference/cli.zh-CN.md)。 |

### 绑定清单与清理

绑定优先保留组件当前兼容记录，否则复用同一来源的兼容记录。来源库“绑定清单”列出未使用或重复的记录。清理审核标明所选映射及其来源名称。默认配置、全部命名方案／项目关联、已登记编辑器草稿及保留恢复事务保护其引用。审核发生变化或无法读取引用时拒绝删除。清理不改变来源定义或执行许可。

```bash
claude-statusline source bindings --json
claude-statusline source cleanup-bindings BINDING_ID --review REVIEW_REVISION --json
claude-statusline source release-draft DRAFT_OWNER --json
```

先检查引用，使用清单当前修订。崩溃编辑器可能留下保守草稿保留记录；仅在恢复、导出或明确放弃该草稿后释放准确 owner。正常关闭编辑器会释放记录。仅移除当前显示引用，不代表可以删除其他方案仍使用的记录。

旧 `source unbind ID --binding BINDING_ID` 删除同样在锁内检查全部引用，拒绝仍使用或无法确认的记录。先在编辑器解除组件引用，再优先使用带审核的绑定清理。

[安装后来源页面采集](images/source-command-package/README.zh-CN.md)展示独立状态与许可控件。

## 接口兼容

本指南中的接口与存储格式分别独立演进。当前版本与读取范围见 [CLI 参考](reference/cli.zh-CN.md#协议与-schema-版本)。旧显示配置可读取，读取不会自动改写；明确保存时使用当前 schema。旧任务仍可读取，缺失的执行诊断视为未知。前后端不匹配时重新安装集成。运行时、任务生命周期、便携外层与方案集合格式版本分别演进。

## 相关指南

- [命名方案与项目绑定](PROFILES.zh-CN.md)
- [输入诊断](DIAGNOSTICS.zh-CN.md)
- [只读任务详情](TASK_DETAILS.zh-CN.md)
- [CLI 参考](reference/cli.zh-CN.md)
- [故障排查](USER_GUIDE.zh-CN.md#故障排查)
