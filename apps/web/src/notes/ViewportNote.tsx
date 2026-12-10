import { CodeBlock } from '../components/CodeBlock'
import { C, Ext, Fig, Footnotes, Ref, Tiles } from '../components/NoteKit'
import { AnatomyFigure, PushFigure, ResponsiveTile, ViewportDemo, ViewportTile } from '../components/ViewportDemo'

const SHADOW = `// The box is empty. Its shadow is the background around the page,
// so until the frame has loaded, the tab's own page shows through it.
<div
  className="absolute rounded-[16px]
    shadow-[0_0_0_2px_var(--border),0_0_0_300vmax_var(--canvas)]"
  style={entered ? placed : { left: 0, top: 0, ...window }}
>
  <iframe src={location.href} style={{ width, height, transform: \`scale(\${scale})\` }} />
</div>`

const RESIZE = `const FULL_PUSH = 80     // px past the edge for the fastest growth
const PUSH_SPEED = 0.006 // of itself per second, per px past the edge

const change = ((Math.min(pointer, limit) - edge) * (centred ? 2 : 1)) / scale
const reached = Math.abs(change) < 1 ? length : clamp(length + change)
const push = Math.min(FULL_PUSH, Math.max(0, pointer - limit))
const grown = clamp(reached * (1 + push * PUSH_SPEED * seconds))
return { length: grown, scale: (scale * reached) / grown }`

const BREAKPOINTS = `// "max-width: 767.98px" and "max-width: 767px" both end at 768.
const past = (limit: number) => Math.floor(limit) + 1

// A media query's em is the browser's 16px, whatever the page sets.
const limit = Number(value) * (unit === "px" ? 1 : 16)
widths.push(startsAt ? Math.ceil(limit) : past(limit))`

const SURFACE = `// Inside the frame: build Quality's layers in the window around it.
const outer = window.parent
const root = outer.document.createElement("div")
root.append(layer("panels"), layer("root"), layer("bar"), layer("portal"), layer("overlay"))
toolbarShadowRoot(outer).append(root)

setViewportSurface(root) // getToolbarPortal() and friends now answer with these
setUiWindow(outer)       // sizes, pointer and blur come from the outer window`

