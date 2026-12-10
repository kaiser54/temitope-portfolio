import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type RefObject, type PointerEvent as ReactPointerEvent } from 'react'
import { flushSync } from 'react-dom'
import { Fig, Key, Segmented } from './NoteKit'
import { Scrubber } from './Scrubber'

/**
 * Quality's Viewport, ported for the note: the page loaded again in one frame that stands in for
 * the window, between edges that drag, under a bar with its size. The page here is this site's
 * home page. Values are Quality's (packages/quality-core/src/features/viewport), scaled to a 640px
 * card where noted.
 */

type Size = { width: number; height: number }
type Device = Size & { name: string; kind: 'Phones' | 'Tablets' | 'Desktops' }

const DEVICES: Device[] = [
  { kind: 'Phones', name: 'iPhone SE', width: 375, height: 667 },
  { kind: 'Phones', name: 'iPhone 15', width: 393, height: 852 },
  { kind: 'Phones', name: 'iPhone 15 Pro Max', width: 430, height: 932 },
  { kind: 'Phones', name: 'Pixel 8', width: 412, height: 915 },
  { kind: 'Phones', name: 'Galaxy S24', width: 360, height: 780 },
  { kind: 'Tablets', name: 'iPad mini', width: 744, height: 1133 },
  { kind: 'Tablets', name: 'iPad', width: 820, height: 1180 },
  { kind: 'Tablets', name: 'iPad Pro 12.9', width: 1024, height: 1366 },
  { kind: 'Desktops', name: 'Laptop', width: 1280, height: 800 },
  { kind: 'Desktops', name: 'MacBook Air 13', width: 1470, height: 956 },
  { kind: 'Desktops', name: 'Full HD', width: 1920, height: 1080 },
]
const GROUPS = ['Phones', 'Tablets', 'Desktops'] as const

const MIN_SIZE = 240
const MAX_SIZE = 3840
const MIN_SCALE = 0.05
const ZOOM_STEPS = [0.1, 0.25, 0.5, 0.75, 1]
/** Quality's bar is 52 tall; 44 here, in a 640px card. The room around the page is 24 in both. */
const BAR = 44
const EDGE = 24
const STAGE_HEIGHT = 460

const clampLength = (v: number) => Math.round(Math.min(MAX_SIZE, Math.max(MIN_SIZE, v)))
const clampSize = ({ width, height }: Size): Size => ({ width: clampLength(width), height: clampLength(height) })
const deviceFor = (s: Size) => DEVICES.find((d) => d.width === s.width && d.height === s.height)
const breakpointAt = (width: number, bps: readonly number[]) => [...bps].reverse().find((b) => b <= width) ?? null
const fitScale = (size: Size, room: Size) =>
  Math.min(1, Math.max(0, room.width) / size.width, Math.max(0, room.height) / size.height)

const sizeName = (size: Size, bps: readonly number[]) => {
  const device = deviceFor(size)
  if (device) return device.name
  if (!bps.length) return 'Custom'
  const bp = breakpointAt(size.width, bps)
  return bp === null ? `Under ${bps[0]}px` : `${bp}px+`
}

/* ---------- Breakpoints, read from the page's own stylesheets ---------- */

const LENGTH = '(\\d*\\.?\\d+)(px|r?em)'
const RANGE = '(>=|<=|>|<)'
const WIDTH_FIRST = new RegExp(`(?<![-\\w])width\\s*${RANGE}\\s*${LENGTH}`, 'g')
const WIDTH_LAST = new RegExp(`${LENGTH}\\s*${RANGE}\\s*width(?![-\\w])`, 'g')
const MIN_WIDTH = new RegExp(`(?<![-\\w])min-width\\s*:\\s*${LENGTH}`, 'g')
const MAX_WIDTH = new RegExp(`(?<![-\\w])max-width\\s*:\\s*${LENGTH}`, 'g')

