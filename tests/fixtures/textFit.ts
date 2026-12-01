/**
 * Responsibility: Measures, inside the page, how text fits the box it sits
 *   in: words split across lines, cut by an ellipsis or drawn past the box.
 * Layer: Test. Fixture for the Playwright specs; runs through page.evaluate.
 * Dependencies: none (browser DOM only).
 *
 * The function is passed to page.evaluate, so it must stay self-contained:
 * no imports and no names from this module inside its body.
 */

/**
 * Runs in the page: how the text of the matching blocks fits the box each
 * one sits in.
 *
 * @param scope.blocks - Selector of the text blocks to measure.
 * @param scope.within - Selector of each block's nearest enclosing box.
 * @returns In page order, `broken`: each word split across lines, cut off by
 *   an ellipsis or drawn past the box's padding; `split`: the words of
 *   `broken` split across lines; `spilled`: the text of each block that, or
 *   one of whose elements, reaches past that padding.
 */
export function textFit(scope: { blocks: string; within: string }) {
  const broken: string[] = [];
  const split: string[] = [];
  const spilled: string[] = [];
  for (const block of document.querySelectorAll<HTMLElement>(scope.blocks)) {
    const box = block.closest<HTMLElement>(scope.within);
    if (!box) continue;
    const right = block.getBoundingClientRect().right;
    const inner = innerRight(box);
    const reach = Math.max(
      right,
      ...[...block.querySelectorAll("*")].map(
        (el) => el.getBoundingClientRect().right,
      ),
    );
    if (reach > inner + 0.5) spilled.push(block.textContent ?? "");
    const limit = Math.min(right, inner);
    const words = wordBoxes(block);
    split.push(...words.filter((w) => w.lines > 1).map((w) => w.text));
    broken.push(
      ...words
        .filter((w) => w.lines > 1 || w.right > limit + 0.5)
        .map((w) => w.text),
    );
  }
  return { broken, split, spilled };

  function innerRight(box: HTMLElement) {
    const rect = box.getBoundingClientRect();
    // Larger text zooms the page: the box is in screen pixels, the computed
    // padding in CSS pixels.
    const scale = rect.width / box.offsetWidth;
    const style = getComputedStyle(box);
    const edge =
      parseFloat(style.paddingRight) + parseFloat(style.borderRightWidth);
    return rect.right - edge * scale;
  }

  function wordBoxes(block: HTMLElement) {
    const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
    const words: { text: string; lines: number; right: number }[] = [];
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      for (const match of (node.textContent ?? "").matchAll(/\S+/g))
        words.push(measureWord(node, match.index, match[0]));
    }
    return words;
  }

  function measureWord(node: Node, start: number, text: string) {
    const range = document.createRange();
    range.setStart(node, start);
    range.setEnd(node, start + text.length);
    const rects = [...range.getClientRects()].filter((r) => r.width > 0);
    const tops = new Set(rects.map((r) => Math.round(r.top)));
    return {
      text,
      lines: tops.size,
      right: Math.max(...rects.map((r) => r.right)),
    };
  }
}
