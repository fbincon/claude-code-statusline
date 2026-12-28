import { ArgumentError, configDirectoryArgument } from '../config/arguments.js';
import type { Language } from '@fbincon/statusline-core/i18n/messages';
import { taskDetailLines } from '@fbincon/statusline-core/editor/task-detail';
import { pythonJson } from '@fbincon/statusline-core/json-text';
import type { RuntimeContext } from '../runtime/context.js';
import { detailService } from './service.js';

export function taskOptions(args: readonly string[]): Record<string,string | boolean> {
    if (!['show','view'].includes(args[0] ?? '')) throw new ArgumentError('task requires show or view');
    const values: Record<string,string | boolean> = {};
    for (let i=1;i<args.length;i++) {
        const directory = configDirectoryArgument(args, i);
        if (directory) {
            if (values['--config-dir'] !== undefined) throw new ArgumentError('Repeated task option: --config-dir');
            values['--config-dir'] = directory.value;
            i += directory.count - 1;
            continue;
        }
        const key=args[i]!;
        if (!['--session-id','--prompt-id','--json'].includes(key) || values[key] !== undefined) throw new ArgumentError('Unknown or repeated task option: '+key);
        if(key==='--json') { if(args[0]==='view')throw new ArgumentError('--json requires task show'); values[key]=true; }
        else {
            const value=args[++i];
            if(!value || value.startsWith('--')) throw new ArgumentError(key+' requires a value');
            values[key]=value;
        }
    }
    return values;
}
export function taskCommand(args: readonly string[], context: RuntimeContext, language: Language): string {
    const values=taskOptions(args);
    const result=detailService({session_id:values['--session-id'],prompt_id:values['--prompt-id'] ?? null},context);
    return values['--json'] ? pythonJson(result,{ensureAscii:false,indent:2}) : taskDetailLines(result,language).join('\n');
}
