<a id="display-schemes-project-selection-and-task-inspection"></a>

# Profiles, project selection and task inspection

**English** | [简体中文](profiles-projects-tasks.zh-CN.md)

User contracts are documented in [profiles](../PROFILES.md) and [task details](../TASK_DETAILS.md). Original implementation and release evidence is in the [delivery record](history/deliveries/profiles-projects-tasks.md#display-schemes-project-selection-and-task-inspection).

## Architecture and contracts

Core defines complete display schemes, stable identities, target descriptors, the shared editor manager and the pure task-detail projection. Platform resolves native directory identities and supplies bounded read-only files. CLI coordinates existing configuration transactions and read models. The external TUI and native Client adapt the same scheme manager. Native task inspection has a separate pane and remains part of the existing native Mod.

`profiles_read`, `profiles_apply`, `profile_import`, `profile_export` and `task_details` accept an optional explicit target; their scoped results include target identity, matching root, fallback reason and shared bindings. Legacy unscoped operations retain their existing default-configuration behavior. The generated native request/parser is exercised against every operation.

The version-1 collection holds Profiles and project bindings in one user file. Each Profile stores only a display snapshot and selects its own disk schema under the shared display storage rule. Profiles that use new icon styles can coexist with ones that use only the older styles. Applying, importing, exporting or activating a Profile preserves its fixed icons. The user-default file is an independent snapshot. Package downgrade review checks every stored Profile as well as the default. See [display storage and downgrade](contracts.md#display-storage-and-downgrade).

Scoped revisions cover collection state, the selected configuration, installation identity and target. Save-as plus binding is one transaction. Readers never create the collection. Render selection stays outside management initialization and uses no Git or network lookup. A user-default render skips reading the Profile library. A project render uses one bounded snapshot and can choose the user default when it can tell that no binding applies. Possible matches use the usual strict validation and target rules. Changes to a binding take effect on the next render. A disabled custom-agent display emits no overrides, preserving the host's default rows even when another project needs the shared callback.

Layout migration moves the saved Profile collection and user-default display together while preserving bindings and instance IDs. A current-layout display revision includes the selected display path. Profile and project review revisions include that configuration revision, so a draft based on the earlier layout needs a fresh read before saving. [Layout migration](contracts.md#layout-migration)

After save-as and bind, both editors verify the reviewed project root and the saved profile ID against the subsequent project read before adopting its draft. Ordinary bind and unbind re-read the original project path after writing the association. A difference in resolved root, profile ID or fallback state leads to an explicit target choice. When replacing the current named profile, the read-back checks the written display before adopting its revision and retaining any pending shared host edits. Deleting the current profile also leaves a session draft awaiting a writable target. These decisions happen before ordinary or nested display saves.

Checking an uncertain save reads the submitted target and compares the display and host draft by content. Object member order is insignificant. Array order, item IDs and installation ownership remain significant. Adopting a verified same-target revision prepares a future explicit save.

## Read-only task evidence

Inspection reads known session task/live files through the bounded diagnostic-file capability, then uses the existing lifecycle decoder, snapshot metrics and timer rules. It does not call collectors, reconcile bindings or persist a new lifecycle representation.

Explicit session identity is required. Current pointers, unique prompt aliases and already-published ownership determine selection. Missing/ambiguous association, future snapshots, incomplete waits and unknown timing stay distinguishable. Parent relationships come from attributed metadata; absent or cyclic relationships do not manufacture a complete tree. Each contributing source retains its own observation time.

Native on-demand agent names are supplied separately and joined only to attributable IDs. They are not persisted. Cross-file snapshots are not atomic and the bounded existing stores are not a full history. Interface support must be established per terminal host.

The full [delivery record](history/deliveries/profiles-projects-tasks.md#display-schemes-project-selection-and-task-inspection) is in the development history. The links below open its moved sections.

- <a id="validation-record"></a><a id="validation-and-delivery-record"></a>[Validation and delivery record](history/deliveries/profiles-projects-tasks.md#validation-and-delivery-record)
- <a id="corrections-and-recovery"></a>[Corrections and recovery](history/deliveries/profiles-projects-tasks.md#corrections-and-recovery)
- <a id="known-gaps"></a>[Known gaps](history/deliveries/profiles-projects-tasks.md#known-gaps)
