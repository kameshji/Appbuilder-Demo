/**
 * Community (PA Studio), package C2: the Profile tab. The person's own account (name, handle, headline) with About,
 * Skills and Links, who sees each of the three (everybody, or only connections), and whether the profile is shown
 * in search. One Edit mode saves everything at once. The photo (package C6) is changed and removed beside the name,
 * at once and without Edit. Leaving the community is at the bottom of this tab.
 */
import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Spinner } from '@/components/ui/spinner'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { ConfirmDialog, Field, Panel, errMsg, useToast } from '../kit'
import { NameForm } from './CommunityForum'
import { Avatar, PictureButton } from './CommunityPicture'
import {
  ABOUT_MAX, EMPTY_PROFILE, HEADLINE_MAX, LINKS_MAX, NAME_MAX, SKILLS_MAX, VISIBILITY_LABEL, isWebLink, leaveCommunity, parseLinks, parseSkills, profileProblem,
  savePhoto, saveProfile, type CommunityAccount, type CommunityProfile, type CommunityView, type ProfilePart, type Visibility,
} from './communityApi'
import { offered } from './phoneRules'
import { PHOTO_SIDE } from './postRules'
import { useOnPhone } from './useOnPhone'

interface Draft { name: string; headline: string; about: string; skills: string; links: string; visibility: Record<ProfilePart, Visibility>; listed: boolean }
const SEEN_BY: Record<Visibility, string> = { public: 'Seen by everybody', connections: 'Seen by your connections' }
const LISTED_OFF = 'you are not found in search, and people you are not connected with cannot see your profile.'

