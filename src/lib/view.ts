// Transformation de vue (écran ⇄ image), partagée par le moteur (affichage),
// l'UI (viewer) et les outils. Pure.

export interface ViewParams {
  /** Taille du viewer en pixels CSS. */
  viewWidth: number
  viewHeight: number
  /** Taille de l'image pleine résolution. */
  imageWidth: number
  imageHeight: number
  zoom: number
  panX: number
  panY: number
  fit: boolean
}

export interface ViewTransform {
  /** Zoom effectif (pixels CSS par pixel image). */
  zoom: number
  panX: number
  panY: number
  imageToScreen(x: number, y: number): [number, number]
  screenToImage(x: number, y: number): [number, number]
  /** Rectangle de l'image à l'écran : x, y, largeur, hauteur (CSS px). */
  imageRect(): [number, number, number, number]
}

export const FIT_MARGIN = 0.94

export function fitZoom(p: Pick<ViewParams, 'viewWidth' | 'viewHeight' | 'imageWidth' | 'imageHeight'>): number {
  if (!p.imageWidth || !p.imageHeight) return 1
  return Math.min(p.viewWidth / p.imageWidth, p.viewHeight / p.imageHeight) * FIT_MARGIN
}

export function makeView(p: ViewParams): ViewTransform {
  const zoom = p.fit ? fitZoom(p) : p.zoom
  const panX = p.fit ? 0 : p.panX
  const panY = p.fit ? 0 : p.panY
  const cx = p.viewWidth / 2 + panX
  const cy = p.viewHeight / 2 + panY
  return {
    zoom,
    panX,
    panY,
    imageToScreen: (x, y) => [cx + (x - p.imageWidth / 2) * zoom, cy + (y - p.imageHeight / 2) * zoom],
    screenToImage: (x, y) => [(x - cx) / zoom + p.imageWidth / 2, (y - cy) / zoom + p.imageHeight / 2],
    imageRect: () => [cx - (p.imageWidth / 2) * zoom, cy - (p.imageHeight / 2) * zoom, p.imageWidth * zoom, p.imageHeight * zoom],
  }
}