/** The widths at which a media condition starts or stops applying. `max-width: 767.98px` ends at 768. */
export function mediaWidthBreakpoints(condition: string): number[] {
  const text = condition.toLowerCase()
  const widths: number[] = []
  const add = (value: string, unit: string, startsAt: boolean) => {
    // A media query's em is the browser's 16px, whatever the page sets.
    const limit = Number(value) * (unit === 'px' ? 1 : 16)
    widths.push(startsAt ? Math.ceil(limit) : Math.floor(limit) + 1)
  }
  for (const [, v, u] of text.matchAll(MIN_WIDTH)) add(v, u, true)
  for (const [, v, u] of text.matchAll(MAX_WIDTH)) add(v, u, false)
  for (const [, op, v, u] of text.matchAll(WIDTH_FIRST)) add(v, u, op === '>=' || op === '<')
  for (const [, v, u, op] of text.matchAll(WIDTH_LAST)) add(v, u, op === '<=' || op === '>')
  return widths
}

type RuleLike = { media?: { mediaText?: string }; cssRules?: ArrayLike<RuleLike>; styleSheet?: RuleLike | null }

function readBreakpoints(doc: Document): number[] {
  const widths = new Set<number>()
  const visit = (rule: RuleLike) => {
    try {
      for (const w of mediaWidthBreakpoints(rule.media?.mediaText ?? '')) widths.add(w)
      for (const child of Array.from(rule.cssRules ?? [])) visit(child)
      if (rule.styleSheet) visit(rule.styleSheet)
    } catch {
      // Another origin's stylesheet can't be read.
    }
  }
  for (const sheet of Array.from(doc.styleSheets)) visit(sheet as unknown as RuleLike)
  return [...widths].filter((w) => w > 0 && w <= MAX_SIZE).sort((a, b) => a - b)
}

/* ---------- Dragging an edge, and holding it past the room ---------- */

export const PUSH = { full: 80, speed: 0.006 }

/**
 * One frame of dragging one side. The edge follows the pointer until `limit`, where the room ends.
 * Held past it, the page keeps growing and is drawn smaller, so its edge stays put.
 */
export function resizeStep({
  length,
  scale,
  edge,
  pointer,
  limit,
  centred,
  seconds,
  full = PUSH.full,
  speed = PUSH.speed,
}: {
  length: number
  scale: number
  edge: number
  pointer: number
  limit: number
  centred: boolean
  seconds: number
  full?: number
  speed?: number
}) {
  const change = ((Math.min(pointer, limit) - edge) * (centred ? 2 : 1)) / scale
  // Sizes are whole pixels: less than one would only make it flicker.
  const reached = Math.abs(change) < 1 ? length : clampLength(length + change)
  const push = Math.min(full, Math.max(0, pointer - limit))
  const grown = clampLength(reached * (1 + push * speed * seconds))
  return { length: grown, scale: (scale * reached) / grown }
}

/** Follows a press a frame at a time, so a pointer resting past the edge keeps pushing. */
function followPress(
  event: ReactPointerEvent<HTMLElement>,
  onFrame: (x: number, y: number, seconds: number) => void,
  onEnd: () => void,
) {
  const target = event.currentTarget
  let x = event.clientX
  let y = event.clientY
  let last = performance.now()
  const frame = (now: number) => {
    // A late frame must not jump.
    onFrame(x, y, Math.min(0.05, Math.max(0, now - last) / 1000))
    last = now
    request = requestAnimationFrame(frame)
  }
  let request = requestAnimationFrame(frame)
  const move = (e: PointerEvent) => {
    x = e.clientX
    y = e.clientY
  }
  const end = (e: PointerEvent) => {
    cancelAnimationFrame(request)
    target.removeEventListener('pointermove', move)
    target.removeEventListener('pointerup', end)
    target.removeEventListener('pointercancel', end)
    if (e.type !== 'pointercancel') onFrame(e.clientX, e.clientY, 0)
    onEnd()
  }
  target.setPointerCapture(event.pointerId)
  target.addEventListener('pointermove', move)
  target.addEventListener('pointerup', end)
  target.addEventListener('pointercancel', end)
}