export function ProfileTab({ account: a, profile, named = true, onView }: { account: CommunityAccount; profile: CommunityProfile | null | undefined; named?: boolean; onView(v: CommunityView): void }) {
  const p = profile ?? EMPTY_PROFILE
  // on a phone the profile is read; it is changed, and the community left, on the computer
  const onPhone = useOnPhone()
  const [draft, setDraft] = useState<Draft | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [leaving, setLeaving] = useState(false)
  const { toast, fail } = useToast()
  // the photo as the server keeps it now; what the page reads every 15 seconds follows a moment later
  const [photo, setPhoto] = useState<string | null>(p.photo ?? null)
  const [photoBusy, setPhotoBusy] = useState(false)
  const [photoError, setPhotoError] = useState('')
  const shownPhoto = p.photo ?? null
  useEffect(() => { setPhoto(shownPhoto) }, [shownPhoto])
  const putPhoto = async (image: string | null) => {
    setPhotoBusy(true)
    setPhotoError('')
    try {
      const r = await savePhoto(image)
      setPhoto(r.photo)
      toast(image ? 'Photo changed.' : 'Photo removed.', 'success')
    } catch (e) {
      fail(e)
    } finally {
      setPhotoBusy(false)
    }
  }

  const edit = () => {
    setError('')
    setDraft({ name: a.name, headline: a.headline, about: p.about, skills: p.skills.join(', '), links: p.links.join('\n'), visibility: { ...p.visibility }, listed: p.listed })
  }
  const save = async (e: FormEvent) => {
    e.preventDefault()
    if (!draft) return
    const problem = profileProblem(draft)
    if (problem) { setError(problem); return }
    setBusy(true)
    setError('')
    try {
      onView(await saveProfile({
        name: draft.name.trim(), headline: draft.headline.trim(), about: draft.about.trim(), skills: parseSkills(draft.skills), links: parseLinks(draft.links),
        visibility: draft.visibility, listed: draft.listed,
      }))
      setDraft(null)
    } catch (err) {
      setError(errMsg(err))
    } finally {
      setBusy(false)
    }
  }

  // an account the computer made by itself: the person chooses how they appear before anything else here
  if (!named) {
    return (
      <Panel className="p-5" data-testid="community-choose-name">
        <h2 className="text-sm font-semibold">How you appear in the community</h2>
        <p className="mt-1 text-sm text-muted-foreground">You are a member because this copy of PA Studio is activated. Choose a name and a handle to post, comment and fill in a profile.</p>
        {offered('chooseName', onPhone) ? <NameForm handle={a.handle} name={a.name} onDone={onView} /> : <p className="mt-3 text-sm text-muted-foreground">Choose your name on the computer.</p>}
      </Panel>
    )
  }

  return (
    <div>
      <Panel className="p-5" data-testid="community-account">
        {draft && offered('editProfile', onPhone) ? (
          <form onSubmit={(e) => void save(e)} className="grid gap-4" autoComplete="off">
            <Field label="Your name" htmlFor="cm-name"><Input id="cm-name" value={draft.name} maxLength={NAME_MAX} onChange={(e) => setDraft({ ...draft, name: e.target.value })} data-testid="community-name" /></Field>
            <Field label="Headline" htmlFor="cm-headline" hint="One line about what you do."><Input id="cm-headline" value={draft.headline} maxLength={HEADLINE_MAX} onChange={(e) => setDraft({ ...draft, headline: e.target.value })} data-testid="community-headline" /></Field>
            <EditPart id="cm-about" label="About" part="about" draft={draft} setDraft={setDraft} hint={`${draft.about.length} of ${ABOUT_MAX} characters.`}>
              <Textarea id="cm-about" rows={6} maxLength={ABOUT_MAX} value={draft.about} onChange={(e) => setDraft({ ...draft, about: e.target.value })} data-testid="community-about" />
            </EditPart>
            <EditPart id="cm-skills" label="Skills" part="skills" draft={draft} setDraft={setDraft} hint={`Separate them with commas, for example: bookkeeping, excel, c#. At most ${SKILLS_MAX}, each up to 30 characters.`}>
              <Input id="cm-skills" value={draft.skills} spellCheck={false} onChange={(e) => setDraft({ ...draft, skills: e.target.value })} data-testid="community-skills" />
            </EditPart>
            <EditPart id="cm-links" label="Links" part="links" draft={draft} setDraft={setDraft} hint={`One link per line, each starting with https://. At most ${LINKS_MAX}.`}>
              <Textarea id="cm-links" rows={3} spellCheck={false} value={draft.links} onChange={(e) => setDraft({ ...draft, links: e.target.value })} data-testid="community-links" />
            </EditPart>
            <div className="grid gap-1.5">
              <div className="flex items-center gap-3">
                <Switch id="cm-listed" checked={draft.listed} onCheckedChange={(listed) => setDraft({ ...draft, listed })} data-testid="community-listed" />
                <Label htmlFor="cm-listed" className="text-sm font-normal">Show my profile in search</Label>
              </div>
              <p className="text-xs text-muted-foreground">When this is off, {LISTED_OFF}</p>
            </div>
            {error && <p className="text-sm text-destructive" role="alert" data-testid="community-error">{error}</p>}
            <div className="flex gap-2">
              <Button type="submit" size="sm" disabled={busy || draft.name.trim().length < 2} data-testid="community-save">{busy && <Spinner />} Save</Button>
              <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => { setDraft(null); setError('') }} data-testid="community-cancel">Cancel</Button>
            </div>
          </form>
        ) : (
          <>
            <div className="flex flex-wrap items-start gap-3">
              <Avatar photo={photo} name={a.name} className="size-16 text-lg" />
              <div className="min-w-0 flex-1">
                <div className="text-base font-semibold" data-testid="community-shown-name">{a.name}</div>
                <div className="text-sm text-muted-foreground" data-testid="community-shown-handle">@{a.handle}</div>
                {a.headline && <div className="mt-1 text-sm" data-testid="community-shown-headline">{a.headline}</div>}
                {a.status !== 'active' && <div className="mt-2 text-sm text-destructive">This account is suspended. Write to support to learn why.</div>}
              </div>
              {offered('editProfile', onPhone) && <Button size="sm" variant="outline" onClick={edit} data-testid="community-edit">Edit</Button>}
            </div>
            {offered('photo', onPhone) && <div className="mt-3 flex flex-wrap items-center gap-3" data-testid="profile-photo">
              <PictureButton maxSide={PHOTO_SIDE} disabled={photoBusy} onPick={(b64) => void putPhoto(b64)} onError={setPhotoError} testId="profile-photo-change">{photo ? 'Change photo' : 'Add a photo'}</PictureButton>
              {photo && <button type="button" className="text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline disabled:opacity-50" disabled={photoBusy} onClick={() => void putPhoto(null)} data-testid="profile-photo-remove">Remove photo</button>}
              <span className="text-xs text-muted-foreground">Everybody who sees your name sees your photo.</span>
            </div>}
            {photoError && <p className="mt-2 text-sm text-destructive" role="alert" data-testid="profile-photo-error">{photoError}</p>}
            <ShownPart title="About" seen={p.visibility.about} empty={!p.about} readOnly={onPhone}>
              <p className="whitespace-pre-wrap break-words text-sm" data-testid="community-shown-about">{p.about}</p>
            </ShownPart>
            <ShownPart title="Skills" seen={p.visibility.skills} empty={p.skills.length === 0} readOnly={onPhone}>
              <div className="flex flex-wrap gap-1.5" data-testid="community-shown-skills">{p.skills.map((s) => <Badge key={s} variant="secondary">{s}</Badge>)}</div>
            </ShownPart>
            <ShownPart title="Links" seen={p.visibility.links} empty={p.links.length === 0} readOnly={onPhone}>
              <ul className="grid gap-1 text-sm" data-testid="community-shown-links">
                {p.links.map((l) => <li key={l} className="break-all">{isWebLink(l) ? <a className="text-primary underline-offset-2 hover:underline" href={l} target="_blank" rel="noreferrer noopener">{l}</a> : l}</li>)}
              </ul>
            </ShownPart>
            <p className="mt-5 border-t border-border pt-3 text-xs text-muted-foreground" data-testid="community-shown-listed">
              {p.listed ? 'Your profile is shown in search.' : `Your profile is not shown in search: ${LISTED_OFF}`}
            </p>
          </>
        )}
      </Panel>

      {!offered('editProfile', onPhone) && <p className="mt-3 text-xs text-muted-foreground" data-testid="community-profile-on-computer">You change your profile and your photo on the computer.</p>}
      {offered('leave', onPhone) && (
        <>
          <p className="mt-6 text-xs text-muted-foreground">
            {' '}
            <button type="button" className="underline-offset-2 hover:underline" onClick={() => setLeaving(true)} data-testid="community-leave">Turn off the community on this computer</button>
          </p>
          <ConfirmDialog
            open={leaving} onOpenChange={setLeaving} title="Turn off the community?" confirmLabel="Turn off and delete my account"
            description={<p>Your account @{a.handle}, your posts and your comments are deleted at PA Studio&apos;s server, and the handle becomes free for somebody else. Nothing on this computer is deleted. You can turn the community on again later; that makes a new account.</p>}
            onConfirm={async () => { onView(await leaveCommunity()) }}
          />
        </>
      )}
    </div>
  )
}

