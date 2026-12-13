import type { EditorRange, MarkdownPreviewView } from "obsidian";

// Obsidian's renderer keeps source positions even for virtualized sections.
// This internal API isn't in the public MarkdownPreviewView typings.
interface PreviewRenderer {
	lastText: string;
	getSectionForElement?(element: HTMLElement): {
		el: HTMLElement;
		start: { line: number; offset: number };
		end: { line: number; offset: number };
	} | null;
}

interface Point {
	node: Text;
	offset: number;
}

// Use the first and last actual characters, not the range's exclusive end
// (which can be an element boundary or column zero of the next paragraph).
function selectedPoints(range: Range) {
	const root = range.commonAncestorContainer;
	const walker = range.startContainer.ownerDocument!.createTreeWalker(
		root,
		NodeFilter.SHOW_TEXT,
	);
	let first: Point | undefined;
	let last: Point | undefined;
	let node = root.nodeType === Node.TEXT_NODE ? root : walker.nextNode();
	for (; node; node = walker.nextNode()) {
		if (!range.intersectsNode(node)) continue;
		const start = node === range.startContainer ? range.startOffset : 0;
		const end = node === range.endContainer ? range.endOffset : undefined;
		const text = (node as Text).data.slice(start, end);
		// In code, spaces and tabs are content; elsewhere they may be
		// indentation inserted by the renderer between block elements.
		const code = node.parentElement?.closest("pre > code");
		const index = text.search(code ? /[^\r\n]/ : /\S/);
		if (index < 0) continue;
		first ??= { node: node as Text, offset: start + index + 1 };
		const selected = code ? text.replace(/[\r\n]+$/, "") : text.trimEnd();
		last = { node: node as Text, offset: start + selected.length };
	}
	return first && last ? { first, last } : null;
}

function lineAt(renderer: PreviewRenderer, point: Point) {
	const element = point.node.parentElement;
	if (!element || element.closest(".mod-ui, .internal-embed, button")) {
		return null;
	}
	const section = renderer.getSectionForElement?.(element);
	if (!section) return null;
	const { el, start, end } = section;
	const lines = renderer.lastText
		.slice(start.offset, end.offset)
		.split(/\r?\n/);
	if (lines.length !== end.line - start.line + 1) return null;

	let index = 0;
	if (lines.length > 1) {
		const item = element.closest("li[data-line]");
		const code = element.closest("pre > code[data-line]");
		const row = element.closest("tr");
		const block = code ?? item ?? el;
		const prefix = point.node.ownerDocument.createRange();
		prefix.selectNodeContents(block);
		prefix.setEnd(point.node, point.offset);
		const before = prefix.toString();
		if (code) {
			// data-line points at the opening fence or first indented line.
			const codeStart = Number(code.getAttribute("data-line"));
			const fenced = /^[\s>]*(`{3,}|~{3,})/.test(lines[codeStart]);
			index = codeStart + Number(fenced) + before.split("\n").length - 1;
		} else if (row) {
			// The delimiter row after the header isn't rendered.
			index = row.rowIndex === 0 ? 0 : row.rowIndex + 1;
		} else {
			// Soft breaks survive as newlines, even across inline formatting.
			// Quoted blank lines separate paragraphs but have no rendered text.
			const itemStart = Number(item?.getAttribute("data-line") ?? 0);
			const rows = lines
				.map((_, i) => i)
				.filter((i) => i >= itemStart && !/^[>\s]*$/.test(lines[i]));
			// A Setext heading's underline has no rendered row.
			if (
				element.closest("h1, h2") &&
				/^\s*(=+|-+)\s*$/.test(lines[lines.length - 1])
			) {
				rows.pop();
			}
			const visible = (text: string) =>
				text.split("\n").filter((line) => line.trim());
			if (!item && visible(el.textContent ?? "").length !== rows.length) {
				return null;
			}
			index = rows[visible(before).length - 1];
		}
	}
	if (!lines[index]) return null;
	return { line: start.line + index, ch: lines[index].length };
}

/** Inclusive source lines for the rendered selection, never the hidden editor. */
export function getReadingSelection(
	preview: MarkdownPreviewView,
): EditorRange | null {
	const root = preview.containerEl;
	const selection = root.ownerDocument.getSelection();
	if (!selection?.rangeCount || selection.isCollapsed) return null;
	const range = selection.getRangeAt(0);
	if (!root.contains(range.commonAncestorContainer)) return null;
	const renderer = (
		preview as MarkdownPreviewView & { renderer?: PreviewRenderer }
	).renderer;
	if (!renderer || renderer.lastText !== preview.get()) return null;
	const points = selectedPoints(range);
	if (!points) return null;
	const first = lineAt(renderer, points.first);
	const last = lineAt(renderer, points.last);
	if (!first || !last || first.line > last.line) return null;
	return { from: { line: first.line, ch: 0 }, to: last };
}
