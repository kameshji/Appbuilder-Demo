/**
 * PA Studio (Appbuilder Personal) is one person per install (docs/plan/personal-community-spec.md, package C0).
 *
 * Screens of the suite ask here whether to leave out what only several people need: other users, roles, teams,
 * sharing, assigning, owners, "run as", approvals, the install's own chat and presence. Presentation only: the server
 * refuses those writes itself (server/core/personal/one-person.ts).
 *
 * Working with other people comes back through the platform (Circles, connections), not through these options.
 */
import { platform, usePlatform } from '@/platform'

/** in a component: true in PA Studio */
export const useOnePerson = (): boolean => usePlatform((s) => s.product?.kind === 'personal')

/** outside a component (a helper, a column list): true in PA Studio */
export const isOnePerson = (): boolean => platform.getState().product?.kind === 'personal'
