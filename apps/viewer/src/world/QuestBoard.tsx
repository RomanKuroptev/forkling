import { storeyHeight } from '@forkling/sim'
import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { useQuest } from './questStore.ts'
import { BOARD_W, boardHeightFor, boardLines, dayFor, questHref, type BoardLine } from './questBoardLayout.ts'
import { hoverStore, opens } from './hoverStore.ts'
import { nightFactor } from './night.ts'
import { COLORS, WINDOW } from './theme.ts'
import { useWorld } from './WorldContext.tsx'

/** The panel's picture is this many pixels across; its height follows the board's shape. */
const PX_W = 512
const TITLE_PX = 84
const MARGIN = 36
/** The legs lift the panel off the ground by this much (meters), and the slab is this thick. */
const LEG = 0.5
const SLAB = 0.14
/** How strongly the face and its frame glow by day and at night (the bloom's threshold is 0.9). */
const GLOW_DAY = 0.8
const GLOW_NIGHT = 1.7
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
  g.font = '700 52px "Courier New", monospace'
  g.textBaseline = 'middle'
  g.textAlign = 'left'
  g.fillText('rent.exe', 28, 14 + TITLE_PX / 2)
  // The three small buttons of a 95 window, as on the place signs beside it.
  g.fillStyle = WINDOW.body
  for (let k = 0; k < 3; k++) {
    g.fillRect(w - 28 - (k + 1) * 50, 14 + TITLE_PX / 2 - 16, 38, 32)
    g.strokeStyle = WINDOW.ink
    g.lineWidth = 3
    g.strokeRect(w - 28 - (k + 1) * 50, 14 + TITLE_PX / 2 - 16, 38, 32)
  }
  g.fillStyle = WINDOW.barText
  g.textBaseline = 'alphabetic'
  g.textAlign = 'center'
  const room = w - 2 * MARGIN
  let y = 14 + TITLE_PX + 24
  for (const line of lines) {
    const big = line.role === 'day'
    const px = big ? 112 : line.role === 'signal' ? 84 : 56
    g.font = `${line.role === 'trying' ? 700 : 800} ${px}px system-ui, "Segoe UI", Roboto, sans-serif`
    const rows = wrapWords(g, line.text, room)
    y += px * (big ? 0.95 : 1.05)
    if (line.role === 'signal') {
      // NO SIGNAL (look.md): terminal green on near black.
      g.fillStyle = WINDOW.ink
      g.fillRect(MARGIN, y - px * 1.05, room, px * 1.5)
      g.fillStyle = COLORS.green
    } else g.fillStyle = WINDOW.ink
    for (const row of rows) {
      g.fillText(row, w / 2, y, room)
      y += px * 1.15
    }
    y += big ? 8 : 10
  }
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.anisotropy = 4
  return texture
}

/**
 * The quest board (spec v5 8.2): the one thing in the world that is not a kit part. It stands where `questBoardSpot` says, the same
 * spot the walking grid blocks, as tall as the Workshop's front. The face glows (an emissive map of its own picture), so at night it
 * is a landmark. A tap opens the quest page in the same tab.
 */
export function QuestBoard() {
  const { board, world, simWorld, dayOne, clock } = useWorld()
  const faceMat = useRef<THREE.MeshStandardMaterial>(null)
  const frameMat = useRef<THREE.MeshStandardMaterial>(null)
  // Things that glow, glow by day too, and stronger at night (look.md rule 8): at night the face goes past the bloom's threshold, so a soft halo shows round it while the words (dark ink) stay sharp.
  useFrame(() => {
    const night = nightFactor(clock.hour())
    if (faceMat.current) faceMat.current.emissiveIntensity = GLOW_DAY + (GLOW_NIGHT - GLOW_DAY) * night
    if (frameMat.current) frameMat.current.emissiveIntensity = FRAME_DAY + (FRAME_NIGHT - FRAME_DAY) * night
  })
  const quest = useQuest()
  const host = world.places.find((p) => p.id === 'workshop') ?? world.places.find((p) => p.id === 'home')
  const height = boardHeightFor(host ? storeyHeight(host) * host.exterior.floors : 3.4)
  const day = dayOne && world.forkling.dayOne ? dayFor(world.forkling.dayOne, world.forkling.timezone, clock.now()) : 1
  const lines = useMemo(() => boardLines(quest, day), [quest, day])
  const face = useMemo(() => paintBoard(lines, height), [lines, height])
  const href = useMemo(() => questHref(location.href), [])
  useEffect(() => () => face.dispose(), [face])
  if (!board) return null
  const ground = simWorld.heightAt(board.x, board.z)
  const glow = new THREE.Color(WINDOW.body)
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
      <mesh name="quest-board-face" position={[0, LEG + height / 2, SLAB / 2 + 0.005]} raycast={() => null}>
        <planeGeometry args={[BOARD_W - 0.2, height - 0.2]} />
        <meshStandardMaterial ref={faceMat} map={face} emissiveMap={face} emissive={glow} emissiveIntensity={GLOW_DAY} roughness={0.9} />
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
