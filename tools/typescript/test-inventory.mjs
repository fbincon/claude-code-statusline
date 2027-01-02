import { fileURLToPath } from 'node:url';
import { writeTestInventory } from '../checks/test-inventory.ts';

writeTestInventory(fileURLToPath(new URL('../../', import.meta.url)));
