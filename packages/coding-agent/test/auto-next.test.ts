import { describe, expect, test } from "bun:test";
import { applyOpenRouterRoutingVariant } from "@oh-my-pi/pi-ai/providers/openai-shared";
import { parseArgs } from "../src/cli/args";
import { resolveCliModel } from "../src/config/model-resolver";
import {
	AUTO_NEXT_IDEA_REVIEW_TEMPLATE,
	AUTO_NEXT_IDEA_TEMPLATES,
	AUTO_NEXT_REVIEW_INTERVAL,
	AUTO_NEXT_STEPS_REVIEW_TEMPLATE,
	AUTO_NEXT_STEPS_TEMPLATES,
	AUTO_NEXT_TRANSITION_TO_IDEA_PROMPT,
	AutoNextController,
	selectAutoNextPrompt,
} from "../src/session/auto-next";

describe("CLI args: --auto-next-steps and --auto-next-idea", () => {
	test("parses --auto-next-steps as a boolean flag", () => {
		const args = parseArgs(["--auto-next-steps", "fix the tests"]);
		expect(args.autoNextSteps).toBe(true);
		expect(args.autoNextIdea).toBeUndefined();
		expect(args.messages).toEqual(["fix the tests"]);
	});

	test("parses --auto-next-idea as a boolean flag", () => {
		const args = parseArgs(["--auto-next-idea", "explore improvements"]);
		expect(args.autoNextIdea).toBe(true);
		expect(args.autoNextSteps).toBeUndefined();
		expect(args.messages).toEqual(["explore improvements"]);
	});

	test("parses both --auto-next-steps and --auto-next-idea together", () => {
		const args = parseArgs(["--auto-next-steps", "--auto-next-idea", "ship feature"]);
		expect(args.autoNextSteps).toBe(true);
		expect(args.autoNextIdea).toBe(true);
		expect(args.messages).toEqual(["ship feature"]);
	});
});

describe("selectAutoNextPrompt", () => {
	test("rotates varied steps templates and inserts a review turn every 3rd turn", () => {
		const turns = Array.from({ length: 6 }, (_, i) => selectAutoNextPrompt("steps", i));
		expect(turns[0]).toEqual({ prompt: AUTO_NEXT_STEPS_TEMPLATES[0]!, isReview: false });
		expect(turns[1]).toEqual({ prompt: AUTO_NEXT_STEPS_TEMPLATES[1]!, isReview: false });
		expect(turns[2]).toEqual({ prompt: AUTO_NEXT_STEPS_REVIEW_TEMPLATE, isReview: true });
		expect(turns[3]).toEqual({ prompt: AUTO_NEXT_STEPS_TEMPLATES[2]!, isReview: false });
		expect(turns[4]).toEqual({ prompt: AUTO_NEXT_STEPS_TEMPLATES[3]!, isReview: false });
		expect(turns[5]).toEqual({ prompt: AUTO_NEXT_STEPS_REVIEW_TEMPLATE, isReview: true });

		// Verify all non-review prompts in the first cycle are distinct
		const uniqueNonReview = new Set(turns.filter(t => !t.isReview).map(t => t.prompt));
		expect(uniqueNonReview.size).toBe(4);
	});

	test("rotates varied idea templates instructing prioritized list + immediate implementation, with periodic review", () => {
		const turns = Array.from({ length: 6 }, (_, i) => selectAutoNextPrompt("idea", i));
		expect(turns[0]).toEqual({ prompt: AUTO_NEXT_IDEA_TEMPLATES[0]!, isReview: false });
		expect(turns[1]).toEqual({ prompt: AUTO_NEXT_IDEA_TEMPLATES[1]!, isReview: false });
		expect(turns[2]).toEqual({ prompt: AUTO_NEXT_IDEA_REVIEW_TEMPLATE, isReview: true });
		expect(turns[3]).toEqual({ prompt: AUTO_NEXT_IDEA_TEMPLATES[2]!, isReview: false });
		expect(turns[4]).toEqual({ prompt: AUTO_NEXT_IDEA_TEMPLATES[3]!, isReview: false });
		expect(turns[5]).toEqual({ prompt: AUTO_NEXT_IDEA_REVIEW_TEMPLATE, isReview: true });

		for (const template of AUTO_NEXT_IDEA_TEMPLATES) {
			expect(template.toLowerCase()).toContain("prioritized list");
			expect(template.toLowerCase()).toMatch(/implement/);
		}
		expect(AUTO_NEXT_IDEA_REVIEW_TEMPLATE.startsWith("Review:")).toBe(true);
		expect(AUTO_NEXT_STEPS_REVIEW_TEMPLATE.startsWith("Review:")).toBe(true);
	});
});

