import { storeyHeight } from '@forkling/sim'
import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { useQuest } from './questStore.ts'
import { BOARD_W, boardHeightFor, boardLines, dayFor, fitPx, questHref, type BoardLine } from './questBoardLayout.ts'
import { hoverStore, opens } from './hoverStore.ts'
import { nightFactor } from './night.ts'
import { COLORS, WINDOW } from './theme.ts'
import { useWorld } from './WorldContext.tsx'

/** The panel's picture is this many pixels across; its height follows the board's shape. */
const PX_W = 512
/** Look.md's type rule: Press Start 2P for the headline, VT323 for the text (loaded by the page's CSS). */
const PIXEL = '"Press Start 2P", monospace'
const TEXT = 'VT323, monospace'
const TITLE_PX = 100
const MARGIN = 36
/** The legs lift the panel off the ground by this much (meters), and the slab is this thick. */
const LEG = 0.5
const SLAB = 0.14
/** The face is drawn unlit with its colours multiplied by this, so the ink stays ink and only the light parts pass the bloom's threshold (0.9) at night; the frame glows by emissive. */
const GLOW_DAY = 1
const GLOW_NIGHT = 1.45
const FRAME_DAY = 0.15
const FRAME_NIGHT = 1.1

/** Words onto lines no wider than `room` pixels, measured in the font the canvas has set. */
function wrapWords(g: CanvasRenderingContext2D, text: string, room: number): string[] {
  const lines: string[] = []
  let line = ''
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const next = line ? `${line} ${word}` : word
    if (line && g.measureText(next).width > room) {
      lines.push(line)
      line = word
    } else line = next
  }
  if (line) lines.push(line)
  return lines
}

/** The board's face, painted as a small 95-style window: title bar "rent.exe", then the day, the money and what Merge is trying. */
function paintBoard(lines: readonly BoardLine[], height: number): THREE.CanvasTexture {
  const w = PX_W
  const h = Math.round((PX_W * (height - 0.2)) / (BOARD_W - 0.2))
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const g = canvas.getContext('2d')!
  g.fillStyle = WINDOW.ink
  g.fillRect(0, 0, w, h)
  g.fillStyle = WINDOW.body
  g.fillRect(8, 8, w - 16, h - 16)
  const bar = g.createLinearGradient(0, 0, w, 0)
  bar.addColorStop(0, WINDOW.barFrom)
  bar.addColorStop(1, WINDOW.barTo)
  g.fillStyle = bar
  g.fillRect(14, 14, w - 28, TITLE_PX)
  g.fillStyle = WINDOW.barText
  g.font = `400 34px ${PIXEL}`
  g.textBaseline = 'middle'
  g.textAlign = 'left'
  g.fillText('rent.exe', 28, 14 + TITLE_PX / 2)
  // The three small buttons of a 95 window, as on the place signs beside it.
  g.fillStyle = WINDOW.body
  for (let k = 0; k < 3; k++) {
    g.fillRect(w - 28 - (k + 1) * 50, 14 + TITLE_PX / 2 - 18, 40, 36)
    g.strokeStyle = WINDOW.ink
    g.lineWidth = 3
    g.strokeRect(w - 28 - (k + 1) * 50, 14 + TITLE_PX / 2 - 18, 40, 36)
  }
  g.fillStyle = WINDOW.barText
  g.textBaseline = 'alphabetic'
  g.textAlign = 'center'
  const room = w - 2 * MARGIN
  let y = 14 + TITLE_PX + 24
  for (const line of lines) {
    const big = line.role === 'day'
    if (line.role === 'signal') {
      // NO SIGNAL (look.md): terminal green on near black, on one line sized to fit inside its bar with room to spare (#614).
      const pad = 24
      const px = fitPx((size) => {
        g.font = `400 ${size}px ${PIXEL}`
        return g.measureText(line.text).width
      }, 48, room - 2 * pad)
      g.font = `400 ${px}px ${PIXEL}`
      const barH = Math.round(px * 1.9)
      y += 12
      g.fillStyle = WINDOW.ink
      g.fillRect(MARGIN, y, room, barH)
      g.fillStyle = COLORS.green
      g.textBaseline = 'middle'
      g.fillText(line.text, w / 2, y + barH / 2 + px * 0.06)
      g.textBaseline = 'alphabetic'
      y += barH + 30
      continue
    }
    const note = line.role === 'note'
    const px = big ? 60 : note ? 52 : 68
    g.font = `400 ${px}px ${big ? PIXEL : TEXT}`
    const rows = wrapWords(g, line.text, note ? room - 24 : room)
    y += px * (big ? 0.9 : 0.8)
    g.fillStyle = WINDOW.ink
    // VT323 is a thin face: a stroke the colour of the text gives it weight, so the bloom at night does not wash it out.
    g.strokeStyle = g.fillStyle
    g.lineWidth = big ? 0 : note ? 2 : 3
    for (const row of rows) {
      if (g.lineWidth > 0) g.strokeText(row, w / 2, y, room)
      g.fillText(row, w / 2, y, room)
      y += px * 1.0
    }
    y += big ? 8 : 10
  }
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.anisotropy = 4
  return texture
}

