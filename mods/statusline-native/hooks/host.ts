import type { EngineInterface, PluginOptions } from 'claude-code';
import { BackendError, parseResponse, processFailure, requestText } from '../lib/backend.ts';
import { PROTOCOL_VERSION, type Operation, type PackageControl, type ResultFor } from '../lib/generated-contracts.ts';
import { text as localizedText, t, type Language } from '../lib/i18n/index.ts';
import { binding, nonBlankPath } from '../lib/launch.ts';

export function noArgumentCommandText(raw: unknown, usageKey: string, language: Language): string | undefined {
  const args = raw ?? '';
  const value = typeof args === 'string' ? args.trim() : null;
  if (value === '') return;
  if (value === 'help' || value === '-h' || value === '--help') return t(usageKey, language);
  return t('slash.no_arguments', language, { usage: localizedText(usageKey) });
}

/** Keep direct host calls in the file where the hook was declared. */
interface BackendHost {
  executableOverride: () => Promise<string | undefined>;
  configDirectory: () => Promise<string | undefined>;
  run: EngineInterface['process']['run'];
}

export async function requestBackend<O extends Operation>(
  host: BackendHost,
  options: PluginOptions,
  operation: O,
  payload: unknown = {},
  control?: PackageControl,
  evidence?: { id: string; host_version: string },
): Promise<ResultFor<O>> {
  try {
    const launch = control ?? binding(options, await host.executableOverride() || undefined);
    const directory = control?.config_dir ?? nonBlankPath(await host.configDirectory()) ?? nonBlankPath(options.configDir);
    const argv = directory
      ? [launch.executable, ...launch.args, 'ui', '--config-dir', directory]
      : [launch.executable, ...launch.args, 'ui'];
    const output = await host.run(argv, {
      stdin: evidence ? JSON.stringify({ protocol_version: PROTOCOL_VERSION, operation, payload, plugin_evidence: evidence })
        : requestText(operation, payload),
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
