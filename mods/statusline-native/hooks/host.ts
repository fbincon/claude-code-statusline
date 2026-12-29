import type { EngineInterface, PluginOptions } from 'claude-code';
import { BackendError, parseResponse, processFailure, readRetainedExecutionStatus, requestText } from '../lib/backend.ts';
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

function sameControl(left: PackageControl, right: PackageControl): boolean {
  return left.executable === right.executable && left.config_dir === right.config_dir &&
    left.args.length === 1 && right.args.length === 1 && left.args[0] === right.args[0];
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
    const exchange = (stdin: string) => host.run(argv, { stdin, timeoutMs: 30000 });
    if (control && operation === 'package_execute_status' && !evidence) {
      const verify = async () => {
        const mismatch = () => new BackendError('identity', localizedText('package.reason_identity'));
        if (typeof payload !== 'object' || payload === null || !('id' in payload) || typeof payload.id !== 'string')
          throw mismatch();
        const found = await requestBackend(host, options, 'package_execute_status',
          { id: payload.id, verify_retained_control: true });
        if (found.id !== payload.id || !sameControl(control, found.control)) throw mismatch();
      };
      return await readRetainedExecutionStatus(payload, exchange, verify) as ResultFor<O>;
    }
    const output = await exchange(evidence ? JSON.stringify({ protocol_version: PROTOCOL_VERSION, operation, payload, plugin_evidence: evidence })
      : requestText(operation, payload));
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