type Edge = 'w' | 'e' | 's' | 'se'
const HANDLES: { edge: Edge; label: string; x?: 'left' | 'right'; y?: 'bottom' }[] = [
  { edge: 'w', label: 'Resize width from the left', x: 'left' },
  { edge: 'e', label: 'Resize width', x: 'right' },
  { edge: 's', label: 'Resize height', y: 'bottom' },
  { edge: 'se', label: 'Resize width and height', x: 'right', y: 'bottom' },
]

const reduced = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

/* ---------- The stage ---------- */

const DEFAULTS = { full: 80, speed: 6, ease: 300 }
const START: Size = { width: 393, height: 852 }
const ON_OFF = [
  { label: 'Off', value: 'off' },
  { label: 'On', value: 'on' },
]

function useStageWidth(ref: RefObject<HTMLElement | null>) {
  const [width, setWidth] = useState(640)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const measure = () => setWidth(el.clientWidth)
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [ref])
  return width
}

/** The tab's own page, at the card's full width. It shows through the box until the frame is ready. */
function TabPage({ onDoc }: { onDoc: (doc: Document, view: Window) => void }) {
  return (
    <iframe
      className="vp-tab"
      title="This site's home page, at the card's width"
      src="/"
      tabIndex={-1}
      onLoad={(e) => {
        const f = e.currentTarget
        if (f.contentDocument && f.contentWindow) onDoc(f.contentDocument, f.contentWindow)
      }}
    />
  )
}

export function ViewportDemo() {
  const [mounted, setMounted] = useState(false)
  useEffect(() => setMounted(true), [])
  const cardRef = useRef<HTMLDivElement>(null)
  const stageWidth = useStageWidth(cardRef)
  const [t, setT] = useState(DEFAULTS)
  const [open, setOpen] = useState(true)
  const [bounds, setBounds] = useState(false)
  const [size, setSize] = useState(START)
  const [zoom, setZoom] = useState<number | null>(null)
  const [breakpoints, setBreakpoints] = useState<number[]>([])
  const tab = useRef<Window | null>(null)
  const changed = JSON.stringify(t) !== JSON.stringify(DEFAULTS) || size.width !== START.width || size.height !== START.height || zoom !== null

  const set = <K extends keyof typeof DEFAULTS>(k: K) => (v: number) => setT((s) => ({ ...s, [k]: v }))
  const reset = () => {
    setT(DEFAULTS)
    setSize(START)
    setZoom(null)
  }

  return (
    <figure className="note-demo">
      <div ref={cardRef} className="vp-card" style={{ height: STAGE_HEIGHT, '--vp-ease': `${t.ease}ms` } as CSSProperties}>
        {mounted && (
          <>
            <TabPage
              onDoc={(doc, view) => {
                tab.current = view
                setBreakpoints(readBreakpoints(doc))
              }}
            />
            <Stage
              open={open}
              leaveMs={t.ease}
              stage={{ width: stageWidth, height: STAGE_HEIGHT }}
              size={size}
              setSize={setSize}
              zoom={zoom}
              setZoom={setZoom}
              breakpoints={breakpoints}
              push={{ full: t.full, speed: t.speed / 1000 }}
              bounds={bounds}
              tab={tab}
              onClose={() => setOpen(false)}
            />
          </>
        )}
      </div>
      <div className="note-tweaks">
        <Scrubber label="Full push" value={t.full} min={20} max={200} step={5} format={(v) => `${v}px`} onChange={set('full')} />
        <Scrubber label="Push speed" value={t.speed} min={1} max={20} format={(v) => `${(v / 10).toFixed(1)}% /px/s`} onChange={set('speed')} />
        <Scrubber label="Ease" value={t.ease} min={0} max={1000} step={10} format={(v) => `${v}ms`} onChange={set('ease')} />
        <div className="note-tweaks-row">
          <span className="note-tweaks-label">Viewport</span>
          <Segmented label="Viewport" options={ON_OFF} value={open ? 'on' : 'off'} onChange={(v) => setOpen(v === 'on')} />
          <span className="note-tweaks-label">Bounds</span>
          <Segmented label="Bounds" options={ON_OFF} value={bounds ? 'on' : 'off'} onChange={(v) => setBounds(v === 'on')} />
          <button type="button" className="note-reset" disabled={!changed} onClick={reset}>
            Reset
          </button>
        </div>
      </div>
      <figcaption>
        This site's home page, loaded again at a phone's size. Drag an edge past the card and hold it there. Turn on
        Bounds to see the room, and turn Viewport off and on to see it open.
      </figcaption>
    </figure>
  )
}