/** Behind the note's Copy Prompt button: every value on the page, for a coding agent. */
export const VIEWPORT_PROMPT = `Build a "Viewport" mode for an in-page toolbar (like Chrome's device mode, but inside the page): the current page shrinks to any screen size while the toolbar keeps working on it at full size. React, no animation library.

Structure
- A fixed stage over the window (z above the page, overflow: clip, never scrolls). Lock the page's own scroll while it's open.
- A bar 52px tall across the top, then the page in a box 24px below it, centred across, with 24px of room on every side for handles.
- The box: 16px corners, box-shadow 0 0 0 2px <border>, 0 0 0 300vmax <canvas colour>. The shadow is the background; the box itself is transparent.
- In the box, one same-origin <iframe> of location.href at the chosen size in CSS px, scaled with transform: scale(s), transform-origin 0 0, inside an overflow-clip wrapper with the same radius. Sandbox it with everything except allow-top-navigation (allow-top-navigation-by-user-activation is fine), so a frame-busting site can't reload the tab in a loop.
- Mark the iframe (data-viewport). The page inside detects it via window.frameElement.hasAttribute and runs the toolbar there, but builds every panel, menu, card, editor and playback layer in the parent window's toolbar root. Only what marks the page (pins, outlines, the comment and screenshot layers) stays in the frame. Never use window, document or instanceof for the UI: route them through uiWindow()/uiDocument(). Patch Symbol.hasInstance on Node and Event in the frame so libraries' instanceof checks also accept the parent window's classes.
- Map page rects to screen with the frame's getBoundingClientRect and scale = box.width / frame.offsetWidth.
- Forward trusted pointerdown/mousedown/pointerup/mouseup/click from inside the frame (and from the empty room around the box) to the parent document, so outside-press dismissal works. Not presses on the bar, its menus or the handles.

Open
- First frame: the box covers the whole window and the bar sits at translateY(-100%). Two rAFs later, set the placed box and bar at 0. Both ease over 300ms, cubic-bezier(0.32, 0.72, 0, 1).
- The iframe is opacity 0 until its document is the page (not about:blank) and readyState === "complete" (poll every 50ms). Until then the tab's page shows through the transparent box. Then scroll it to the same fraction of its height as the tab was.
- A sandboxed frame showing the browser's error page (contentDocument unreadable): show "This site doesn't allow its pages to be shown at another size." with a Back button.

Close
- The opening backwards: the box back to the whole window, the bar up, the iframe fading out as it grows, 300ms, then unmount. Never navigate or reload the tab: its own page was there all along.

Size
- Width and height clamp to 240–3840 px, whole pixels.
- Size menu: "This page's breakpoints" (read from the page's stylesheets, see below; "Under Npx", then each "Npx"), then Phones (iPhone SE 375×667, iPhone 15 393×852, iPhone 15 Pro Max 430×932, Pixel 8 412×915, Galaxy S24 360×780), Tablets (iPad mini 744×1133, iPad 820×1180, iPad Pro 12.9 1024×1366), Desktops (Laptop 1280×800, MacBook Air 13 1470×956, Full HD 1920×1080). A breakpoint sets only the width.
- The label is the device's name, else "<breakpoint>px+" or "Under <first>px", else "Custom". Its width eases to the new text over 250ms, cubic-bezier(0.23, 1, 0.32, 1).
- W and H fields: commit on Enter or blur; ArrowUp/Down step 1, Shift 10. Rotate swaps them; its icon turns -90° when wider than tall (300ms).
- Breakpoints: walk every stylesheet and adopted sheet (skip cross-origin ones that throw), recursing into cssRules and @import. From each media text take min-width (starts at ceil), max-width (ends at floor + 1, so 767.98px → 768), and range syntax (width >= / < X change at X; width > / <= X at floor(X) + 1). em and rem are 16px. Drop the toast library's own rules.

Handles
- Strips 24px wide outside the left, right and bottom edges, and a 24px corner. Edges always show a grabber; the corner only on hover or drag.
- The left and right edges resize symmetrically (the box is centred): the edge moves half as far as the width grows.
- While dragging, the scale is held, transitions are off, and the iframe gets pointer-events: none.
- Run a rAF loop for the press, not only pointermove: per frame, dt capped at 50ms.
- The edge follows the pointer until the room's edge (window minus 24px; or where the edge already was, if further). Held past it, the page keeps growing: grown = reached × (1 + push × 0.006 × dt), push = min(80, pointer − limit), and scale = scale × reached / grown, so the drawn edge stays put. Ignore changes under 1px. Scale never below 0.05.
- On release, a set zoom drops to the held scale if that's lower.

Zoom
- Scale = min(zoom ?? fit, fit), where fit = min(1, room.w / w, room.h / h). Never larger than fits; the page in the frame scrolls, the stage never does.
- Menu: a percent field (selected on open, Enter commits), Zoom in / Zoom out through 10, 25, 50, 75, 100%, Zoom to fit, and Zoom to 50% / 100% only where they fit.
- Zoom to fit also resizes a dragged or typed size to the room; a breakpoint keeps its width and takes the room's height; a device keeps its size.
- Zoom in or out with nowhere to go: a toast says so, and the box's scale goes 1 → 1.025 (or 0.975) at 30% → 1 over 420ms, cubic-bezier(0.23, 1, 0.32, 1).

Details
- Open, size and zoom are per tab in sessionStorage. On pagehide, store the frame's URL so a reload comes back to the page reached inside it.
- Keys typed in the bar's fields stop at the toolbar's shadow root so the page's shortcuts never see them.
- Don't count the framed load as a visit in analytics.
- Lazy-load the stage's chunk when the menu opens.

Reduced motion
- No easing on open, close, resize or rotate; close unmounts at once; no stretch at the zoom limit (the toast still shows).`

