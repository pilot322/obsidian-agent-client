import { describe, expect, it } from "vitest";
import {
	matchingSkills,
	openCodeSkills,
	skillPrefix,
} from "../src/services/opencode-skills";
import { preparePrompt } from "../src/services/message-sender";
import { detectMention, replaceMention } from "../src/utils/mention-parser";

const agent = { name: "OpenCode", version: "2.5.1" };
const kiss = { name: "kiss", description: "Keep it simple." };
const commands = [
	{ name: "review", description: "Review changes" },
	{ name: "compact", description: "Compact the session" },
	kiss,
	{ name: "exam-practice", description: "Practise an exam." },
];
const skills = openCodeSkills(agent, commands);

describe("OpenCode skill mentions", () => {
	it("only activates for OpenCode's recognized command list", () => {
		expect(skills.map((s) => s.name)).toEqual(["kiss", "exam-practice"]);
		expect(openCodeSkills(agent, [kiss])).toEqual([]);
		expect(openCodeSkills({ ...agent, name: "Other" }, commands)).toEqual(
			[],
		);
		expect(skillPrefix("Try @review or @compact", skills)).toBe("");
	});

	it("completes a skill in the middle and keeps the cursor there", () => {
		const input = "Εξήγησε @ki αυτό";
		const ctx = detectMention(input, input.indexOf(" αυτό"))!;
		expect(matchingSkills(input, ctx, skills)).toEqual([kiss]);
		expect(replaceMention(input, ctx, "kiss", "skill")).toEqual({
			newText: "Εξήγησε @kiss αυτό",
			newCursorPos: "Εξήγησε @kiss".length,
		});
	});

	it.each(["@[[ki", "a@ki", "`try @ki", "/review @ki"])(
		"does not suggest skills in %s",
		(input) => {
			const ctx = detectMention(input, input.length)!;
			expect(matchingSkills(input, ctx, skills)).toEqual([]);
		},
	);

	it.each([
		"/review @kiss",
		"@[[A @kiss note]]",
		"test@kiss.com",
		"@kiss-extra @KISS @kiss/file",
		"Example: `use @kiss here`",
		"```\n@kiss\n```",
	])("keeps literal text and slash commands intact: %s", (message) => {
		expect(skillPrefix(message, skills)).toBe("");
	});

	it("uses the first distinct skill and requests any others once", () => {
		const prefix = skillPrefix("@kiss\n@exam-practice @kiss!", skills);
		expect(prefix).toMatch(/^\/kiss\n/);
		expect(prefix.match(/exam-practice/g)).toHaveLength(1);
		expect(prefix.match(/kiss/g)).toHaveLength(1);
	});

	it("puts the skill before first-turn context and keeps the selection and chat text", async () => {
		const message = "Εξήγησέ μου αυτό @kiss";
		const result = await preparePrompt(
			{
				message,
				skills,
				supportsEmbeddedContext: true,
				isFirstMessage: true,
				promptInjection: { latex: true },
				vaultBasePath: "/vault",
				activeNote: {
					name: "Physics",
					path: "Physics.md",
					created: 1,
					modified: 2,
					extension: "md",
					selection: {
						from: { line: 1, ch: 0 },
						to: { line: 1, ch: 5 },
					},
				},
			},
			{
				readNote: async () => "first\nF = ma\nlast",
				getActiveNote: async () => null,
				searchNotes: async () => [],
				listNotes: async () => [],
			},
			{ getAllFiles: () => [] },
		);
		expect(result.agentContent[0]).toEqual({ type: "text", text: "/kiss" });
		const instruction = result.agentContent[1];
		expect(instruction.type === "text" && instruction.text).toContain(
			"inline",
		);
		expect(result.agentContent[2]).toMatchObject({
			type: "resource",
			resource: { text: "F = ma" },
		});
		expect(result.displayContent).toEqual([
			{ type: "text", text: message },
		]);
		expect(result.autoMentionContext?.selection).toEqual({
			fromLine: 2,
			toLine: 2,
		});
	});
});