describe("AutoNextController", () => {
	test("returns null when neither flag is enabled", () => {
		const controller = new AutoNextController();
		expect(controller.next({ autoNextSteps: false, autoNextIdea: false }, true)).toBeNull();
		expect(controller.totalTurns).toBe(0);
	});

	test("steps-only mode continues on tool turns, inserts periodic review, and stops on text-only turn", () => {
		const controller = new AutoNextController();
		const cfg = { autoNextSteps: true, autoNextIdea: false };

		const d1 = controller.next(cfg, true);
		const d2 = controller.next(cfg, true);
		const d3 = controller.next(cfg, true);
		expect(d1?.mode).toBe("steps");
		expect(d1?.isReview).toBe(false);
		expect(d2?.prompt).not.toBe(d1?.prompt);
		expect(d3?.isReview).toBe(true);
		expect(d3?.prompt).toBe(AUTO_NEXT_STEPS_REVIEW_TEMPLATE);
		expect(d3?.turnNumber).toBe(AUTO_NEXT_REVIEW_INTERVAL);

		// Text-only turn stops steps-only continuation
		expect(controller.next(cfg, false)).toBeNull();
	});

	test("idea-only mode continues even after text-only turns and respects maxTurns cap", () => {
		const controller = new AutoNextController();
		const cfg = { autoNextSteps: false, autoNextIdea: true, maxTurns: 3 };

		const d1 = controller.next(cfg, false);
		const d2 = controller.next(cfg, true);
		const d3 = controller.next(cfg, false);
		const d4 = controller.next(cfg, true);

		expect(d1?.mode).toBe("idea");
		expect(d1?.isReview).toBe(false);
		expect(d2?.mode).toBe("idea");
		expect(d2?.prompt).not.toBe(d1?.prompt);
		expect(d3?.mode).toBe("idea");
		expect(d3?.isReview).toBe(true);
		expect(d3?.prompt).toBe(AUTO_NEXT_IDEA_REVIEW_TEMPLATE);
		expect(d4).toBeNull();
	});

	test("both enabled runs steps while work remains and seamlessly transitions to prioritized idea mode", () => {
		const controller = new AutoNextController();
		const cfg = { autoNextSteps: true, autoNextIdea: true, maxTurns: 10 };

		// Turns 1-2: steps mode while tools run
		const s1 = controller.next(cfg, true);
		const s2 = controller.next(cfg, true);
		expect(s1?.mode).toBe("steps");
		expect(s1?.transitionedToIdea).toBe(false);
		expect(s2?.mode).toBe("steps");
		expect(controller.hasTransitionedToIdea).toBe(false);

		// Turn 3: text-only turn signals steps finished -> transition to idea mode
		const transition = controller.next(cfg, false);
		expect(transition?.mode).toBe("idea");
		expect(transition?.transitionedToIdea).toBe(true);
		expect(transition?.prompt).toBe(AUTO_NEXT_TRANSITION_TO_IDEA_PROMPT);
		expect(controller.hasTransitionedToIdea).toBe(true);

		// Subsequent turns stay in idea mode with fresh 3-turn review cadence
		const i1 = controller.next(cfg, true);
		const i2 = controller.next(cfg, true);
		const i3 = controller.next(cfg, false);
		expect(i1?.mode).toBe("idea");
		expect(i1?.isReview).toBe(false);
		expect(i1?.prompt).toBe(AUTO_NEXT_IDEA_TEMPLATES[0]!);
		expect(i2?.mode).toBe("idea");
		expect(i2?.isReview).toBe(false);
		expect(i2?.prompt).toBe(AUTO_NEXT_IDEA_TEMPLATES[1]!);
		expect(i3?.mode).toBe("idea");
		expect(i3?.isReview).toBe(true);
		expect(i3?.prompt).toBe(AUTO_NEXT_IDEA_REVIEW_TEMPLATE);

		// Reset restores clean initial state
		controller.reset();
		expect(controller.totalTurns).toBe(0);
		expect(controller.phaseCounter).toBe(0);
		expect(controller.hasTransitionedToIdea).toBe(false);
	});
});

describe("OpenRouter stealth/secret routing and unknown model passthrough", () => {
	test("skips OpenRouter routing variants for secret/* and stealth/* model ids", () => {
		expect(applyOpenRouterRoutingVariant("secret/ox-alpha", "nitro")).toBe("secret/ox-alpha");
		expect(applyOpenRouterRoutingVariant("stealth/crouton-alpha", "floor")).toBe("stealth/crouton-alpha");
		expect(applyOpenRouterRoutingVariant("anthropic/claude-sonnet-4", "nitro")).toBe(
			"anthropic/claude-sonnet-4:nitro",
		);
	});

	test("passes unknown openrouter/<org>/<model> ids through in resolveCliModel", () => {
		const fakeRegistry = {
			getAll: () => [
				{
					id: "anthropic/claude-sonnet-4",
					name: "Claude Sonnet 4",
					api: "openrouter",
					provider: "openrouter",
					baseUrl: "https://openrouter.ai/api/v1",
					reasoning: false,
					input: ["text"],
					cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
					contextWindow: 200000,
					maxTokens: 16384,
				},
			],
			getAvailable: () => [],
			hasProvider: (id: string) => id === "openrouter",
		};
		const resolved = resolveCliModel({
			cliModel: "openrouter/stealth/crouton-alpha",
			modelRegistry: fakeRegistry as never,
		});
		expect(resolved.error).toBeUndefined();
		expect(resolved.model?.provider).toBe("openrouter");
		expect(resolved.model?.id).toBe("stealth/crouton-alpha");
	});
});
