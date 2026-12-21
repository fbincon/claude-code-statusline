import type { EngineInterface, PluginOptions } from 'claude-code';
import { BackendError, parseResponse, processFailure, requestText } from '../lib/backend.ts';
import type { Operation, PackageControl, ResultFor } from '../lib/generated-contracts.ts';
import { text as localizedText, t, type Language } from '../lib/i18n/index.ts';
import { binding } from '../lib/launch.ts';

export function noArgumentCommandText(raw: unknown, usageKey: string, language: Language): string | undefined {
  const args = raw ?? '';
  const value = typeof args === 'string' ? args.trim() : null;
  if (value === '') return;
  if (value === 'help' || value === '-h' || value === '--help') return t(usageKey, language);
  return t('slash.no_arguments', language, { usage: localizedText(usageKey) });
}

export async function callBackend<O extends Operation>(
  $: EngineInterface,
  options: PluginOptions,
  operation: O,
  payload: unknown = {},
  control?: PackageControl,
): Promise<ResultFor<O>> {
  try {
    const launch = control ?? binding(options, await $.env.get('CLAUDE_STATUSLINE_NATIVE_EXECUTABLE') || undefined);
    const directory = control?.config_dir ?? ((await $.env.get('CLAUDE_CONFIG_DIR')) ||
      (typeof options.configDir === 'string' ? options.configDir : undefined));
    const argv = directory
      ? [launch.executable, ...launch.args, 'ui', '--config-dir', directory]
      : [launch.executable, ...launch.args, 'ui'];
    const output = await $.process.run(argv, {
      stdin: requestText(operation, payload),
      timeoutMs: 30000,
    });
    const result = parseResponse(operation, output);
    if (
      'backend_version' in result &&
      typeof options.backendVersion === 'string' &&
      options.backendVersion &&
      result.backend_version !== options.backendVersion
    ) {
      throw new BackendError(
        'backend_version_mismatch',
        localizedText("native.hooks.register.the_installed_mod_and_backend_versions_differ_reinstall"),
      );
    }
    return result;
  } catch (error) {
    throw processFailure(error);
  }
}
