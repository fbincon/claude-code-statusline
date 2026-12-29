import { claudeLaunch } from '@fbincon/statusline-platform/commands';
import { productIdentity } from '@fbincon/statusline-platform/npm';
import { dirname } from 'node:path';
import { BackendError, parseResponse, processFailure, requestText } from '@fbincon/statusline-core/editor/backend';
import { pythonJson } from '@fbincon/statusline-core/json-text';
import { ConfigurationService } from '../config/service.js';
import { ConfigurationProtocol, type Preview } from '../ui/protocol.js';
import { detailService } from '../tasks/service.js';
import { runtimeContext } from '../runtime/context.js';
import { readExecution } from '../management/execution.js';
import { safeTarget } from './paths.js';
import { isLocalRead, needsHostSnapshot, type ObservationMessage, type ObservationReply, type VerifyControlMessage } from './observation-message.js';

let previewAdapter: Preview | undefined;

function hostProbe(): ObservationReply {
    // The parent owns cancellable subprocess trees, including this bounded metadata probe.
    try { return { hostProbe: claudeLaunch() }; }
    catch { return { hostProbe: null }; }
}

async function read(message: ObservationMessage | VerifyControlMessage): Promise<ObservationReply> {
    try {
        if (message?.operation === 'verify_retained_control') {
            const { control } = readExecution(message.configDir, message.id).value;
            const entry = control.args[0]!;
            if (entry !== message.entry || control.executable !== message.executable)
                return { result: false };
            safeTarget(message.configDir, entry);
            return { result: !!productIdentity(dirname(dirname(entry))) };
        }
        if (!message || !isLocalRead(message.operation)) throw new BackendError('unsupported_operation', 'Unsupported observation');
        const { configDir, launch, hostVersion, taskRuntime, operation, payload } = message;
        if (hostVersion === undefined && needsHostSnapshot(operation)) return hostProbe();
        let needsHostVersion = false;
        const service = new ConfigurationService({ configDir, launch, hostVersion: () => {
            needsHostVersion = operation === 'package_review_status' && hostVersion === undefined;
            return hostVersion ?? null;
        } });
        const readTask = taskRuntime ? (input: unknown) => detailService(input, {
            ...runtimeContext(configDir), runtimeRoot: taskRuntime.runtimeRoot, cacheRoot: taskRuntime.cacheRoot,
            sessionsDir: taskRuntime.sessionsDir, layout: taskRuntime.layout, runtimeOverride: taskRuntime.runtimeOverride,
            nowMs: () => taskRuntime.now, sample: () => taskRuntime.sample,
        }) : undefined;
        if ((operation === 'preview' || operation === 'explain') && !previewAdapter)
            previewAdapter = await (await import('../rendering/preview.js')).previewAdapter();
        const diagnosis = operation === 'diagnose_file'
            ? await (await import('../diagnostics/service.js')).diagnosisAdapter(service) : undefined;
        const protocol = new ConfigurationProtocol(service, previewAdapter, undefined, diagnosis, readTask);
        const { response, status } = protocol.handle(requestText(operation, payload));
        if (needsHostVersion) return hostProbe();
        // Normalize and validate replies here, off the terminal's input/render thread.
        return { result: parseResponse(operation, { exitCode: status, stdout: pythonJson(response), stderr: '' }) };
    } catch (error) {
        const { code, message, localization } = processFailure(error);
        return { error: { code, message, localization } };
    }
}

if (process.send) {
    process.once('disconnect', () => process.exit(0));
    process.on('message', request => {
        void read(request as ObservationMessage | VerifyControlMessage).then(reply => {
            if (process.connected) process.send!(reply, error => { if (error) process.exit(1); });
        });
    });
} else process.exitCode = 2;