function Stage({
  open,
  leaveMs,
  stage,
  size,
  setSize,
  zoom,
  setZoom,
  breakpoints,
  push,
  bounds,
  tab,
  onClose,
}: {
  open: boolean
  leaveMs: number
  stage: Size
  size: Size
  setSize: (s: Size | ((s: Size) => Size)) => void
  zoom: number | null
  setZoom: (z: number | null | ((z: number | null) => number | null)) => void
  breakpoints: number[]
  push: { full: number; speed: number }
  bounds: boolean
  tab: RefObject<Window | null>
  onClose: () => void
}) {
  // Mounted while open or leaving; the frame loads again each time it opens, as Quality's does.
  const [shown, setShown] = useState(open)
  const [entered, setEntered] = useState(open)
  useEffect(() => {
    if (open) {
      setShown(true)
      return
    }
    setEntered(false)
    if (reduced()) return setShown(false)
    // The box's own ease, played backwards: back over the card, the bar up, then gone.
    const id = window.setTimeout(() => setShown(false), leaveMs)
    return () => window.clearTimeout(id)
  }, [open, leaveMs])
  useEffect(() => {
    if (!shown || !open || entered) return
    // Two frames: the first paints the box over the whole card.
    let id = requestAnimationFrame(() => {
      id = requestAnimationFrame(() => setEntered(true))
    })
    return () => cancelAnimationFrame(id)
  }, [shown, open, entered])

  if (!shown) return null
  return (
    <Viewport
      entered={entered}
      stage={stage}
      size={size}
      setSize={setSize}
      zoom={zoom}
      setZoom={setZoom}
      breakpoints={breakpoints}
      push={push}
      bounds={bounds}
      tab={tab}
      onClose={onClose}
    />
  )
}

