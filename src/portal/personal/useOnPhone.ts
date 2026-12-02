import { usePlatform } from '@/platform'
import { startedOffline } from '@/phone/app-bridge'
import { cloudAvailable } from '@/phone/cloud-bridge'
import { useConnectivity } from '@/phone/connectivity'
import { isAway } from './communityTransport'

/** is this the session of a paired phone (it shows the computer's pages in a narrow view, and reads and answers) */
export const useOnPhone = (): boolean => usePlatform((s) => s.session?.device === true)

/** is this a paired phone away from home: the computer cannot be reached and the phone app asks in its place (communityTransport) */
export function useAwayFromHome(): boolean {
  const onPhone = useOnPhone()
  const online = useConnectivity((s) => s.status === 'online')
  return isAway({ onPhone, reachable: online && !startedOffline(), bridge: cloudAvailable() })
}