/** Build log: Quality's Viewport. */
export function ViewportNote() {
  return (
    <>
      <p>
        Most of what breaks on a website breaks at a width nobody checked. Quality is a toolbar that sits on a site so a
        team can leave comments, screenshots and recordings right on the page, and I wanted it to be able to show that
        page at a phone's size without anyone leaving the tab. That's Chrome's device mode,
        <Ref n={1} /> but with one rule it doesn't have to follow: the page gets small, and the tools don't.
      </p>
      <p>
        This page is how Viewport works. The page is loaded again in one frame, Quality runs inside the frame and draws
        outside it, and an edge can be pushed past the end of the screen. It also covers the first version I threw away
        the same day. Try the demo below: drag an edge past the card and hold it there.
      </p>

      <ViewportDemo />

      <p>
        Quality's code is private, so the demo is a port. It's the same stage, sizes and numbers, scaled to a 640px card,
        and the page in it is this site's home page. I built the first version. Ayomide later reworked the bar to a new
        design and made opening and closing work without a reload. I've said where below.
      </p>

      <h2>Anatomy</h2>
      <p>
        It's four layers, each with one job. At the bottom is the tab's own page, at full width, which nothing touches.
        Over it is the stage: a bar <C>52</C> tall, then a box <C>24</C> below it with <C>24</C> of room on every side for
        the handles. In the box is the frame, the same page loaded again at the size you picked and scaled down to fit.
        On top is the surface, where Quality draws its panels, cards and editors.
      </p>
      <AnatomyFigure />
      <p>
        The room is whatever the window leaves. On a <C>1440 × 900</C> window that's <C>1440 − 24 × 2 = 1392</C> wide and{' '}
        <C>900 − 52 − 24 × 2 = 800</C> tall, so an iPhone 15 at <C>393 × 852</C> is drawn at <C>800 / 852 = 94%</C>.
      </p>

      <h2>Shrink the Page, Not the Tools</h2>
      <p>
        Quality can't stay outside the frame. The recorder, the anchors that keep a comment on its element and the hit
        test that finds what you clicked all need the page's own window and document. So the frame is same-origin and
        marked <C>data-quality-viewport</C>. The page inside sees the mark, and the toolbar starts there as it would on
        any page.
      </p>
      <p>
        But a phone's width is for the page, not for us. A thread card or a recording editor squeezed into <C>393</C>{' '}
        pixels and then scaled to 94% would be unusable. So the toolbar in the frame builds its layers in the window
        around it, inside the outer toolbar's shadow root. Every function that answers "where do I draw?" answers with
        those.
      </p>
      <CodeBlock title="surface.ts" code={SURFACE} />
      <p>
        That meant splitting everything Quality draws into two kinds. What marks the page stays in the frame and scales
        with it: pins, element outlines, the comment and screenshot layers, live cursors. Everything else goes out:
        menus, panels, thread cards, playback and the editors. A pin's place in the page becomes a place on screen
        through the frame's box and scale (<C>box.width / frame.offsetWidth</C>), so a thread card opens full size beside
        a pin that's been drawn at 40%.
      </p>
      <p>
        Two smaller things made it work. Our UI code stopped reading <C>window</C> and <C>document</C> directly and asks{' '}
        <C>uiWindow()</C> instead, because a menu drawn in the outer window has to measure that window. Libraries we draw
        with still use <C>instanceof</C>, which is false for an element from another window, so the playback drawer
        ignored every pull. In that frame only, <C>Node</C> and <C>Event</C> get a <C>Symbol.hasInstance</C>
        <Ref n={2} /> that also accepts the outer window's classes.
      </p>
      <p>
        Presses have to cross too. A menu closes when its document hears a press outside it, and a press on the page in
        the frame never reaches the outer document. So trusted presses in the frame, and on the empty room around it,
        are passed out as new events. Presses on the bar, its menus and the handles aren't passed out. When they were,
        the size menu closed on the press that should have picked a row, then opened again on its click. Ayomide found
        that one.
      </p>

      <h2>The Background Is a Shadow</h2>
      <p>
        The box the page sits in has no fill. Its background is a shadow: a <C>2px</C> ring, then a second one with a{' '}
        <C>300vmax</C> spread in the canvas colour, which covers the window around it and is clipped by the stage.
      </p>
      <CodeBlock title="viewport-stage.tsx" code={SHADOW} />
      <p>
        I did it this way for the opening. On the first frame, the box covers the whole window and the bar sits above the
        top. Two frames later, both ease into place over <C>300ms</C> on <C>cubic-bezier(0.32, 0.72, 0, 1)</C>. While the
        frame is still loading, the box is see-through, so what you watch is the tab's own page with the window closing
        in around it. Nothing reads as a reload, because nothing reloads yet.
      </p>
      <p>
        The frame only fades in once its document is the page and <C>readyState</C> is <C>complete</C>, checked every{' '}
        <C>50ms</C>. I first showed it as soon as it was parsed, but a parsed app is often still blank. Ayomide moved it to{' '}
        <C>complete</C>, along with the close.
        <Ref n={3} /> Closing used to navigate the tab to wherever the frame had got to. Now it plays the opening
        backwards: the box grows back over the window, the frame fades out as it does, and the tab's page, which was
        there all along, is what's left. When the frame shows, it's scrolled to the same fraction of its height as the
        tab was, so you land on the part you were looking at.
      </p>

      <h2>Past the Edge</h2>
      <p>
        An edge follows the pointer until it reaches the room's edge, <C>24px</C> in from the window. That's where most
        resizers stop, and where you'd have to let go, zoom out and drag again. I wanted a drag to keep going. Held past
        the edge, the page keeps getting wider and is drawn smaller to match, so its edge stays under the pointer.
      </p>
      <CodeBlock title="resize.ts" code={RESIZE} />
      <p>
        How fast it grows depends on how far past you are, up to <C>80px</C>. At full push, it grows by{' '}
        <C>80 × 0.006 = 0.48</C> of itself a second, compounded frame by frame. Held there for a second, an iPhone 15
        goes from <C>393</C> to <C>631</C>, about 1.6 times as wide. The scale falls by the same ratio, so the drawn
        width doesn't move. The left and right edges move together, because the box is centred: drag one <C>10px</C> and
        the page gets <C>20px</C> wider.
      </p>
      <PushFigure />
      <p>
        Because the page has to keep growing while the pointer rests, the drag runs on a <C>requestAnimationFrame</C>{' '}
        loop, not on <C>pointermove</C>. A late frame is capped at <C>50ms</C> so it can't jump. While an edge is held,
        the frame gets <C>pointer-events: none</C>, or the page inside would take the drag as soon as the pointer crossed
        it. Changes under a pixel are ignored, since half a pixel only makes the page flicker between two layouts.
      </p>

      <h2>Sizes From the Page Itself</h2>
      <p>
        A list of phones is useful, but the widths that matter most are the ones where this page changes. So the size
        menu starts with the page's own breakpoints, read from its stylesheets: every rule, nested rules and{' '}
        <C>@import</C>s included, skipping sheets from another origin, which can't be read.
      </p>
      <CodeBlock title="breakpoints.ts" code={BREAKPOINTS} />
      <p>
        A <C>max-width</C> ends one pixel past its value, so <C>767.98px</C> and <C>767px</C> both end at <C>768</C>.
        The newer range syntax
        <Ref n={4} /> is read too: <C>width &gt;= 40rem</C> and <C>width &lt; 40rem</C> both change at <C>640</C>. Rems
        are always <C>16px</C> here, because a media query's em is the browser's default, whatever the page sets. One
        rule had to be left out: our own toast library writes a stylesheet into the page, and its width said nothing
        about the site.
      </p>
      <p>
        A size is named after a device when it matches one exactly, and after the layout it shows when it doesn't:{' '}
        <C>641px+</C> or <C>Under 641px</C>. That tells you more than "Custom". A breakpoint sets only the width, since
        a breakpoint has no height.
      </p>

      <h2>Zoom That Never Scrolls</h2>
      <p>
        Only the page scrolls. The stage never does, so the scale is never above what fits, and a zoom with no room is
        not offered. My zoom menu was Fit and two set zooms. In the rework, Ayomide made it Figma's without the
        shortcuts:
        <Ref n={5} /> a field for any percent, Zoom in and Zoom out through <C>10, 25, 50, 75, 100%</C>, Zoom to fit,
        and 50% and 100% where they fit.
      </p>
      <p>
        Zoom to fit means something different for each kind of size. A device keeps its size and is drawn smaller. A
        breakpoint keeps its width and takes the room's height. A size you dragged or typed becomes the room itself,
        which is how you get back to "the window, but with Viewport on".
      </p>
      <p>
        Zoom in and Zoom out stay pressable when there's no further to go. Pressed there, the page stretches that way,
        to <C>1.025</C> at 30% of <C>420ms</C> and back, like a rubber band at its end, and a toast says so in words.
        The stretch is on the box's own <C>scale</C> property, so its placement is untouched. That's Ayomide's too, as
        are the size label that eases to its new width, the Rotate icon that turns on its side, and the box's{' '}
        <C>16px</C> corners.
      </p>

      <h2>The Numbers</h2>
      <div className="note-table-wrap">
        <table className="note-table">
          <thead>
            <tr>
              <th>Part</th>
              <th>Value</th>
              <th>Curve</th>
            </tr>
          </thead>
          <tbody>
            <tr><td>Bar</td><td>52 px</td><td>–</td></tr>
            <tr><td>Room around the page</td><td>24 px</td><td>–</td></tr>
            <tr><td>Box</td><td>16 px corners, 2 px ring</td><td>–</td></tr>
            <tr><td>Open, close, resize</td><td>300 ms</td><td>(0.32, 0.72, 0, 1)</td></tr>
            <tr><td>Size label width</td><td>250 ms</td><td>(0.23, 1, 0.32, 1)</td></tr>
            <tr><td>Rotate icon</td><td>300 ms, −90°</td><td>(0.23, 1, 0.32, 1)</td></tr>
            <tr><td>Zoom limit stretch</td><td>420 ms, 1.025 at 30%</td><td>(0.23, 1, 0.32, 1)</td></tr>
            <tr><td>Size</td><td>240 – 3840 px</td><td>–</td></tr>
            <tr><td>Smallest scale</td><td>5%</td><td>–</td></tr>
            <tr><td>Full push</td><td>80 px</td><td>–</td></tr>
            <tr><td>Push speed</td><td>0.6% / px / s</td><td>–</td></tr>
            <tr><td>Longest frame</td><td>50 ms</td><td>–</td></tr>
            <tr><td>Ready check</td><td>every 50 ms</td><td>–</td></tr>
            <tr><td>Arrow keys</td><td>1 px, Shift 10</td><td>–</td></tr>
          </tbody>
        </table>
      </div>
      <p>
        Open, size and zoom are kept per tab in <C>sessionStorage</C>. When the tab goes away, the frame's address is
        kept too, so a reload comes back to the page you'd reached inside it.
      </p>

      <h2>How I Got Here</h2>
      <p>
        The first version lived in Inspect, Quality's measuring tool, and was called Responsive. It was adapted from
        Julien Thibeaut's Mesurer.
        <Ref n={6} /> It showed the page at several sizes side by side, each in its own frame, and you could reorder and
        measure them. Quality stayed out of the frames: the loader saw it was in a preview and didn't start. The page's
        scripts ran once per preview, so I held back their beacons, or one visit would have been counted once per
        preview.
      </p>
      <p>
        It looked good, and it missed the point. You could see that the nav wrapped at <C>393</C>, but you couldn't
        comment on it there, screenshot it or record it, and that's what Quality is for. Several previews also meant
        several copies of the page running at once. I replaced it the same day with one frame that Quality runs inside.
      </p>
      <Fig
        title="Several Frames, Then One"
        caption="Responsive showed the page at several sizes with Quality kept out. Viewport shows one, with Quality inside it and its panels outside."
      >
        <Tiles
          items={[
            { label: 'Responsive', spec: 'Several frames, no Quality', children: <ResponsiveTile /> },
            { label: 'Viewport', spec: 'One frame, Quality inside, panels outside', children: <ViewportTile /> },
          ]}
        />
      </Fig>

      <h2>When to Use It</h2>
      <p>
        I'd use this where people review a live page together and the review has to happen at a size: QA on a phone
        layout, a designer checking a breakpoint, a client asking "what does it look like on my iPad". I'd skip it for
        anything that depends on touch, a phone's browser or its user agent. Viewport changes the size and nothing
        else, so a hover menu still opens on hover. For those, check on a phone.
      </p>
      <p>
        There are limits. The page is loaded again, so whatever it held in memory, like an open modal or a half-filled
        form, isn't there. A site that forbids framing gets a message on the stage and a button back. Breakpoints in a
        stylesheet from another origin can't be read, so a site served entirely from a CDN shows only the devices.
      </p>
      <p>
        With reduced motion, nothing eases. The box and bar jump into place, close is immediate, and the zoom limit
        shows its toast without the stretch.
      </p>

      <Footnotes>
        {[
          <>
            <Ext href="https://developer.chrome.com/docs/devtools/device-mode">Simulate mobile devices with device
            mode</Ext>
            , Chrome DevTools.
          </>,
          <>
            <Ext href="https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Symbol/hasInstance">
              <C>Symbol.hasInstance</C>
            </Ext>
            , MDN.
          </>,
          <>
            Ayomide's fix is in Quality's changelog for the week of 7 December 2026, as "Viewport opens and closes
            without a reload".
          </>,
          <>
            <Ext href="https://developer.mozilla.org/en-US/docs/Web/CSS/CSS_media_queries/Using_media_queries#syntax_improvements_in_level_4">
              Range syntax in Media Queries Level 4
            </Ext>
            , MDN.
          </>,
          <>
            <Ext href="https://help.figma.com/hc/en-us/articles/360041065034">Adjust your zoom and view options</Ext>,
            Figma.
          </>,
          <>
            <Ext href="https://github.com/ibelick/mesurer">Mesurer</Ext>, Julien Thibeaut, MIT.
          </>,
          <>
            Every value is in Quality's <C>features/viewport</C>, which is private. The demo's copies are at the top of{' '}
            <C>apps/web/src/components/ViewportDemo.tsx</C>. Two are scaled for the card: the bar is 44 there, not 52,
            and the box's corners are 12, not 16. None are guesses.
          </>,
        ]}
      </Footnotes>
    </>
  )
}
