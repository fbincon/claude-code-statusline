import type { ExplanationFacts } from '@fbincon/statusline-core/rendering/explain';
import type { ConfigurationService } from '../config/service.js';
import { readSettings } from '../config/storage.js';
import { installationIdentity } from '../config/host.js';
import { loadRuntime } from '../config/runtime-preferences.js';
import { readAgentRowRoute } from '../integration/agent-row-state.js';
import { hasBoundAgentRowMod, ownedLegacyLaunch } from '../integration/agent-row-ownership.js';

/** Reads only attributable configuration. No locks, repair, runtime stores or collectors. */
export function explanationFacts(service: ConfigurationService): ExplanationFacts {
  const result: ExplanationFacts={installation:{main:'unknown',subagent:'unknown'},host_version:null,runtime:null};
  try {
    const [settings]=readSettings(service.context.configDir,service.io);
    const context={...service.context,io:service.io};
    const route=readAgentRowRoute(context.configDir);
    const identity=installationIdentity(settings,context.launch,ownedLegacyLaunch(context,settings.subagentStatusLine,route));
    for(const [scope,key] of [['main','statusLine'],['subagent','subagentStatusLine']] as const) {
      const state=identity[key]?.state;
      if(state==='owned'||state==='absent'||state==='foreign') result.installation[scope]=state;
    }
    if (result.installation.subagent === 'absent' && hasBoundAgentRowMod(context,settings,route))
      result.installation.subagent = 'owned';
  } catch { /* Unreadable configuration is unknown, never absent. */ }
  try { result.runtime=loadRuntime(service.context.configDir,service.io); } catch { /* Retain unknown; never repair. */ }
  try { result.host_version=service.context.hostVersion(); } catch { /* Retain unknown. */ }
  return result;
}