/** one of About, Skills, Links while editing: its field, and who sees it */
function EditPart({ id, label, part, draft, setDraft, hint, children }: { id: string; label: string; part: ProfilePart; draft: Draft; setDraft(d: Draft): void; hint: string; children: ReactNode }) {
  return (
    <div className="grid gap-1.5">
      <div className="flex items-center gap-2">
        <Label htmlFor={id} className="flex-1 text-xs font-medium">{label}</Label>
        <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
          Seen by
          <select
            aria-label={`Who sees ${label}`} value={draft.visibility[part]} data-testid={`community-vis-${part}`}
            className="h-7 rounded-md border border-input bg-background px-2 text-xs text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/30"
            onChange={(e) => setDraft({ ...draft, visibility: { ...draft.visibility, [part]: e.target.value === 'connections' ? 'connections' : 'public' } })}
          >
            <option value="public">{VISIBILITY_LABEL.public}</option>
            <option value="connections">{VISIBILITY_LABEL.connections}</option>
          </select>
        </label>
      </div>
      {children}
      <p className="text-xs text-muted-foreground">{hint}</p>
    </div>
  )
}

/** one of About, Skills, Links as it stands, with who sees it */
function ShownPart({ title, seen, empty, readOnly = false, children }: { title: string; seen: Visibility; empty: boolean; /** nothing can be added here (a phone) */ readOnly?: boolean; children: ReactNode }) {
  return (
    <section className="mt-5">
      <div className="mb-1.5 flex items-baseline gap-2">
        <h2 className="text-xs font-medium text-muted-foreground">{title}</h2>
        <span className="text-[11px] text-muted-foreground">{SEEN_BY[seen]}</span>
      </div>
      {empty ? <p className="text-sm text-muted-foreground">{readOnly ? 'Nothing yet.' : 'Nothing yet. Choose Edit to add it.'}</p> : children}
    </section>
  )
}
