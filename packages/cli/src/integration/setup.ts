import { quoteArgument, sameLaunchEntry, which } from '@fbincon/statusline-platform/commands';
import { t, text, renderMessage, type Language } from '@fbincon/statusline-core/i18n/messages';
import { SetupState } from '@fbincon/statusline-core/editor/setup';
import { differences } from '@fbincon/statusline-core/config/import-review';
import { formatReviewValue } from '@fbincon/statusline-core/editor/import-review';
import { applyPreset } from '@fbincon/statusline-core/config/presets';
import { randomUUID } from 'node:crypto';
import { runSetup } from '@fbincon/statusline-tui/setup';
import { previewAdapter } from '../rendering/preview.js';
import { setLanguage } from '../config/preferences.js';
import type { InstallContext } from './model.js';
import { applySetup, inspectSetup, setupConnection } from './setup-service.js';

export async function setup(context: InstallContext, dryRun: boolean, language: Language,
    stdout: (value: string) => void, stderr: (value: string) => void): Promise<number> {
    const windows = process.platform === 'win32';
    const quote = windows ? (arg: string) => "'" + arg.replaceAll("'", "''") + "'" : quoteArgument;
    const directory = quote(context.configDir);
    const command = windows ? 'claude-statusline.cmd' : 'claude-statusline';
    const entry = which(command);
    const executable = entry && sameLaunchEntry(entry, context.launch) ? command
        : (windows ? '& ' : '') + [context.launch.executable, ...context.launch.args].map(quote).join(' ');
    const commands = [executable + ' install --config-dir ' + directory, executable + ' configure --config-dir ' + directory + ' --user', executable + ' doctor --config-dir ' + directory];
    const replacement = executable + ' install --force --dry-run --config-dir ' + directory;
    if (!dryRun && (!process.stdin.isTTY || !process.stdout.isTTY)) {
        stderr(t('setup.tty', language) + '\n' + commands.join('\n') + '\n'); return 2;
    }
    const inspection = inspectSetup(context);
    const foreign = inspection.checks.find(check => typeof check.message !== 'string' &&
        check.message.key === 'errors.install_plan.an_unrelated_statusline_is_already_configured_rerun');
    if (foreign) {
        commands[0] = replacement;
        foreign.message = text('setup.foreign_statusline_preview', { command: commands[0] });
    }
    if (dryRun) {
        stdout(t('setup.dry_run', language) + '\n');
        for (const check of inspection.checks) stdout('[' + check.level + '] ' + renderMessage(check.message, language) + '\n');
        stdout(t('setup.connection.' + inspection.connection, language) + '\n');
        for (const note of inspection.notes) stdout(renderMessage(note, language) + '\n');
        stdout(t('setup.steps', language) + '\n' + commands.join('\n') + '\n');
        return inspection.canIntegrate ? 0 : 1;
    }
    const state = new SetupState(inspection, language), preview = await previewAdapter();
    const action = await runSetup(state, {
        preset: (draft, id) => ({ ...draft, display: applyPreset(draft.display, id, () => randomUUID().replaceAll('-', '')) }),
        preview:(draft,width,scenario)=>preview(draft,width,undefined,scenario),
        language: next => { setLanguage(context.configDir, next, context.io); },
        review: (draft, next) => differences(inspection.draft!, draft).map(change => renderMessage(change.label, next) + ' · '
            + formatReviewValue(change, change.before, next, inspection.draft!) + ' → ' + formatReviewValue(change, change.after, next, draft)),
    });
    language = state.language;
    if (action === 'cancel' || action === 'interrupt') { stdout(t('setup.cancelled', language) + '\n'); return action === 'interrupt' ? 130 : 0; }
    if (action !== 'save' && action !== 'integrate') return 2;
    const applied = applySetup(context, inspection, state.candidate!, action === 'integrate', (stage, changed) => {
        const message = stage === 'display' && !changed ? 'setup.display_already_current' : 'setup.committed_' + stage;
        stdout(t(message, language) + '\n');
    });
    if (applied.saved?.backup_dir) stdout(t('cli.backup', language, { path: applied.saved.backup_dir }) + '\n');
    if (applied.installed?.backupDir) stdout(t('cli.backup', language, { path: applied.installed.backupDir }) + '\n');
    for (const row of applied.checks) stdout('[' + row.level + '] ' + renderMessage(row.message, language) + '\n');
    for (const message of applied.installed?.messages ?? []) stdout(renderMessage(message, language) + '\n');
    if (applied.error) {
        stderr(renderMessage(applied.error, language) + '\n' + t('setup.partial', language, { stage: t('setup.stage_' + applied.stage, language) }) + '\n'
            + executable + ' doctor --config-dir ' + directory + '\n'
            + executable + ' recover --config-dir ' + directory + ' --dry-run\n'
            + executable + ' recover --config-dir ' + directory + '\n'
            + executable + ' setup --config-dir ' + directory + '\n'); return 2;
    }
    if (action === 'integrate') stdout(t('setup.success', language) + '\n' + commands.slice(1).join('\n') + '\n');
    else {
        const connection = setupConnection(applied.saved!.effective);
        const next = connection === 'owned' ? commands.slice(1)
            : connection === 'absent' ? [executable + ' setup --config-dir ' + directory]
            : connection === 'foreign' ? [replacement] : [commands[2]!];
        stdout(t('setup.saved_only.' + connection, language) + '\n' + next.join('\n') + '\n');
    }
    return 0;
}