function Viewport({
  entered,
  stage,
  size,
  setSize,
  zoom,
  setZoom,
  breakpoints,
  push,
  bounds,
  tab,
  onClose,
}: {
  entered: boolean
  stage: Size
  size: Size
  setSize: (s: Size | ((s: Size) => Size)) => void
  zoom: number | null
  setZoom: (z: number | null | ((z: number | null) => number | null)) => void
  breakpoints: number[]
  push: { full: number; speed: number }
  bounds: boolean
  tab: RefObject<Window | null>
  onClose: () => void
}) {
  const stageRef = useRef<HTMLDivElement>(null)
  const boxRef = useRef<HTMLDivElement>(null)
  const frameRef = useRef<HTMLIFrameElement>(null)
  const [ready, setReady] = useState(false)
  const [held, setHeld] = useState<number | null>(null)
  const [dragged, setDragged] = useState<Edge | null>(null)
  const resizing = held !== null

  // Shown only once loaded: a half-drawn page reads as a reload. Then as far down as the tab is.
  useEffect(() => {
    if (ready) return
    const id = window.setInterval(() => {
      const doc = frameRef.current?.contentDocument
      const view = frameRef.current?.contentWindow
      if (!doc || !view || doc.URL === 'about:blank' || doc.readyState !== 'complete') return
      const from = tab.current
      if (from) {
        const fromRoom = from.document.documentElement.scrollHeight - from.innerHeight
        const progress = fromRoom > 0 ? from.scrollY / fromRoom : 0
        view.scrollTo({ top: progress * (doc.documentElement.scrollHeight - view.innerHeight), behavior: 'instant' })
      }
      setReady(true)
    }, 50)
    return () => window.clearInterval(id)
  }, [ready, tab])

  const room = { width: stage.width - EDGE * 2, height: stage.height - BAR - EDGE * 2 }
  const fit = fitScale(size, room)
  const scale = held ?? Math.max(Math.min(zoom ?? fit, fit), MIN_SCALE)
  const width = size.width * scale
  const height = size.height * scale
  const box = entered
    ? { left: (stage.width - width) / 2, top: BAR + EDGE, width, height }
    : { left: 0, top: 0, width: stage.width, height: stage.height }

  const change = (next: Partial<Size>) => setSize((s) => clampSize({ ...s, ...next }))

  const chooseZoom = (next: number | null) => {
    setZoom(next)
    if (next !== null || deviceFor(size)) return
    // A device keeps its size and is drawn smaller; a size of your own becomes the room's, but for a breakpoint's width.
    change(breakpoints.includes(size.width) ? { height: room.height } : room)
  }

  const stretch = (direction: 'in' | 'out') => {
    if (reduced()) return
    boxRef.current?.animate([{ scale: '1' }, { scale: direction === 'in' ? '1.025' : '0.975', offset: 0.3 }, { scale: '1' }], {
      duration: 420,
      easing: 'cubic-bezier(0.23, 1, 0.32, 1)',
    })
  }
  const zoomIn = ZOOM_STEPS.find((s) => s > scale + 0.001)
  const zoomOut = [...ZOOM_STEPS].reverse().find((s) => s < scale - 0.001) ?? (scale > MIN_SCALE + 0.001 ? MIN_SCALE : undefined)

  const startResize = (handle: (typeof HANDLES)[number]) => (event: ReactPointerEvent<HTMLElement>) => {
    const element = boxRef.current
    const card = stageRef.current
    if (event.button !== 0 || !element || !card) return
    event.preventDefault()
    const origin = card.getBoundingClientRect()
    // Measured from the box's middle line, the left edge moves as the right one does.
    const across = (x: number) => (handle.x === 'left' ? stage.width - x : x)
    const local = (r: DOMRect) => ({ left: r.left - origin.left, right: r.right - origin.left, bottom: r.bottom - origin.top })
    const sideOf = (r: DOMRect) => across(handle.x === 'left' ? local(r).left : local(r).right)
    const start = element.getBoundingClientRect()
    const grip = { x: across(event.clientX - origin.left) - sideOf(start), y: event.clientY - origin.top - local(start).bottom }
    // An edge already past the room stays where it is: nothing jumps on a press.
    const limit = { x: Math.max(sideOf(start), stage.width - EDGE), y: Math.max(local(start).bottom, stage.height - EDGE) }
    let now = size
    let h = scale
    setHeld(h)
    setDragged(handle.edge)
    followPress(
      event,
      (px, py, seconds) => {
        const r = element.getBoundingClientRect()
        const common = { scale: h, seconds, full: push.full, speed: push.speed }
        const x = { ...common, length: now.width, edge: sideOf(r), pointer: across(px - origin.left) - grip.x, limit: limit.x, centred: true }
        const y = { ...common, length: now.height, edge: local(r).bottom, pointer: py - origin.top - grip.y, limit: limit.y, centred: false }
        const nx = handle.x ? resizeStep(x) : x
        const ny = handle.y ? resizeStep(y) : y
        const ns = Math.max(MIN_SCALE, Math.min(nx.scale, ny.scale))
        if (nx.length === now.width && ny.length === now.height && ns === h) return
        now = { width: nx.length, height: ny.length }
        h = ns
        // The next frame measures where the edge went.
        flushSync(() => {
          setSize(clampSize(now))
          setHeld(h)
        })
      },
      () => {
        setHeld(null)
        setDragged(null)
        setZoom((z) => (z === null ? null : Math.min(z, h)))
      },
    )
  }

  const device = deviceFor(size)
  const bp = breakpointAt(size.width, breakpoints)
  const selected = device ? device.name : bp === null ? (breakpoints.length ? 'under' : 'custom') : `bp:${bp}`
  const under = Math.max(MIN_SIZE, (breakpoints[0] ?? MIN_SIZE) - 1)

  return (
    <div ref={stageRef} className="vp-stage" data-resizing={resizing || undefined} role="region" aria-label="Viewport">
      <div
        ref={boxRef}
        className="vp-box"
        data-eased={!resizing || undefined}
        style={box}
      >
        <div className="vp-clip">
          <iframe
            ref={frameRef}
            className="vp-frame"
            data-eased={!resizing || undefined}
            data-shown={(ready && entered) || undefined}
            title={`This site at ${size.width} × ${size.height}`}
            src="/"
            style={{ width: size.width, height: size.height, transform: `scale(${scale})`, pointerEvents: resizing ? 'none' : undefined }}
          />
        </div>
        {HANDLES.map((handle) => (
          <div
            key={handle.edge}
            className="vp-handle"
            data-edge={handle.edge}
            data-dragging={dragged === handle.edge || undefined}
            role="separator"
            aria-label={handle.label}
            onPointerDown={startResize(handle)}
          >
            <i aria-hidden />
          </div>
        ))}
      </div>
      {bounds && entered && (
        <div className="vp-bounds" style={{ left: EDGE, top: BAR + EDGE, width: room.width, height: room.height }} aria-hidden>
          <span>Room {Math.round(room.width)} × {Math.round(room.height)}</span>
        </div>
      )}
      <div className="vp-bar" data-entered={entered || undefined} style={{ height: BAR }}>
        <span className="vp-name">Viewport</span>
        <div className="vp-group">
          <label className="vp-select">
            <span className="vp-sr">Size</span>
            <select
              value={selected}
              onChange={(e) => {
                const v = e.target.value
                const d = DEVICES.find((c) => c.name === v)
                if (d) change({ width: d.width, height: d.height })
                else if (v === 'under') change({ width: under })
                else if (v.startsWith('bp:')) change({ width: Number(v.slice(3)) })
              }}
            >
              {selected === 'custom' && <option value="custom">Custom</option>}
              {breakpoints.length > 0 && (
                <optgroup label="This page's breakpoints">
                  <option value="under">Under {breakpoints[0]}px</option>
                  {breakpoints.map((w) => (
                    <option key={w} value={`bp:${w}`}>
                      {w}px
                    </option>
                  ))}
                </optgroup>
              )}
              {GROUPS.map((g) => (
                <optgroup key={g} label={g}>
                  {DEVICES.filter((d) => d.kind === g).map((d) => (
                    <option key={d.name} value={d.name}>
                      {d.name}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
            <span className="vp-select-text" aria-hidden>
              {sizeName(size, breakpoints)}
            </span>
          </label>
          <SizeField axis="W" label="Width" value={size.width} onCommit={(v) => change({ width: v })} />
          <SizeField axis="H" label="Height" value={size.height} onCommit={(v) => change({ height: v })} />
          <button
            type="button"
            className="vp-icon"
            aria-label="Rotate"
            data-tip="Rotate"
            onClick={() => change({ width: size.height, height: size.width })}
          >
            <RotateIcon landscape={size.width > size.height} />
          </button>
        </div>
        <div className="vp-group">
          <button
            type="button"
            className="vp-icon"
            aria-label="Zoom out"
            onClick={() => (zoomOut !== undefined ? chooseZoom(zoomOut) : stretch('out'))}
          >
            −
          </button>
          <button type="button" className="vp-zoom" aria-label="Zoom to fit" data-tip="Zoom to fit" onClick={() => chooseZoom(null)}>
            {Math.round(scale * 100)}%
          </button>
          <button
            type="button"
            className="vp-icon"
            aria-label="Zoom in"
            onClick={() => (scale < fit - 0.001 && zoomIn !== undefined ? chooseZoom(zoomIn) : stretch('in'))}
          >
            +
          </button>
          <button type="button" className="vp-icon" aria-label="Close viewport" data-tip="Close" onClick={onClose}>
            ×
          </button>
        </div>
      </div>
    </div>
  )
}

/** A width or height: typed, kept on Enter or on leaving; arrows step 1, Shift 10. */
function SizeField({ axis, label, value, onCommit }: { axis: string; label: string; value: number; onCommit: (v: number) => void }) {
  const [draft, setDraft] = useState(String(value))
  useEffect(() => setDraft(String(value)), [value])
  const commit = () => {
    const next = Number.parseFloat(draft)
    if (Number.isFinite(next) && next !== value) onCommit(next)
    setDraft(String(value))
  }
  return (
    <label className="vp-field">
      <input
        aria-label={label}
        inputMode="numeric"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit()
          if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
          e.preventDefault()
          onCommit(value + (e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 10 : 1))
        }}
      />
      <span aria-hidden>{axis}</span>
    </label>
  )
}

function RotateIcon({ landscape }: { landscape: boolean }) {
  return (
    <svg className="vp-rotate" data-landscape={landscape || undefined} width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden>
      <rect x="5" y="2" width="6.5" height="11" rx="1.5" stroke="currentColor" strokeWidth="1.3" />
      <path d="M2.5 9.5a5.5 5.5 0 0 0 2 3.6" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
    </svg>
  )
}

/* ---------- Figure: holding past the edge ---------- */

const PUSHES = [
  { label: '20px', value: 20 },
  { label: '40px', value: 40 },
  { label: '80px', value: 80 },
  { label: '160px', value: 160 },
]

/**
 * The real step, run at 60 frames a second for three seconds with the pointer resting past the
 * right edge of an iPhone 15 drawn at its fit. Width and scale are shown against where they started.
 */
export function PushFigure() {
  const [past, setPast] = useState(40)
  const { width, scale, end } = useMemo(() => {
    let length = 393
    let s = 0.43
    const edge = 300
    const w: number[] = []
    const k: number[] = []
    for (let f = 0; f <= 180; f++) {
      w.push(length / 393)
      k.push(s / 0.43)
      const next = resizeStep({ length, scale: s, edge, pointer: edge + past, limit: edge, centred: false, seconds: 1 / 60 })
      length = next.length
      s = next.scale
    }
    return { width: w, scale: k, end: length }
  }, [past])

  const W = 640
  const H = 220
  const pad = { l: 36, r: 12, t: 12, b: 28 }
  const max = 4.5
  const x = (i: number) => pad.l + (i / 180) * (W - pad.l - pad.r)
  const y = (v: number) => pad.t + (1 - v / max) * (H - pad.t - pad.b)
  const line = (vs: number[]) => vs.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join(' ')
  const drawn = width.map((v, i) => v * scale[i])

  return (
    <Fig
      title="Holding Past the Edge"
      aside={<Segmented label="Past the edge" options={PUSHES} value={past} onChange={setPast} />}
      caption={
        <>
          The pointer resting {past}px past the room for three seconds. The page grows from 393 to {end}px wide while its
          drawn width stays flat{past > 80 ? ', and 160px pushes no harder than 80' : ''}.
        </>
      }
    >
      <div className="vp-chart-keys">
        <Key>Page width</Key>
        <Key dashed tone="accent">Scale</Key>
        <Key dashed tone="faint">Drawn width</Key>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="vp-chart" role="img" aria-label={`Page width grows to ${end}px over three seconds`}>
        {[0, 1, 2, 3, 4].map((v) => (
          <g key={v}>
            <line x1={pad.l} x2={W - pad.r} y1={y(v)} y2={y(v)} className="vp-grid" data-strong={v === 1 || undefined} />
            <text x={pad.l - 8} y={y(v) + 4} textAnchor="end">{v}×</text>
          </g>
        ))}
        {[0, 1, 2, 3].map((s) => (
          <text key={s} x={x(s * 60)} y={H - 8} textAnchor={s === 0 ? 'start' : s === 3 ? 'end' : 'middle'}>
            {s === 0 ? '0' : `${s} s`}
          </text>
        ))}
        <path d={line(drawn)} className="vp-line" data-tone="faint" />
        <path d={line(scale)} className="vp-line" data-tone="accent" />
        <path d={line(width)} className="vp-line" />
      </svg>
    </Fig>
  )
}

/* ---------- Figure: anatomy ---------- */

/** Isometric point: x across the page, y down it, z up the stack. */
const iso = (x: number, y: number, z: number) => [440 + (x - y) * 0.866, 282 + (x + y) * 0.5 - z] as const
const plane = (x: number, y: number, w: number, h: number, z: number) =>
  [iso(x, y, z), iso(x + w, y, z), iso(x + w, y + h, z), iso(x, y + h, z)].map((p) => p.join(',')).join(' ')

/** The phone's place in the stage, the frame and the surface: one rect, so the layers line up. */
const PHONE = { x: 56, y: 20, w: 48, h: 92 }

const LAYERS = [
  { z: 0, name: "The tab's page", spec: 'full width, never navigated', anchor: [0, 120] },
  { z: 90, name: 'Stage', spec: '16px box; its shadow is the background', anchor: [0, 120] },
  { z: 180, name: 'Frame', spec: 'the page again, at 393 × 852, scaled', anchor: [PHONE.x, PHONE.y + PHONE.h] },
  { z: 270, name: 'Surface', spec: "Quality's panels, in the outer window", anchor: [0, 120] },
] as const

/** Bottom to top: each layer is drawn over the one under it. */
export function AnatomyFigure() {
  const phone = (z: number, attrs: Record<string, unknown>) => (
    <polygon points={plane(PHONE.x, PHONE.y, PHONE.w, PHONE.h, z)} className="vp-iso" {...attrs} />
  )
  return (
    <Fig title="Anatomy" caption="Four layers in one tab. Quality runs in the frame and draws on the top layer, outside it.">
      <svg viewBox="0 0 640 432" className="vp-anatomy" role="img" aria-label="Four stacked layers: the tab's page, the stage, the frame and the surface">
        {LAYERS.map((l, i) => {
          const [lx, ly] = iso(l.anchor[0], l.anchor[1], l.z)
          return (
            <g key={l.name}>
              {i === 0 && (
                <>
                  <polygon points={plane(0, 0, 160, 120, l.z)} className="vp-iso" />
                  {[0, 1, 2, 3].map((r) => (
                    <polygon key={r} points={plane(18, 18 + r * 18, r === 0 ? 70 : 120, 6, l.z)} className="vp-iso-bar" />
                  ))}
                </>
              )}
              {i === 1 && (
                <>
                  <polygon points={plane(0, 0, 160, 120, l.z)} className="vp-iso" data-fill />
                  {phone(l.z, { 'data-hole': true })}
                  <polygon points={plane(0, 0, 160, 11, l.z)} className="vp-iso-bar" />
                </>
              )}
              {i === 2 && (
                <>
                  {phone(l.z, { 'data-accent': true })}
                  {[0, 1, 2].map((r) => (
                    <polygon key={r} points={plane(PHONE.x + 7, PHONE.y + 10 + r * 13, r === 0 ? 20 : 34, 5, l.z)} className="vp-iso-bar" data-accent />
                  ))}
                </>
              )}
              {i === 3 && (
                <>
                  <polygon points={plane(0, 0, 160, 120, l.z)} className="vp-iso" data-ghost />
                  {phone(l.z, { 'data-ghost': true })}
                  <polygon points={plane(116, 14, 36, 96, l.z)} className="vp-iso" data-panel />
                  <polygon points={plane(PHONE.x + 12, PHONE.y + 30, 6, 6, l.z)} className="vp-iso-bar" data-accent />
                </>
              )}
              <line x1={210} y1={ly} x2={lx} y2={ly} className="vp-leader" />
              <circle cx={lx} cy={ly} r={2.5} className="vp-dot" />
              <text x={0} y={ly - 3} className="vp-label">{l.name}</text>
              <text x={0} y={ly + 14} className="vp-spec">{l.spec}</text>
            </g>
          )
        })}
      </svg>
    </Fig>
  )
}

/* ---------- Figure: before and after ---------- */

export function ResponsiveTile() {
  return (
    <div className="vp-tile" aria-hidden>
      {[34, 54, 84].map((w, i) => (
        <span key={i} className="vp-tile-frame" style={{ width: w, height: i === 2 ? 56 : 84 }} />
      ))}
    </div>
  )
}

export function ViewportTile() {
  return (
    <div className="vp-tile" aria-hidden>
      <span className="vp-tile-frame" data-accent style={{ width: 44, height: 84 }}>
        <i className="vp-tile-pin" />
      </span>
      <span className="vp-tile-panel" />
    </div>
  )
}
