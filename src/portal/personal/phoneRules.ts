/**
 * Community (PA Studio), package C7: what the Community page offers on a paired phone. A phone reads and answers;
 * what changes the account, a Circle or what is shared stays on the computer. The server refuses those calls for a
 * phone whatever a screen shows (server/core/community/phone.ts); these rules only keep the screens from offering
 * them. Pure: the session itself is read by useOnPhone.
 */
export const COMMUNITY_TABS = ['home', 'profile', 'people', 'circles', 'messages', 'tasks', 'public', 'notices'] as const
export type CommunityTab = (typeof COMMUNITY_TABS)[number]

/** the tabs of a phone, in its own order: answering first; no Public templates */
export const PHONE_TABS = ['messages', 'circles', 'tasks', 'home', 'people', 'notices', 'profile'] as const satisfies readonly CommunityTab[]

/**
 * `away`: the phone cannot reach the computer; its tabs then work through the app, except the topics (revision 3),
 * which the phone app does not read yet: they wait until the phone reaches the computer.
 */
export const communityTabs = (onPhone: boolean, away = false): readonly CommunityTab[] => (onPhone ? (away ? PHONE_TABS.filter((t) => t !== 'home') : PHONE_TABS) : COMMUNITY_TABS)
/** the tabs of a phone out of any list of tabs, in the phone's order */
export const phoneTabs = <T extends string>(tabs: readonly T[]): T[] => (PHONE_TABS as readonly string[]).filter((t) => (tabs as readonly string[]).includes(t)) as T[]
/** the tab the page opens with: the topics on the computer, the messages on a phone */
export const firstTab = (onPhone: boolean): CommunityTab => (onPhone ? 'messages' : 'home')
/** the tab a value names; one this session does not have gives `fallback`, or the first tab */
export function asTab(value: string, onPhone: boolean, fallback?: CommunityTab, away = false): CommunityTab {
  const tabs = communityTabs(onPhone, away)
  return tabs.find((t) => t === value) ?? (fallback && tabs.includes(fallback) ? fallback : firstTab(onPhone))
}

/** the things that are done on the computer only */
export const COMPUTER_ONLY = [
  'join', 'leave', 'chooseName', 'moderate', 'editProfile', 'photo', 'newCircle', 'findCircles', 'circleSettings', 'circlePeople', 'deleteCircle', 'shareTemplate', 'takeTemplate',
  'publicTemplates', 'postTemplateCard', 'unblock', 'removeConnection', 'takeBackRequest',
] as const
export type ComputerOnly = (typeof COMPUTER_ONLY)[number]
/** is this offered in this session: everything on the computer, none of the computer-only things on a phone */
export const offered = (_what: ComputerOnly, onPhone: boolean): boolean => !onPhone

/** the parts of one Circle: Settings only for who manages it, and never on a phone */
export const circleParts = (manages: boolean, onPhone: boolean): ('channels' | 'people' | 'settings')[] => (manages && !onPhone ? ['channels', 'people', 'settings'] : ['channels', 'people'])

/** ending something with a person: a phone blocks, and neither removes a connection nor takes a request back */
export const partingOffered = (what: 'remove' | 'takeBack' | 'block', onPhone: boolean): boolean => !onPhone || what === 'block'

export const JOIN_ON_COMPUTER = 'Open the community on your computer first. Then the topics, your messages, tasks and Circles show up here.'
export const ADD_ON_COMPUTER = 'Add it on the computer.'
