import { useEffect, useRef, useState } from 'react'
import { signal } from '../lib/beats'

// The full player's background, drawn on the GPU (WebGL2) and moved by the
// music (lib/beats `signal`):
//   kick      the color fields swell
//   snare     a sweep of light crosses the screen
//   hi-hats   a faint shimmer of light
//   bass      a deep glow rising from the bottom
//   build-up  the view slowly pushes in and the colors drain a little;
//   drop      then a flash and a ring bursting outward, colors back in full
//   quiet     the lights go down: dimmer, slower, a deeper vignette
//   bright    airy music shifts the light cooler, bassy music warmer
//   colors    the fields trade the cover's colors every beat and drift
//             faster with the energy; each kick flashes brighter
// Over it all, the cover itself, heavily blurred and slowly warping; it and
// the colors crossfade on a song change. Without WebGL2 the caller falls back.

const VERTEX = `#version 300 es
in vec2 a;
void main() { gl_Position = vec4(a, 0.0, 1.0); }`

const FRAGMENT = `#version 300 es
precision highp float;
out vec4 color;
uniform vec2 res;
uniform float time;
uniform sampler2D cover0, cover1;
uniform float coverMix;
uniform vec3 c0, c1, c2;
uniform float kick, snare, snareAge, hat, bass, energy, bright, build, dropAge, quiet, surge;
uniform float cycle; // eases up by one every beat: the fields trade colors
uniform float flow;  // the fields' own clock: faster with the music's energy
uniform float sure;  // how sure there's a steady beat, 0..1

// More (amount > 1) or less saturated.
vec3 saturate(vec3 c, float amount) {
  float l = dot(c, vec3(0.299, 0.587, 0.114));
  return clamp(mix(vec3(l), c, amount), 0.0, 1.0);
}

// Palette color i (wrapping), as the fields use it right now.
vec3 pick(vec3 pal[3], float i) {
  return pal[int(mod(i, 3.0))];
}

// A soft field of color drifting around a point.
vec3 field(vec2 p, vec2 center, float radius, vec3 tint) {
  float d = length(p - center);
  return tint * exp(-(d * d) / (radius * radius));
}

void main() {
  vec2 uv = gl_FragCoord.xy / res;
  vec2 p = (uv - 0.5) * vec2(res.x / res.y, 1.0);
  float t = time;

  // Camera: pushes in through a build-up, nudged by the kick.
  p *= 1.0 - build * 0.12 - kick * 0.012;

  // The cover, very blurred and slowly warping: only a faint base.
  vec2 tuv = 0.5 + p * 0.3 + 0.04 * vec2(sin(t * 0.21 + p.y * 2.3), cos(t * 0.17 + p.x * 2.1));
  tuv.y = 1.0 - tuv.y;
  vec3 cover = mix(textureLod(cover0, tuv, 6.0).rgb, textureLod(cover1, tuv, 6.0).rgb, coverMix);

  // Three color fields wandering (faster with the music), swelling with the
  // kick. Every beat they trade the cover's colors with a quick glide. The
  // colors stay the cover's own (only a little richer when it's loud).
  float swell = 1.0 + kick * 0.45 + energy * 0.15 + surge * 0.12;
  // On each kick the fields jolt outward from the middle, then ease back.
  float jolt = kick * 0.1;
  vec3 pal[3] = vec3[3](c0, c1, c2);
  float step_ = floor(cycle);
  float glide = smoothstep(0.0, 1.0, fract(cycle));
  float richness = 1.0 + energy * 0.25;
  vec3 tints[3];
  for (int i = 0; i < 3; i++) {
    vec3 c = mix(pick(pal, step_ + float(i)), pick(pal, step_ + float(i) + 1.0), glide);
    tints[i] = saturate(c, richness);
  }
  float f = flow;
  vec3 col = cover * 0.16;
  vec2 a0 = vec2(-0.45 + 0.35 * sin(f * 0.21), 0.25 + 0.25 * cos(f * 0.17));
  vec2 a1 = vec2(0.5 + 0.3 * cos(f * 0.19), -0.2 + 0.3 * sin(f * 0.23));
  vec2 a2 = vec2(0.05 + 0.4 * sin(f * 0.15), -0.35 + 0.22 * sin(f * 0.27));
  col += field(p, a0 * (1.0 + jolt), 0.55 * swell, tints[0]) * 0.6;
  col += field(p, a1 * (1.0 + jolt), 0.5 * swell, tints[1]) * 0.5;
  col += field(p, a2 * (1.0 + jolt), 0.42 * swell, tints[2]) * 0.42;

  // Bass: a deep glow rising from the bottom edge.
  col += c0 * smoothstep(0.5, -0.7, p.y) * bass * 0.22;

  // Snare: a soft, wide sweep of light crossing the screen.
  float across = dot(p, normalize(vec2(1.0, 0.35)));
  float sweep = exp(-pow((across - (-1.1 + snareAge * 3.0)) * 2.2, 2.0)) * exp(-snareAge * 2.5);
  col += mix(c1, vec3(1.0), 0.4) * sweep * min(snare + 0.2, 1.0) * 0.12 * step(snareAge, 1.2);

  // Hi-hats: a faint shimmer of light (no specks).
  col *= 1.0 + hat * 0.08 * (0.5 + 0.5 * sin(t * 9.0));

  // Drop: a flash, and a ring bursting outward.
  float flash = exp(-dropAge * 3.5);
  float ring = exp(-pow((length(p) - dropAge * 1.6) * 6.0, 2.0)) * exp(-dropAge * 1.8);
  col += mix(c1, vec3(1.0), 0.35) * (flash * 0.25 + ring * 0.3);

  // Colors drain through a build-up and come back on the drop.
  float grey = dot(col, vec3(0.299, 0.587, 0.114));
  col = mix(vec3(grey), col, clamp(1.0 - build * 0.4 + flash * 0.5 + surge * 0.15, 0.0, 1.3));

  // Color temperature: airy music cooler, bassy music warmer.
  col *= mix(vec3(1.05, 0.98, 0.92), vec3(0.93, 0.98, 1.06), bright);

  // Light level: dark like the rest of the app; up with energy, kicks and
  // song changes, down in quiet parts.
  // Each kick lifts the light (gently: already soft-edged and only on a sure beat).
  // On a steady beat the light pumps: much darker between kicks, springing
  // back up on each one. Without one it holds a steady level.
  float steady = 0.28 + energy * 0.1 + kick * 0.14 + surge * 0.12;
  float pump = 0.1 + energy * 0.05 + kick * 0.42 + surge * 0.1;
  col *= mix(steady, pump, sure) * (1.0 - quiet * 0.5);

  // Vignette, deeper when it's quiet.
  col *= 1.0 - smoothstep(0.3, 1.2, length(p * vec2(0.85, 1.0))) * (0.6 + quiet * 0.3);

  color = vec4(clamp(col, 0.0, 1.0), 1.0);
}`

