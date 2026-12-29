import { t, text, renderMessage, type Language } from '@fbincon/statusline-core/i18n/messages';
import { SetupState } from '@fbincon/statusline-core/editor/setup';
import { differences } from '@fbincon/statusline-core/config/import-review';
import { formatReviewValue } from '@fbincon/statusline-core/editor/import-review';
import { applyPreset } from '@fbincon/statusline-core/config/presets';
import { ConfigError } from '@fbincon/statusline-core/config/validation';
import { randomUUID } from 'node:crypto';
import { runSetup } from '@fbincon/statusline-tui/setup';
import { previewAdapter } from '../rendering/preview.js';
import { setLanguage } from '../config/preferences.js';
import { ensureLayout, layoutOf, withInstallationLayout } from '../config/layout.js';
import type { ChangeResult, InstallContext } from './model.js';
import { applySetup, inspectSetup, setupConnection } from './setup-service.js';
import { cliCommandHint } from './command-hint.js';
import { reviewSetupIntegration } from './install.js';
import { installationReviewMessages } from './install-review.js';
import { localizedError } from '../errors.js';
import type { Draft } from '@fbincon/statusline-core/contracts/ui';

export async function setup(context: InstallContext, dryRun: boolean, language: Language,
    stdout: (value: string) => void, stderr: (value: string) => void): Promise<number> {
    const hint = (...args: string[]) => cliCommandHint(context.launch, ...args);
    const directory = ['--config-dir', context.configDir];
    const commands = [hint('install', ...directory), hint('configure', ...directory, '--user'), hint('doctor', ...directory)];
    const replacement = hint('install', '--force', '--dry-run', ...directory);
    if (!dryRun && (!process.stdin.isTTY || !process.stdout.isTTY)) {
        stderr(t('setup.tty', language) + '\n' + commands.join('\n') + '\n'); return 2;
    }
    const inspect = () => {
        const inspection = inspectSetup(context);
        const foreign = inspection.checks.find(check => typeof check.message !== 'string' &&
            check.message.key === 'errors.install_plan.an_unrelated_statusline_is_already_configured_rerun');
        commands[0] = foreign ? replacement : hint('install', ...directory);
        if (foreign) foreign.message = text('setup.foreign_statusline_preview', { command: replacement });
        return inspection;
    };
    let inspection = inspect();
    if (dryRun) {
        stdout(t('setup.dry_run', language) + '\n');
        for (const check of inspection.checks) stdout('[' + check.level + '] ' + renderMessage(check.message, language) + '\n');
        stdout(t('setup.connection.' + inspection.connection, language) + '\n');
        for (const note of inspection.notes) stdout(renderMessage(note, language) + '\n');
        if (inspection.preview) for (const note of installationReviewMessages(inspection.preview, context.launch, true))
            if (note.key !== 'migration.available' && note.key !== 'install.review.revision') stdout(renderMessage(note, language) + '\n');
        stdout(t('setup.steps', language) + '\n' + commands.join('\n') + '\n');
        return inspection.canIntegrate ? 0 : 1;
    }
    const preview = await previewAdapter();
    let retained: Draft | null = null, action: 'save' | 'integrate', applied: ReturnType<typeof applySetup>;
    for (;;) {
        // The integration preview follows the current candidate, including its subagent rows.
        const state = new SetupState({ ...inspection, resources: [] }, language);
        if (retained) state.restoreReview(retained);
        let reviewed = new WeakMap<Draft, ChangeResult>();
        const choice = await runSetup(state, {
            preset: (draft, id) => ({ ...draft, display: applyPreset(draft.display, id, () => randomUUID().replaceAll('-', '')) }),
            preview: (draft, width, scenario) => preview(draft, width, undefined, scenario),
            language: next => withInstallationLayout(context.configDir, () => {
                if (layoutOf(context.configDir) !== inspection.layout) throw new ConfigError('setup.conflict', {}, 'configuration_conflict');
                ensureLayout(context.configDir);
                setLanguage(context.configDir, next, context.io);
                reviewed = new WeakMap();
            }),
            review: (draft, next) => {
                const saved = inspection.draft;
                if (!saved) return [];
                const changes = differences(saved, draft).map(change => renderMessage(change.label, next) + ' · '
                    + formatReviewValue(change, change.before, next, saved) + ' → ' + formatReviewValue(change, change.after, next, draft));
                if (state.choices[state.selected] !== 'integrate') return changes;
                try {
                    const plan = reviewed.get(draft) ?? reviewSetupIntegration(context, draft.display);
                    reviewed.set(draft, plan);
                    return [...changes, ...installationReviewMessages(plan, context.launch, true)
                        .filter(note => note.key !== 'migration.available' && note.key !== 'install.review.revision')
                        .map(note => renderMessage(note, next))];
                } catch (error) {
                    return [...changes, renderMessage(error instanceof ConfigError ? localizedError(error) : String(error), next)];
                }
            },
        });
        language = state.language;
        if (choice === 'cancel' || choice === 'interrupt') {
            stdout(t('setup.cancelled', language) + '\n'); return choice === 'interrupt' ? 130 : 0;
        }
        if (choice !== 'save' && choice !== 'integrate') return 2;
        action = choice;
        applied = applySetup(context, inspection, state.candidate!, action === 'integrate', (stage, changed) => {
            const message = stage === 'display' && !changed ? 'setup.display_already_current' : 'setup.committed_' + stage;
            stdout(t(message, language) + '\n');
        });
        const stale = applied.error && typeof applied.error === 'object' &&
            ['setup.conflict', 'errors.service.status_line_configuration_changed_while_the_editor'].includes(applied.error.key);
        // Re-review only known refusals. A partially completed write uses the recovery path below.
        if (applied.stage !== 'review' || applied.errorCode !== 'configuration_conflict' || !stale) break;
        retained = state.candidate;
        inspection = inspect();
    }
    if (applied.saved?.backup_dir) stdout(t('cli.backup', language, { path: applied.saved.backup_dir }) + '\n');
    if (applied.installed?.backupDir) stdout(t('cli.backup', language, { path: applied.installed.backupDir }) + '\n');
    for (const row of applied.checks) stdout('[' + row.level + '] ' + renderMessage(row.message, language) + '\n');
    for (const message of applied.installed?.messages ?? []) stdout(renderMessage(message, language) + '\n');
    if (applied.installed) for (const message of installationReviewMessages(applied.installed, context.launch, false))
        stdout(renderMessage(message, language) + '\n');
    if (applied.error) {
        stderr(renderMessage(applied.error, language) + '\n' + t('setup.partial', language, { stage: t('setup.stage_' + applied.stage, language) }) + '\n'
            + [commands[2], hint('recover', ...directory, '--dry-run'), hint('recover', ...directory), hint('setup', ...directory)].join('\n') + '\n'); return 2;
    }
    if (action === 'integrate') stdout(t('setup.success', language) + '\n' + commands.slice(1).join('\n') + '\n');
    else {
        const connection = setupConnection(applied.saved!.effective);
        const next = connection === 'owned' ? commands.slice(1)
            : connection === 'absent' ? [hint('setup', ...directory)]
            : connection === 'foreign' ? [replacement] : [commands[2]!];
        stdout(t('setup.saved_only.' + connection, language) + '\n' + next.join('\n') + '\n');
    }
    return 0;
}
