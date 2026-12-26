// Prints the standing text the app would give a project's PM; with `catch-up`,
// what a conversation from before it is told instead.
import { BUILT_IN_PLAYBOOK } from '../../../src/main/pm/built-in-texts';
import { pmCatchUp, pmStanding } from '../../../src/main/pm/prompts';
process.stdout.write(process.argv[2] === 'catch-up' ? pmCatchUp('scratch') : pmStanding('scratch', BUILT_IN_PLAYBOOK));