type Rgb = [number, number, number]

// A song fading into the next: the background's colors and blurred cover
// morph over at least this long, evenly.
const MORPH_MS = 10_000
const parse = (css: string): Rgb => {
  const m = css.match(/[\d.]+/g)?.map(Number) ?? [90, 90, 90]
  return [m[0] / 255, m[1] / 255, m[2] / 255]
}

export default function CinemaBackdrop({
  cover,
  colors,
  paused,
  onUnsupported,
}: {
  cover?: string
  colors: string[]
  paused: boolean
  onUnsupported: () => void
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const latest = useRef({ cover, colors, paused })
  latest.current = { cover, colors, paused }
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    const el = canvas.current
    const gl = el?.getContext('webgl2', { antialias: false, alpha: false, powerPreference: 'high-performance' })
    if (!el || !gl) {
      setFailed(true)
      return onUnsupported()
    }
    const program = link(gl)
    if (!program) {
      setFailed(true)
      return onUnsupported()
    }
    gl.useProgram(program)
    const buffer = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
    const a = gl.getAttribLocation(program, 'a')
    gl.enableVertexAttribArray(a)
    gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0)
    const u = (name: string) => gl.getUniformLocation(program, name)
    const num = (v: number) => (Number.isFinite(v) ? v : 0)

    // Covers as textures with mipmaps (the blur); two, to crossfade.
    const textures = [makeTexture(gl), makeTexture(gl)]
    let shownCover: string | undefined
    let mix = 1 // 1: showing textures[1]
    let mixFrom = 0
    let fadeMs = 500
    // How long the colors take for the change happening now (as the cover).
    const morphDuration = () => {
      const change = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--song-transition')) || 500
      return change >= 1000 ? Math.max(MORPH_MS, change) : change
    }
    const load = (url: string) => {
      // Fetched with CORS (i.scdn.co allows it), so the GPU may read it; an
      // <img> copy cached without CORS would otherwise be refused.
      fetch(url, { mode: 'cors' })
        .then((r) => r.blob())
        .then((blob) => createImageBitmap(blob))
        .then((img) => {
          if (latest.current.cover !== url) return
          // The one on screen becomes the "from" texture; the new one fades in.
          ;[textures[0], textures[1]] = [textures[1], textures[0]]
          upload(gl, textures[1], img)
          mix = shownCover ? 0 : 1
          mixFrom = performance.now()
          // A song fading into the next: a long, even morph (at least 10 s);
          // a skip or a picked song: as quick as the rest of the app.
          const change = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--song-transition')) || 500
          fadeMs = change >= 1000 ? Math.max(MORPH_MS, change) : change
          shownCover = url
        })
        .catch((e) => console.error('Background cover failed:', e))
    }

    // Colors glide to the new song's over the same time.
    // Always three colors, even while the cover's are still being worked out
    // (the palette can start with just one).
    const three = (list: string[]) => [0, 1, 2].map((i) => parse(list[i] ?? list[0] ?? 'rgb(90 90 90)'))
    let current = three(latest.current.colors)
    let morph = { key: '', from: current, to: current, at: 0, ms: 1 }
    let lastFrame = performance.now()
    let clock = 0
    let frame = 0
    let requested: string | undefined
    let cycle = 0
    let tradeTarget = 0
    let tradedAt = 0
    let lastTrade = 0
    let flowClock = 0

    const draw = (now: number) => {
      try {
        render(now)
      } catch (e) {
        console.error('Background frame failed:', e)
      }
      frame = requestAnimationFrame(draw)
    }
    const render = (now: number) => {
      const dt = Math.min(0.1, (now - lastFrame) / 1000)
      lastFrame = now
      const { cover, colors, paused } = latest.current
      if (cover && cover !== requested) {
        requested = cover
        load(cover)
      }
      clock += dt * (paused ? 0.05 : 1 - signal.quiet * 0.5) // slower when quiet, near still when paused

      // Half resolution: it's all soft light, and it keeps the GPU cool.
      const scale = 0.5 * Math.min(window.devicePixelRatio || 1, 2)
      const w = Math.max(1, Math.round(el.clientWidth * scale))
      const h = Math.max(1, Math.round(el.clientHeight * scale))
      if (el.width !== w || el.height !== h) {
        el.width = w
        el.height = h
      }
      gl.viewport(0, 0, w, h)

      const target = three(colors)
      // Colors: an even morph from where they were to the new song's, over
      // the same time as the cover (not a quick ease that snaps then lingers).
      const key = target.flat().map((v) => v.toFixed(3)).join()
      if (key !== morph.key) morph = { key, from: current, to: target, at: now, ms: morphDuration() }
      const tm = Math.min(1, (now - morph.at) / morph.ms)
      const e = tm * tm * (3 - 2 * tm) // smooth start and end
      current = morph.from.map((c, i) => c.map((v, j) => v + (morph.to[i][j] - v) * e) as Rgb)
      if (mix < 1) mix = Math.min(1, (now - mixFrom) / fadeMs)

      gl.uniform2f(u('res'), w, h)
      gl.uniform1f(u('time'), clock)
      gl.activeTexture(gl.TEXTURE0)
      gl.bindTexture(gl.TEXTURE_2D, textures[0])
      gl.uniform1i(u('cover0'), 0)
      gl.activeTexture(gl.TEXTURE1)
      gl.bindTexture(gl.TEXTURE_2D, textures[1])
      gl.uniform1i(u('cover1'), 1)
      gl.uniform1f(u('coverMix'), mix)
      gl.uniform3f(u('c0'), ...current[0])
      gl.uniform3f(u('c1'), ...current[1])
      gl.uniform3f(u('c2'), ...current[2])
      const s = signal
      gl.uniform1f(u('kick'), num(s.kick))
      gl.uniform1f(u('snare'), num(s.snare))
      gl.uniform1f(u('snareAge'), num((now - s.snareAt) / 1000))
      gl.uniform1f(u('hat'), num(s.hat))
      gl.uniform1f(u('bass'), num(s.bass))
      gl.uniform1f(u('energy'), num(s.energy))
      gl.uniform1f(u('bright'), num(s.bright))
      gl.uniform1f(u('build'), num(s.build))
      gl.uniform1f(u('dropAge'), num((now - s.dropAt) / 1000))
      gl.uniform1f(u('quiet'), num(s.quiet))
      gl.uniform1f(u('surge'), num(s.surge))
      // On a sure, steady beat the fields trade colors, at most ~2 times a
      // second (easy on the eyes); `cycle` eases to the next whole number.
      // Flow: their own clock, faster with the energy and
      // the tempo (accumulated, so a change never makes them jump).
      if (s.sure > 0.35 && now - lastTrade > 480 && s.beats > tradedAt) {
        tradedAt = s.beats
        lastTrade = now
        tradeTarget++
      }
      cycle += (tradeTarget - cycle) * Math.min(1, dt * 7)
      const fast = Math.min(1, Math.max(0, (s.bpm - 90) / 50))
      flowClock += dt * (0.7 + (s.energy * 2.2 + fast * 1.4 + s.build * 1.5) * s.sure) * (paused ? 0.05 : 1 - s.quiet * 0.6)
      gl.uniform1f(u('cycle'), num(cycle))
      gl.uniform1f(u('flow'), num(flowClock))
      gl.uniform1f(u('sure'), num(Math.min(1, Math.max(0, (s.sure - 0.3) / 0.5))))
      gl.drawArrays(gl.TRIANGLES, 0, 3)
    }
    frame = requestAnimationFrame(draw)
    return () => {
      cancelAnimationFrame(frame)
      textures.forEach((t) => gl.deleteTexture(t))
      gl.deleteBuffer(buffer)
      gl.deleteProgram(program)
    }
  }, [onUnsupported])

  if (failed) return null
  return <canvas ref={canvas} aria-hidden className="absolute inset-0 -z-10 size-full" />
}

function link(gl: WebGL2RenderingContext) {
  const compile = (type: number, source: string) => {
    const shader = gl.createShader(type)!
    gl.shaderSource(shader, source)
    gl.compileShader(shader)
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      console.error(gl.getShaderInfoLog(shader))
      return null
    }
    return shader
  }
  const vs = compile(gl.VERTEX_SHADER, VERTEX)
  const fs = compile(gl.FRAGMENT_SHADER, FRAGMENT)
  if (!vs || !fs) return null
  const program = gl.createProgram()!
  gl.attachShader(program, vs)
  gl.attachShader(program, fs)
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    console.error(gl.getProgramInfoLog(program))
    return null
  }
  return program
}

function makeTexture(gl: WebGL2RenderingContext) {
  const texture = gl.createTexture()!
  gl.bindTexture(gl.TEXTURE_2D, texture)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([40, 40, 40, 255]))
  return texture
}

function upload(gl: WebGL2RenderingContext, texture: WebGLTexture, img: ImageBitmap) {
  gl.bindTexture(gl.TEXTURE_2D, texture)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img)
  gl.generateMipmap(gl.TEXTURE_2D)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.MIRRORED_REPEAT)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.MIRRORED_REPEAT)
}
