import { describe, expect, it } from 'vitest'
import { eventText } from './communityApi'
import {
  AUTO_HANDLE_RE, canAnswer, commentTree, countUnder, excerpt, flairOf, flairsFor, forumCommentProblem, forumEvent, forumNoticeText, isPlaceholder, karmaText, nextVote,
  ownStateLine, placeholderText, postKind, postableTopics, scoreAfter, scoreText, titleProblem, withComment, writerMayChangeFlair,
  type ForumComment, type Topic,
} from './forumRules'
import { appealTitle, moderationText, reportTitle } from './postRules'

const c = (id: string, parent: string | null, score: number, at: string, more: Partial<ForumComment> = {}): ForumComment => ({
  id, parent, depth: 0, by: { handle: 'asha', name: 'Asha', photo: null }, body: id, score, myVote: 0, at, edited: null, mine: false, ...more,
})
const topics: Topic[] = [
  { id: 'help', name: 'Help', about: '', staffOnly: false, archived: false, flairs: [{ id: 'q', label: 'Question', by: 'writer' }, { id: 'solved', label: 'Solved', by: 'staff' }] },
  { id: 'announcements', name: 'Announcements', about: '', staffOnly: true, archived: false, flairs: [] },
  { id: 'old', name: 'Old', about: '', staffOnly: false, archived: true, flairs: [] },
]

describe('the topics: votes and scores', () => {
  it('takes a vote back when the same arrow is pressed again', () => {
    expect(nextVote(0, 1)).toBe(1)
    expect(nextVote(1, 1)).toBe(0)
    expect(nextVote(1, -1)).toBe(-1)
    expect(nextVote(-1, -1)).toBe(0)
  })
  it('shows the score at once', () => {
    expect(scoreAfter(10, 0, 1)).toBe(11)
    expect(scoreAfter(10, 1, -1)).toBe(8)
    expect(scoreAfter(10, -1, 0)).toBe(11)
  })
  it('writes big scores short', () => {
    expect(scoreText(999)).toBe('999')
    expect(scoreText(1000)).toBe('1k')
    expect(scoreText(1250)).toBe('1.2k')
    expect(scoreText(12_400)).toBe('12k')
    expect(scoreText(-1500)).toBe('-1.5k')
    expect(karmaText({ post: 900, comment: 300 })).toBe('1.2k karma')
  })
})

describe('the topics: flairs and where one may post', () => {
  it('lets a writer choose only the writer flairs; staff all of them', () => {
    expect(flairsFor(topics[0], false).map((f) => f.id)).toEqual(['q'])
    expect(flairsFor(topics[0], true).map((f) => f.id)).toEqual(['q', 'solved'])
    expect(flairsFor(undefined, true)).toEqual([])
    expect(flairOf(topics, 'help', 'solved')?.label).toBe('Solved')
    expect(flairOf(topics, 'help', null)).toBeNull()
  })
  it('keeps a staff flair from the writer', () => {
    expect(writerMayChangeFlair(topics, { topic: 'help', flair: 'solved' }, false)).toBe(false)
    expect(writerMayChangeFlair(topics, { topic: 'help', flair: 'q' }, false)).toBe(true)
    expect(writerMayChangeFlair(topics, { topic: 'help', flair: 'solved' }, true)).toBe(true)
  })
  it('leaves out archived topics, and Announcements for everybody but staff', () => {
    expect(postableTopics(topics, false).map((t) => t.id)).toEqual(['help'])
    expect(postableTopics(topics, true).map((t) => t.id)).toEqual(['help', 'announcements'])
  })
  it('says what a post carries and what a list shows of it', () => {
    expect(postKind({ images: ['a'], link: null, listing: null })).toBe('pictures')
    expect(postKind({ images: [], link: 'https://x', listing: null })).toBe('link')
    expect(postKind({ images: [], link: null, listing: { id: 'l', name: 'n', kind: 'app' } })).toBe('template')
    expect(postKind({ images: [], link: null, listing: null })).toBe('text')
    expect(excerpt('one\n\ntwo   three')).toBe('one two three')
    expect(excerpt('x'.repeat(300), 10)).toBe(`${'x'.repeat(9)}…`)
  })
  it('checks a title and a comment before they go', () => {
    expect(titleProblem('  ab ')).toMatch(/title/)
    expect(titleProblem('How do I print a bill?')).toBe('')
    expect(titleProblem('x'.repeat(301))).toMatch(/300/)
    expect(forumCommentProblem('   ')).toBe('Write something first.')
    expect(forumCommentProblem('x'.repeat(4001))).toMatch(/4,000/)
  })
})

