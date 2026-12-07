import type {} from '@vitest/browser-playwright'
import type { Frame } from 'playwright'
import type { BrowserCommand, BrowserCommandContext } from 'vitest/node'

function playwrightPage(ctx: BrowserCommandContext) {
  if (ctx.provider.name !== 'playwright') throw new Error('The book reader tests need the playwright provider.')
  return ctx.page
}

function bookFrames(ctx: BrowserCommandContext): Frame[] {
  return playwrightPage(ctx)
    .frames()
    .filter((frame) => frame.url().startsWith('blob:'))
}

const inBook: BrowserCommand<[string]> = async (ctx, expression) =>
  Promise.all(bookFrames(ctx).map((frame) => frame.evaluate(expression).catch(() => null)))

async function textOnScreen(ctx: BrowserCommandContext, text: string) {
  for (const frame of bookFrames(ctx)) {
    const box = await frame
      .evaluate((wanted) => {
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          const at = node.textContent?.indexOf(wanted) ?? -1
          if (at < 0) continue
          const range = document.createRange()
          range.setStart(node, at)
          range.setEnd(node, at + wanted.length)
          const rects = range.getClientRects()
          const first = rects[0]
          const last = rects[rects.length - 1]
          return {
            x1: first.left + 1,
            y1: first.top + first.height / 2,
            x2: last.right - 1,
            y2: last.top + last.height / 2,
          }
        }
        return null
      }, text)
      .catch(() => null)
    const frameBox = box ? await (await frame.frameElement()).boundingBox() : null
    if (box && frameBox) {
      return {
        start: { x: frameBox.x + box.x1, y: frameBox.y + box.y1 },
        end: { x: frameBox.x + box.x2, y: frameBox.y + box.y2 },
      }
    }
  }
  throw new Error(`No page of the book shows ${text}`)
}

const selectInBook: BrowserCommand<[string]> = async (ctx, text) => {
  const { start, end } = await textOnScreen(ctx, text)
  const { mouse } = playwrightPage(ctx)
  await mouse.move(start.x, start.y)
  await mouse.down()
  await mouse.move(end.x, end.y, { steps: 5 })
  await mouse.up()
}

const tapInBook: BrowserCommand<[string]> = async (ctx, text) => {
  const { start, end } = await textOnScreen(ctx, text)
  await playwrightPage(ctx).mouse.click((start.x + end.x) / 2, (start.y + end.y) / 2)
}

const clickInBook: BrowserCommand<[string]> = async (ctx, selector) => {
  for (const frame of bookFrames(ctx)) {
    const target = frame.locator(selector)
    if ((await target.count()) > 0 && (await target.first().isVisible())) {
      await target.first().dispatchEvent('click')
      return
    }
  }
  throw new Error(`Nothing matches ${selector} in the book`)
}

export const bookReaderCommands = { inBook, selectInBook, tapInBook, clickInBook }

declare module 'vitest/browser' {
  interface BrowserCommands {
    inBook: (expression: string) => Promise<unknown[]>
    selectInBook: (text: string) => Promise<void>
    tapInBook: (text: string) => Promise<void>
    clickInBook: (selector: string) => Promise<void>
  }
}
