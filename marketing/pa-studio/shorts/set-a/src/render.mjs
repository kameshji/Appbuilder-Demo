#!/usr/bin/env node
/**
 * PA Studio shorts, set A: renders a1.html, a2.html and a3.html (HyperFrames compositions, 1080x1920, 30 fps) to
 * ../<name>.mp4 (H.264, yuv420p, with a silent AAC track) and ../<name>-cover.jpg. DEVELOPER TOOL.
 *
 *   node marketing/pa-studio/shorts/set-a/src/render.mjs              all three
 *   node marketing/pa-studio/shorts/set-a/src/render.mjs a2           one
 *   node .../render.mjs a1 --check                                    HyperFrames' check only
 *   node .../render.mjs a1 --snap=0,4,9.5                             stills (PNG) at these seconds, no video
 *
 * Needs node, npx (it fetches the hyperframes CLI, pinned below) and ffmpeg on PATH. Each video is staged as its own
 * HyperFrames project in the system's temp folder (the CLI works on a folder's index.html and writes its own working
 * files there), so nothing but the results is written into the repository.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'

const HF = 'hyperframes@0.9.102'
const here = import.meta.dirname
const out = path.resolve(here, '..')
const work = path.join(os.tmpdir(), 'pa-studio-shorts-set-a')
/** id: [file name, second of the cover frame] */
const VIDEOS = { a1: ['a1-spreadsheet-to-app', 9.3], a2: ['a2-your-data', 11.6], a3: ['a3-pay-once', 9.6] }

const args = process.argv.slice(2)
const ids = args.filter((a) => !a.startsWith('--'))
const flag = (n) => args.find((a) => a === `--${n}` || a.startsWith(`--${n}=`))
const q = (s) => `"${s}"`
const run = (cmd, argv, shell = false) => {
  const r = spawnSync(shell ? [cmd, ...argv].join(' ') : cmd, shell ? [] : argv, { stdio: 'inherit', shell })
  if (r.status !== 0) { console.error(`failed: ${cmd}`); process.exit(r.status ?? 1) }
}

function stage(id) {
  const dir = path.join(work, id)
  fs.rmSync(dir, { recursive: true, force: true })
  fs.mkdirSync(dir, { recursive: true })
  fs.copyFileSync(path.join(here, `${id}.html`), path.join(dir, 'index.html'))
  for (const f of ['shared.css', 'shared.js', 'hyperframes.json']) fs.copyFileSync(path.join(here, f), path.join(dir, f))
  fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify({ id: `pa-short-${id}`, name: `pa-short-${id}` }))
  fs.cpSync(path.join(here, 'assets'), path.join(dir, 'assets'), { recursive: true })
  return dir
}

for (const id of ids.length ? ids : Object.keys(VIDEOS)) {
  if (!VIDEOS[id]) { console.error(`unknown video: ${id}`); process.exit(1) }
  const [name, coverAt] = VIDEOS[id]
  const dir = stage(id)
  if (flag('check')) { run('npx', ['--yes', HF, 'check', q(dir)], true); continue }
  const snap = flag('snap')
  if (snap) {
    const to = path.join(work, `${id}-snap`)
    run('npx', ['--yes', HF, 'snapshot', q(dir), '--at', snap.split('=')[1], '--no-end', '-o', q(to)], true)
    console.log(`stills: ${to}`)
    continue
  }
  const raw = path.join(work, `${id}-raw.mp4`)
  run('npx', ['--yes', HF, 'render', q(dir), '-o', q(raw), '-f', '30', '--crf', '18', '--skill=hyperframes'], true)
  const mp4 = path.join(out, `${name}.mp4`)
  // the picture as rendered, plus a silent AAC track (some platforms refuse a file without sound)
  run('ffmpeg', ['-y', '-v', 'error', '-i', raw, '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo', '-map', '0:v:0', '-map', '1:a:0', '-shortest', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '96k', '-movflags', '+faststart', mp4])
  run('ffmpeg', ['-y', '-v', 'error', '-ss', String(coverAt), '-i', mp4, '-frames:v', '1', '-q:v', '2', '-update', '1', path.join(out, `${name}-cover.jpg`)])
  console.log(`${name}.mp4: ${(fs.statSync(mp4).size / 1048576).toFixed(2)} MB`)
}