describe('the topics: comments in threads', () => {
  const list = [
    c('rpl_a', null, 5, '2026-12-01T10:00:00Z'),
    c('rpl_b', null, 9, '2026-12-01T11:00:00Z'),
    c('rpl_a1', 'rpl_a', 1, '2026-12-01T12:00:00Z', { depth: 1 }),
    c('rpl_a2', 'rpl_a', 3, '2026-12-01T13:00:00Z', { depth: 1 }),
    c('rpl_a2x', 'rpl_a2', 0, '2026-12-01T14:00:00Z', { depth: 2 }),
    // its parent is not in the list: it stands at the top
    c('rpl_lost', 'rpl_gone', 0, '2026-12-01T09:00:00Z', { depth: 3 }),
    // deleted without answers: left out; deleted with answers: kept as a placeholder
    c('rpl_d', null, 0, '2026-12-01T08:00:00Z', { deleted: true, by: null, body: '' }),
    c('rpl_e', null, 0, '2026-12-01T07:00:00Z', { deleted: true, by: null, body: '' }),
    c('rpl_e1', 'rpl_e', 0, '2026-12-01T07:30:00Z', { depth: 1 }),
  ]
  it('sorts each level: best by score, new, old', () => {
    expect(commentTree(list, 'best').map((n) => n.comment.id)).toEqual(['rpl_b', 'rpl_a', 'rpl_e', 'rpl_lost'])
    expect(commentTree(list, 'best')[1]!.children.map((n) => n.comment.id)).toEqual(['rpl_a2', 'rpl_a1'])
    expect(commentTree(list, 'new').map((n) => n.comment.id)).toEqual(['rpl_b', 'rpl_a', 'rpl_lost', 'rpl_e'])
    expect(commentTree(list, 'old').map((n) => n.comment.id)).toEqual(['rpl_e', 'rpl_lost', 'rpl_a', 'rpl_b'])
    expect(commentTree(list, 'old').find((n) => n.comment.id === 'rpl_a')!.children.map((n) => n.comment.id)).toEqual(['rpl_a1', 'rpl_a2'])
  })
  it('counts what a folded branch hides', () => {
    const a = commentTree(list, 'best')[1]!
    expect(countUnder(a)).toBe(3)
  })
  it('shows placeholders for deleted, removed and blocked comments', () => {
    expect(isPlaceholder({ deleted: true, mine: false })).toBe(true)
    expect(isPlaceholder({ removed: true, mine: false })).toBe(true)
    expect(isPlaceholder({ removed: true, mine: true })).toBe(false)
    expect(isPlaceholder({ blocked: true, mine: false })).toBe(true)
    expect(placeholderText({ deleted: true })).toBe('[deleted]')
    expect(placeholderText({ removed: true })).toBe('[removed]')
    expect(placeholderText({ blocked: true })).toMatch(/blocked/)
  })
  it('stops answering at 8 levels', () => {
    expect(canAnswer(0)).toBe(true)
    expect(canAnswer(6)).toBe(true)
    expect(canAnswer(7)).toBe(false)
  })
  it('replaces one comment after a vote or an edit', () => {
    expect(withComment(list, 'rpl_b', { score: 10 }).find((x) => x.id === 'rpl_b')!.score).toBe(10)
  })
  it('never loops on a comment that answers itself', () => {
    expect(commentTree([c('rpl_x', 'rpl_x', 0, '2026-12-01T10:00:00Z')], 'best').length).toBe(0)
  })
})

describe('the topics: notices, own posts and names', () => {
  it('reads a forum notice', () => {
    const e = (ref: string) => ({ seq: 1, kind: 'forum', ref, at: '2026-12-01T10:00:00Z' })
    expect(forumEvent(e(`reply:thr_${'a'.repeat(24)}`))).toEqual({ what: 'reply', post: `thr_${'a'.repeat(24)}` })
    expect(forumEvent(e(`removed:rpl_${'b'.repeat(24)}`))).toEqual({ what: 'removed', post: null })
    expect(forumEvent(e('reply:../x'))).toBeNull()
    expect(forumNoticeText(e(`reply:thr_${'a'.repeat(24)}`))).toBe('New comments under a post you wrote or answered.')
    expect(forumNoticeText(e(`removed:thr_${'a'.repeat(24)}`))).toBe('The moderators removed one of your posts.')
    expect(forumNoticeText(e(`restored:rpl_${'a'.repeat(24)}`))).toBe('One of your comments is shown again.')
    expect(eventText(e(`reply:thr_${'a'.repeat(24)}`), 'asha')).toBe('New comments under a post you wrote or answered.')
  })
  it('tells the writer why only they see a post', () => {
    expect(ownStateLine({ mine: true, removed: true })).toMatch(/moderators/)
    expect(ownStateLine({ mine: true, hidden: true })).toMatch(/reports/)
    expect(ownStateLine({ mine: false, removed: true })).toBeNull()
  })
  it('knows a handle the computer made', () => {
    expect(AUTO_HANDLE_RE.test('member_a1b2c3')).toBe(true)
    expect(AUTO_HANDLE_RE.test('asha_rao')).toBe(false)
  })
  it('reports and appeals posts and comments of the topics', () => {
    expect(reportTitle({ kind: 'thread', name: 'Asha' })).toBe('Report the post of Asha')
    expect(reportTitle({ kind: 'reply' })).toBe('Report this comment')
    expect(appealTitle('thread')).toBe('Appeal: your post was hidden')
    expect(moderationText('moderation-hide-reply')).toBe('We looked at a report and hid one of your comments.')
  })
})
