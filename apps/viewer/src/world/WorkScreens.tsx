import { useEffect, useMemo, useState } from 'react'
import * as THREE from 'three'
import { qaMode } from '../qa/params.ts'
import { qaRegistry } from '../qa/registry.ts'
import { paintTitle } from './paintTitle.ts'
import { SCREEN } from './theme.ts'
import { fitRect, type ScreenFace } from './screenFaces.ts'

const PLANE = new THREE.PlaneGeometry(1, 1)
/** The title card's canvas, in pixels: the screen's own shape (0.76 by 0.46 m). */
const CARD = { w: 512, h: 310, pad: 28 } as const

/** A work's title in terminal green on near black, as Merge's own screen shows words, wrapped to at most four lines. */
function titleCard(title: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = CARD.w
  canvas.height = CARD.h
  paintTitle(canvas.getContext('2d')!, title, { x: 0, y: 0, w: CARD.w, h: CARD.h }, { pad: CARD.pad, maxPx: 44, minPx: 22 })
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.anisotropy = 4
  return texture
}

/** The strip under a project's picture, in card pixels. */
const STRIP_H = 56

/**
 * The picture whole on the screen's card, never stretched: fitted in the card, with dark bars where its shape differs (a tall phone
 * picture gets side bars), and for a project a strip under it with the project's name.
 */
function framedPicture(image: HTMLImageElement, strip: string | null): THREE.CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = CARD.w
  canvas.height = CARD.h
  const g = canvas.getContext('2d')!
  g.fillStyle = SCREEN.off
  g.fillRect(0, 0, CARD.w, CARD.h)
  const room = { x: 0, y: 0, w: CARD.w, h: strip ? CARD.h - STRIP_H : CARD.h }
  const at = fitRect(image.naturalWidth, image.naturalHeight, room)
  g.drawImage(image, at.x, at.y, at.w, at.h)
  if (strip) paintTitle(g, strip, { x: 0, y: CARD.h - STRIP_H, w: CARD.w, h: STRIP_H }, { pad: 12, maxPx: 26, minPx: 12, maxLines: 1 })
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.anisotropy = 4
  return texture
}

/**
 * One screen: its work's title at once, then its thumbnail once that has loaded (a picture that does not load leaves the title).
 * Unlit, so the screen carries its own light at night as look.md asks. Tells the audit harness what it shows (`qaRegistry.screens`).
 */
function Face({ face, url }: { face: ScreenFace; url: string | null }) {
  const card = useMemo(() => titleCard(face.title), [face.title])
  const [picture, setPicture] = useState<THREE.Texture | null>(null)
  useEffect(() => {
    if (qaMode) qaRegistry.screens.set(face.key, 'title')
    let gone = false
    let loaded: THREE.Texture | null = null
    if (url) {
      const image = new Image()
      image.crossOrigin = 'anonymous'
      image.onload = () => {
        if (gone) return
        const texture = framedPicture(image, face.strip)
        loaded = texture
        setPicture(texture)
        if (qaMode) qaRegistry.screens.set(face.key, 'picture')
      }
      image.onerror = () => console.warn(`the picture of ${face.key} did not load, so its screen shows the title`)
      image.src = url
    }
    return () => {
      gone = true
      loaded?.dispose()
      setPicture(null)
      if (qaMode) qaRegistry.screens.delete(face.key)
    }
  }, [face.key, face.strip, url])
  useEffect(() => () => card.dispose(), [card])
  return (
    <mesh geometry={PLANE} position={face.position} rotation={[0, face.rotY, 0]} scale={[face.size[0], face.size[1], 1]}>
      <meshBasicMaterial map={picture ?? card} toneMapped={false} />
    </mesh>
  )
}

/** Every screen face in the places whose insides are drawn. `urlOf` turns a repo path into the address to load it from. */
export function WorkScreens({ faces, urlOf }: { faces: readonly ScreenFace[]; urlOf: (path: string) => string | null }) {
  return (
    <>
      {faces.map((f) => (
        <Face key={f.key} face={f} url={f.picture ? urlOf(f.picture) : null} />
      ))}
    </>
  )
}
