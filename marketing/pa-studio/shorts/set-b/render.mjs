#!/usr/bin/env node
/**
 * PA Studio shorts, set B: renders b1.html, b2.html and b3.html (1080x1920, 30 fps) to MP4 with HyperFrames, adds a
 * silent AAC track (platforms expect one) and takes each video's cover picture. DEVELOPER TOOL.
 *
 *   node marketing/pa-studio/shorts/set-b/render.mjs            all three
 *   node marketing/pa-studio/shorts/set-b/render.mjs b2         one
 *
 * Needs: npx (HyperFrames 0.9.x is fetched by it), ffmpeg on the PATH. The pictures are rendered in a temporary
 * folder outside the repository; only the finished MP4 and JPG are written here.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'

const here = import.meta.dirname
// name, the composition, the finished file, the second the cover is taken at
const VIDEOS = [
  ['b1', 'b1.html', 'b1-four-apps', 2.5],
  ['b2', 'b2.html', 'b2-phone', 2.3],
  ['b3', 'b3.html', 'b3-assistant', 2.5],
]
const CRF = process.env.CRF ?? '20'
const only = process.argv[2]
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pa-shorts-b-'))
const run = (cmd, args, opts = {}) => {
  const r = spawnSync(cmd, args, { stdio: 'inherit', cwd: here, ...opts })
  if (r.status !== 0) { console.error(`failed: ${cmd} ${args.join(' ')}`); process.exit(r.status ?? 1) }
}
try {
  for (const [name, comp, out, coverAt] of VIDEOS) {
    if (only && only !== name) continue
    const raw = path.join(tmp, `${name}.mp4`)
    run(`npx --yes hyperframes@0.9.102 render . -c ${comp} -o "${raw}" --fps 30 --crf ${CRF} --quiet`, [], { shell: true })
    run('ffmpeg', ['-v', 'error', '-y', '-i', raw, '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo', '-shortest', '-map', '0:v', '-map', '1:a',
      '-c:v', 'copy', '-c:a', 'aac', '-b:a', '64k', '-movflags', '+faststart', path.join(here, `${out}.mp4`)])
    run('ffmpeg', ['-v', 'error', '-y', '-ss', String(coverAt), '-i', raw, '-frames:v', '1', '-q:v', '2', path.join(here, `${out}-cover.jpg`)])
    console.log(`${out}.mp4 ${(fs.statSync(path.join(here, `${out}.mp4`)).size / 1048576).toFixed(1)} MB`)
  }
} finally {
  fs.rmSync(tmp, { recursive: true, force: true })
}
