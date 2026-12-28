import { FILE_RULES } from '@fbincon/statusline-core/config/file-rules';
/** Installation-local state. Older packages ignore both files. */
export const AGENT_ROW_ROUTE_FILE = FILE_RULES['agent-route'].path;
export const AGENT_ROW_EVIDENCE_FILE = FILE_RULES['agent-evidence'].path;
