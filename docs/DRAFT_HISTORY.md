# Draft history, structural review and reuse

**English** | [简体中文](DRAFT_HISTORY.zh-CN.md)

After installation, open either editor or use the CLI. History belongs to the current editor session and editing target.

Both editors default to **Ctrl+R** to redo an edit. An empty history displays a message. Use the current Undo and Redo keys in the component catalog's type or instance list. If an existing Client Back binding takes precedence there, use the alternative shown in the footer. [Keyboard controls](EDITORS.md#keyboard-controls)

Open **Changes and history** from Settings or with **Ctrl+T**. Within that page, **U** and **R** are the default Undo and Redo keys. After rebinding, press `?` on an action in the [shortcuts panel](EDITORS.md#customize-keyboard-shortcuts) to compare the list, catalog and history keys. Finish editing a text field or close an open category picker, other picker or manager to use draft history from the underlying list or form.

Use Ctrl+/ or Ctrl+_ in Client. In Claude on Unix, Ctrl+Z can suspend the entire process before Client receives the key, as observed on 2.1.312. The external editor receives Ctrl+Z as Undo through raw terminal input. [Claude terminal conflicts](https://code.claude.com/docs/en/keybindings#terminal-conflicts)

## History and change review

One accepted component, form, color, layout, group, preset or import action is one history step. Adding an instance or changing its enabled state in the catalog follows that same order of edits. Undo can therefore restore an earlier change made outside the catalog. Undo and redo in an item form keep the selected instance and field where they still exist. Numeric typing may preview a temporary value. Enter accepts one action and cancellation restores the original value. No-op edits and cancelled reviews add no history. Editing after undo removes the redo branch.

History belongs to the current editor session and target. It retains at most 100 steps and 16 MiB of serialized snapshots, then drops the oldest records with a notice. A confirmed display save or explicit discard/reload establishes a new boundary. Reopening the editor starts with no history. Undo leaves saved shortcuts, UI language, source authorization, command execution and Claude's independent Apply unchanged.

The review starts at the saved baseline → draft comparison. The direction stays visible while you read. Enter expands a section and Page Up/Down scrolls details. The production renderer uses fixed observations to preview the configuration selected for comparison. Switching comparisons loads the corresponding sample. Export writes only the file you choose.

## Concurrent edits and unknown saves

A save conflict keeps the draft and history. **C** reads the configuration for the current target again. **Tab** switches between baseline → draft, baseline → current file, and current file → draft after a successful read. To see what a retry would overwrite, open **Current file → draft** and expand the relevant sections. **E** exports the draft to a new portable file, stripping machine authorization bindings. C and E are the default keys. Follow the history page for the bindings and actions available there.

In the export form, Enter writes a new file. If the destination exists or cannot be written, the form shows the reason beside the path. Edit the path and press Enter again. A successful export leaves the display draft's save state unchanged.

Concurrent changes to an explicitly selected user default, named profile or project
target open this conflict review directly. A refused write has a known outcome:
the local draft and the other editor's saved configuration remain intact. Failure
to read the current target during review does not turn that refusal into an
unknown save outcome.

**L** requests discard/reload and requires explicit Enter confirmation. When the read verifies the same target and installation, **K** adopts the reviewed revision and returns to the originating editor page. The result identifies the target and shows whether the draft has pending changes. If there are pending changes, the page shows the active Save key for an explicit retry and how to reopen the overwrite differences. Another writer can still invalidate that revision before the retry. If the target changed, select a target before saving. [Project target choices](PROFILES.md#choose-an-editing-target)

An unknown save outcome freezes draft/history changes until the existing saved-state check resolves it. Comparison and export remain available. Neither retry nor reload bypasses ownership, revision, transaction or recovery checks.

## Structural edits and alignment

Deleting a referenced component, dissolving a group, grouping aligned instances or changing rows may open a structural review. It lists the affected relationships and previews a complete valid candidate. Missing references and columns with fewer than two remaining references are removed. Relationships that still violate row, spacer-side or ordering constraints are proposed for removal. Unrelated relationships remain intact; no replacement component is guessed.

**A** accepts the structural action and its reference repairs together as one undoable step. **Q** or Escape cancels. A changed draft invalidates the proposal. CLI structural commands retain their default refusal and expose explicit review:

<!-- docs-example: alignment-review -->
```text
claude-statusline config instance main remove INSTANCE_ID --dry-run
claude-statusline config instance main remove INSTANCE_ID --expected-revision TARGET_REV --accept-alignments ALIGNMENT_IDS
```

Replace `INSTANCE_ID` with the selected instance, and use the returned `expected_revision` and exact comma-separated repair IDs for `TARGET_REV` and `ALIGNMENT_IDS`. `config group` and `config layout` support the same controls. The final revision check occurs inside the configuration lock. A candidate that cannot satisfy the structural rules, a changed revision or a mismatched repair list leaves the saved configuration unchanged. Cancelling editor review leaves the draft unchanged.

## Copy visual styles

Open a destination component's details and choose **Copy / paste visual style**. Select the current draft, a portable file, a profile export or a saved profile as the source, then select a source component and the visual fields to copy. Check the source and destination names, scopes and instance positions in the review. Incompatible fields are visible and unavailable for selection.

When reusing a file, Enter reads the entered path. If reading fails, the form keeps the path available for correction and shows the reason. Use Page Up/Down to read a longer error.

The whitelist includes foreground/background colors, both gradients, label, icon and supported formatting overrides. Inherited values restore inheritance. Metric type, source binding, literal text, order, priority, width and visibility stay with the destination. Review the differences and accept with **A**. A zero-difference copy adds no history step. If the result shows pending display edits, follow its return key and use Save from the editing page.

```bash
claude-statusline config import source.json \
  --style-from main:source --style-to main:destination \
  --style-fields foreground,background,label --dry-run
```

To apply the same selection, repeat it with `--expected-revision TARGET_REV --source-revision SOURCE_REV` from the review. A changed source file or target revision is refused. Use `--profile-file` for a single-profile envelope, or the equivalent `config profile import` entry. Target controls are `--user`, `--profile NAME` or `--project PATH`.

## Reuse complete groups

Settings → **Reuse complete groups** adds selected groups with new component, group and alignment IDs. It retains primary members, linked visibility, shared Powerline backgrounds and necessary rows/spacers. Existing explicit rows are retained and imported fragments are appended.

The review carries the selected source, target and scope. If the saved profile list is empty, return and choose a different source. If the source has no groups in this scope, switch scopes or choose a source with groups.

Outside references require a decision: **X** cycles review, expand dependencies and exclude outside alignments. **L** separately allows conversion from automatic to explicit layout when needed. Without those decisions, an incomplete candidate cannot be accepted. **Tab** switches between IDs/dependencies and semantic differences; both lists are paged. **A** accepts one draft action; **Backspace** returns to selection.

```bash
claude-statusline config import source.json --groups main:group-id \
  --references expand --explicit-layout --dry-run
```

Apply using the returned target and source revisions as above. Cross-configuration imports clear local source bindings and list unresolved references. After accepting, **B** opens the existing source manager to explicitly choose compatible local source types and scopes. Sources can remain unbound. Binding does not enable a source, approve automatic execution or refresh it. Same-draft ordinary group copies retain their existing local binding behavior.

See [composition](COMPOSITION.md), [appearance](APPEARANCE.md), [sources](EXTENSIONS.md), the [CLI reference](reference/cli.md) and [terminal examples with provenance](images/draft-history-reuse/README.md).

## Historical capture notes

The Simplified Chinese Native caption was untranslated in v3.13.0 ([#180](https://github.com/fbincon/claude-code-statusline/issues/180)); [v3.14.0 corrected it and verified the actual style/group/history entries](development/history/deliveries/draft-history-and-reuse.md). The historical capture retains its original package identity.