/** How strong the night glow round the board is (0 to 1 of its picture). */
const HALO_NIGHT = 1
/** A soft round-edged glow in the board's frame colour, fading to nothing at its sides. */
function haloTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas')
  c.width = c.height = 128
  const g = c.getContext('2d')!
  const r = g.createRadialGradient(64, 64, 8, 64, 64, 64)
  r.addColorStop(0, COLORS.hotPink)
  r.addColorStop(1, 'rgb(0,0,0)')
  g.fillStyle = r
  g.fillRect(0, 0, 128, 128)
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  return t
}

/** True once the pixel fonts the board is painted in have loaded (the page asks for them in its CSS); the board is painted again then. */
function useFontsReady(): boolean {
  const [ready, setReady] = useState(false)
  useEffect(() => {
    let gone = false
    void Promise.all([document.fonts.load(`34px ${PIXEL}`), document.fonts.load(`68px ${TEXT}`)]).then(() => !gone && setReady(true), () => {})
    return () => {
      gone = true
    }
  }, [])
  return ready
}

/**
 * The quest board (spec v5 8.2): the one thing in the world that is not a kit part. It stands where `questBoardSpot` says, the same
 * spot the walking grid blocks, as tall as the Workshop's front. The face glows (an emissive map of its own picture), so at night it
 * is a landmark. A tap opens the quest page in the same tab.
 */
export function QuestBoard() {
  const { board, world, simWorld, dayOne, clock } = useWorld()
  const faceMat = useRef<THREE.MeshBasicMaterial>(null)
  const frameMat = useRef<THREE.MeshStandardMaterial>(null)
  const haloMat = useRef<THREE.MeshBasicMaterial>(null)
  const halo = useMemo(() => haloTexture(), [])
  useEffect(() => () => halo.dispose(), [halo])
  // Things that glow, glow by day too, and stronger at night (look.md rule 8): at night the face goes past the bloom's threshold, so a soft halo shows round it while the words (dark ink, multiplied too, still dark) stay sharp.
  useFrame(() => {
    const night = nightFactor(clock.hour())
    if (faceMat.current) faceMat.current.color.setScalar(GLOW_DAY + (GLOW_NIGHT - GLOW_DAY) * night)
    if (haloMat.current) haloMat.current.opacity = HALO_NIGHT * night
    if (frameMat.current) frameMat.current.emissiveIntensity = FRAME_DAY + (FRAME_NIGHT - FRAME_DAY) * night
  })
  const quest = useQuest()
  const fonts = useFontsReady()
  const host = world.places.find((p) => p.id === 'workshop') ?? world.places.find((p) => p.id === 'home')
  const height = boardHeightFor(host ? storeyHeight(host) * host.exterior.floors : 3.4)
  const day = dayOne && world.forkling.dayOne ? dayFor(world.forkling.dayOne, world.forkling.timezone, clock.now()) : 1
  const lines = useMemo(() => boardLines(quest, day), [quest, day])
  const face = useMemo(() => paintBoard(lines, height), [lines, height, fonts])
  const href = useMemo(() => questHref(location.href), [])
  useEffect(() => () => face.dispose(), [face])
  if (!board) return null
  const ground = simWorld.heightAt(board.x, board.z)
  const frame = new THREE.Color(COLORS.hotPink)
  return (
    <group name="quest-board" position={[board.x, ground, board.z]} rotation={[0, board.yaw, 0]}>
      <mesh position={[0, 0.02, 0.1]} rotation={[-Math.PI / 2, 0, 0]} raycast={() => null}>
        <circleGeometry args={[1.5, 24]} />
        <meshBasicMaterial color={COLORS.deep} transparent opacity={0.28} depthWrite={false} />
      </mesh>
      {[-0.85, 0.85].map((x) => (
        <mesh key={x} position={[x, LEG / 2, 0]}>
          <boxGeometry args={[0.16, LEG, 0.16]} />
          <meshStandardMaterial color={COLORS.purple} roughness={0.9} />
        </mesh>
      ))}
      <mesh position={[0, LEG + height / 2, 0]}>
        <boxGeometry args={[BOARD_W, height, SLAB]} />
        <meshStandardMaterial ref={frameMat} color={COLORS.hotPink} emissive={frame} emissiveIntensity={FRAME_DAY} roughness={0.9} />
      </mesh>
      {/* A soft glow in the air round the board, only at night: the bloom alone gave it too little halo from far away. */}
      <mesh position={[0, LEG + height / 2, -0.2]} raycast={() => null} renderOrder={2}>
        <planeGeometry args={[BOARD_W + 7, height + 7]} />
        <meshBasicMaterial ref={haloMat} map={halo} transparent opacity={0} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
      </mesh>
      <mesh name="quest-board-face" position={[0, LEG + height / 2, SLAB / 2 + 0.005]} raycast={() => null}>
        <planeGeometry args={[BOARD_W - 0.2, height - 0.2]} />
        <meshBasicMaterial ref={faceMat} map={face} toneMapped={false} />
      </mesh>
      <mesh
        position={[0, LEG + height / 2, 0]}
        onClick={opens(() => location.assign(href))}
        onPointerOver={() => hoverStore.set({ title: 'The quest', text: 'Tap to open the quest page' })}
        onPointerOut={() => hoverStore.set(null)}
      >
        <boxGeometry args={[BOARD_W, height, 0.6]} />
        <meshBasicMaterial transparent opacity={0} depthWrite={false} />
      </mesh>
    </group>
  )
}
