import type { AgentInfo, SlashCommand } from "../types/session";
import type { MentionContext } from "../utils/mention-parser";

/** OpenCode 2.x sends commands, built-in /compact, then skills (acp/config-option.ts).
 * ACP has no skill flag. Don't reinterpret commands if the marker is missing. */
export function openCodeSkills(
	agent: AgentInfo | undefined,
	commands: SlashCommand[] = [],
): SlashCommand[] {
	if (
		agent?.name.toLowerCase() !== "opencode" ||
		!agent.version?.startsWith("2.")
	) {
		return [];
	}
	const marker = commands.findIndex(
		(cmd) =>
			cmd.name === "compact" && cmd.description === "Compact the session",
	);
	return marker === -1 ? [] : commands.slice(marker + 1);
}

// Skip code and wikilinks. Require a token boundary so emails, URLs and
// partial IDs (e.g. @kiss-extra) cannot invoke a shorter skill.
const tokens =
	/```[\s\S]*?(?:```|$)|`[^`\n]*(?:`|\n|$)|\[\[[^\]]*(?:\]\]|$)|(?:^|[\s([{])@([\w:-]*)(?=$|\s|[)\]},;!?]|\.(?=\s|$))/g;

export function matchingSkills(
	input: string,
	context: MentionContext,
	skills: SlashCommand[],
): SlashCommand[] {
	if (!skills.length || input.startsWith("/")) return [];
	const beforeCursor = input.slice(0, context.end);
	const token = Array.from(beforeCursor.matchAll(tokens)).pop();
	if (
		!token ||
		token[1] !== context.query ||
		token.index + token[0].length !== context.end
	) {
		return [];
	}

	const query = context.query.toLowerCase();
	const matches = skills.filter((skill) =>
		skill.name.toLowerCase().includes(query),
	);
	return matches.sort((a, b) => {
		const rank = (name: string) => name.toLowerCase().indexOf(query);
		return rank(a.name) - rank(b.name) || a.name.length - b.name.length;
	});
}

/** OpenCode detects one slash invocation at the start of the joined ACP
 * text, before even embedded notes. Keep the original question intact. */
export function skillPrefix(message: string, skills: SlashCommand[]): string {
	if (!skills.length || message.startsWith("/")) return "";
	const ids = new Set(skills.map((skill) => skill.name));
	const mentioned = new Set<string>();
	for (const match of message.matchAll(tokens)) {
		if (ids.has(match[1])) mentioned.add(match[1]);
	}

	const [first, ...others] = mentioned;
	if (!first) return "";
	if (!others.length) return `/${first}`;
	return `/${first}\nAlso load these skills with the skill tool before answering: ${others.join(", ")}.`;
}
