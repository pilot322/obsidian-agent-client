// @vitest-environment happy-dom
import { afterEach, expect, it } from "vitest";
import type { MarkdownPreviewView } from "obsidian";
import { MarkdownView, TFile } from "./stubs/obsidian";
import type AgentClientPlugin from "../src/plugin";
import { preparePrompt } from "../src/services/message-sender";
import { getReadingSelection } from "../src/services/reading-selection";
import { VaultService } from "../src/services/vault-service";

afterEach(() => {
	document.getSelection()?.removeAllRanges();
	document.body.replaceChildren();
});

// Model one mounted section, preceded by markdown that isn't in the DOM.
function previewSection(markdown: string, el: HTMLElement) {
	const prefix = "# Example\n\n";
	const source = prefix + markdown;
	const containerEl = document.createElement("div");
	containerEl.append(el);
	document.body.append(containerEl);
	return {
		containerEl,
		get: () => source,
		renderer: {
			lastText: source,
			getSectionForElement: () => ({
				el,
				start: { line: 2, offset: prefix.length },
				end: {
					line: source.split("\n").length - 1,
					offset: source.length,
				},
			}),
		},
	} as unknown as MarkdownPreviewView;
}

function repeatedParagraph() {
	const paragraph = document.createElement("p");
	const strong = document.createElement("strong");
	const first = document.createTextNode("same");
	strong.append(first);
	const second = document.createTextNode("same");
	const third = document.createTextNode("\nnext");
	paragraph.append(strong, document.createElement("br"), "\n", second, third);
	const preview = previewSection("**same**\nsame\nnext", paragraph);
	return { preview, first, second, third };
}

it("excludes the next line at an exclusive end, including a rendered newline", () => {
	const { preview, first, second, third } = repeatedParagraph();
	document.getSelection()!.setBaseAndExtent(first, 1, third, 1);
	expect(getReadingSelection(preview)).toMatchObject({
		from: { line: 2 },
		to: { line: 3 },
	});
	document.getSelection()!.setBaseAndExtent(first, 1, second, 0);
	expect(getReadingSelection(preview)?.to.line).toBe(2);
	document.getSelection()!.collapse(first, 1);
	expect(getReadingSelection(preview)).toBeNull();
});

it.each([
	{ supportsEmbeddedContext: true, openingChat: false },
	{ supportsEmbeddedContext: false, openingChat: true },
])(
	"sends the selected Markdown after chat takes focus: %o",
	async ({ supportsEmbeddedContext, openingChat }) => {
		const { preview, second, third } = repeatedParagraph();
		const file = Object.assign(new TFile("Test.md", "Test"), {
			stat: { ctime: 1, mtime: 2 },
		});
		const view = Object.assign(new MarkdownView(), {
			file,
			previewMode: preview,
			getMode: () => "preview",
		});
		const events = new EventTarget();
		let active: MarkdownView | null = view;
		const app = {
			workspace: {
				getActiveFile: () => file,
				getActiveViewOfType: () => active,
				getLeavesOfType: () => [{ view }],
				on: (name: string, handler: EventListener) =>
					events.addEventListener(name, handler),
				offref: () => {},
			},
			vault: {
				getMarkdownFiles: () => [file],
				getAbstractFileByPath: () => file,
				read: () => preview.get(),
				on: (name: string, handler: (target: TFile) => void) =>
					events.addEventListener(name, () => handler(file)),
				offref: () => {},
			},
			metadataCache: { getFileCache: () => null },
		};
		const select = () => {
			document.getSelection()!.setBaseAndExtent(second, 1, third, 3);
			document.dispatchEvent(new Event("selectionchange"));
		};
		if (openingChat) select();
		const service = new VaultService({
			app,
		} as unknown as AgentClientPlugin);
		try {
			if (!openingChat) {
				service.subscribeSelectionChanges(() => {});
				select();
			}
			active = null;
			events.dispatchEvent(new Event("active-leaf-change"));
			document.getSelection()!.removeAllRanges();
			document.dispatchEvent(new Event("selectionchange"));
			if (openingChat) service.subscribeSelectionChanges(() => {});
			const result = await preparePrompt(
				{
					message: "Explain",
					activeNote: await service.getActiveNote(),
					vaultBasePath: "/notes",
					supportsEmbeddedContext,
				},
				service,
				service,
			);
			const content = result.agentContent
				.map((block) =>
					block.type === "text"
						? block.text
						: block.type === "resource"
							? block.resource.text
							: "",
				)
				.join("\n");
			expect(content).toContain("lines 4-5");
			expect(content).toContain("same\nnext");
			expect(content).not.toContain("**same**");
			events.dispatchEvent(new Event("modify"));
			expect((await service.getActiveNote())?.selection).toBeUndefined();
			active = view;
			events.dispatchEvent(new Event("active-leaf-change"));
			expect((await service.getActiveNote())?.selection).toBeUndefined();
		} finally {
			service.destroy();
		}
	},
);

it.each([
	["    one\n    two", "0", 3],
	["> quote\n> ```\n> one\n> two\n> ```", "1", 5],
])(
	"accounts for code position and optional fences: %s",
	(source, line, expected) => {
		const pre = document.createElement("pre");
		const code = document.createElement("code");
		code.dataset.line = line;
		const text = document.createTextNode("one\ntwo\n");
		code.append(text);
		pre.append(code);
		const preview = previewSection(source, pre);
		document.getSelection()!.setBaseAndExtent(text, 4, text, 7);
		expect(getReadingSelection(preview)?.from.line).toBe(expected);
	},
);

it("includes selected indentation but excludes a bare newline in code", () => {
	const pre = document.createElement("pre");
	const code = document.createElement("code");
	code.dataset.line = "0";
	const text = document.createTextNode("one\n  two");
	code.append(text);
	pre.append(code);
	const preview = previewSection("```\none\n  two\n```", pre);
	document.getSelection()!.setBaseAndExtent(text, 0, text, 4);
	expect(getReadingSelection(preview)?.to.line).toBe(3);
	document.getSelection()!.setBaseAndExtent(text, 0, text, 5);
	expect(getReadingSelection(preview)?.to.line).toBe(4);
});

it("maps a Setext heading to its text rather than its underline", () => {
	const heading = document.createElement("h2");
	const text = document.createTextNode("Example");
	heading.append(text);
	const preview = previewSection("Example\n---", heading);
	document.getSelection()!.setBaseAndExtent(text, 1, text, 4);
	expect(getReadingSelection(preview)?.to.line).toBe(2);
});
