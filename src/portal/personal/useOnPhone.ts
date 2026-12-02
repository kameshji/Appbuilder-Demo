import { usePlatform } from '@/platform'

/** is this the session of a paired phone (it shows the computer's pages in a narrow view, and reads and answers) */
export const useOnPhone = (): boolean => usePlatform((s) => s.session?.device === true)
