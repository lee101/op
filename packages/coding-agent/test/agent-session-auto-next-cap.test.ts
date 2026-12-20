/**
 * Session contract: auto-next counts continuations across the whole user prompt. Each
 * continuation is itself a prompt turn, so it must not reset the turn cap or rotation.
 */
import { expect, it } from "bun:test";
import { getBundledModel } from "@oh-my-pi/pi-catalog/models";
import { AUTO_NEXT_IDEA_REVIEW_TEMPLATE, AUTO_NEXT_MAX_TURNS } from "@oh-my-pi/pi-coding-agent/session/auto-next";
import { useSessionHarness } from "./helpers/agent-session-9";

const h = useSessionHarness({ openai: "openai-test-key" });

it("stops at the turn cap and reaches review turns", async () => {
	const { session, mock } = h.create({
		model: getBundledModel("openai", "gpt-5")!,
		mock: {
			responses: Array.from({ length: AUTO_NEXT_MAX_TURNS + 5 }, () => ({
				content: ["done"],
				stopReason: "stop" as const,
			})),
		},
		settings: { "compaction.enabled": false, "retry.enabled": false, "loop.autoNextIdea": true },
		defaultRole: true,
	});

	await session.prompt("Start");
	await session.waitForIdle();

	expect(mock.calls).toHaveLength(AUTO_NEXT_MAX_TURNS + 1);
	// The third continuation is the periodic review.
	expect(JSON.stringify(mock.calls[3]!.context.messages.at(-1))).toContain(AUTO_NEXT_IDEA_REVIEW_TEMPLATE);
});
