/**
 * Auto-next continuation controller for `--auto-next-steps` and `--auto-next-idea`.
 *
 * Generates varied, rotating follow-up prompts with periodic review turns (every 3rd turn)
 * and supports seamless transition from next-steps execution into prioritized next-idea
 * discovery & immediate implementation when both modes are enabled.
 */

export const AUTO_NEXT_REVIEW_INTERVAL = 3;

/**
 * Max consecutive auto-next continuations per user prompt. Guards against
 * runaway loops burning tokens indefinitely without user intervention.
 */
export const AUTO_NEXT_MAX_TURNS = 25;

export type AutoNextMode = "steps" | "idea";

export interface AutoNextConfig {
	autoNextSteps: boolean;
	autoNextIdea: boolean;
	maxTurns?: number;
}

export interface AutoNextDecision {
	mode: AutoNextMode;
	prompt: string;
	isReview: boolean;
	transitionedToIdea: boolean;
	turnNumber: number;
}

export const AUTO_NEXT_STEPS_TEMPLATES: readonly string[] = [
	"Continue with the most valuable next implementation step for the current task. Include focused verification before stopping.",
	"Inspect the current state of the changes, fix the next concrete issue or remaining item, and verify the result.",
	"Carry the work forward pragmatically: implement the next useful change, run relevant tests or checks, and address any failures.",
	"Advance the remaining checklist items systematically, keeping edits focused and verifying each change as you go.",
];

export const AUTO_NEXT_STEPS_REVIEW_TEMPLATE =
	"Review: Step back and assess the recent progress, tool trace, and original task. Decide whether the work is on track, check what code search or tests would strengthen confidence, and then take the best next step.";

export const AUTO_NEXT_IDEA_TEMPLATES: readonly string[] = [
	"Search and inspect the codebase for high-leverage gaps, TODOs, bugs, or reliability improvements. Build a concise prioritized list of next ideas ranked by impact vs. effort, then immediately pick the #1 top-ranked idea and start implementing and verifying it.",
	"Audit recent changes and adjacent modules for performance bottlenecks, missing test coverage, or UX/ergonomics friction. Produce a prioritized list of next ideas ranked by impact and effort, then automatically select the highest-priority idea and begin implementing it right away.",
	"Explore the repository for concrete technical debt, edge-case bugs, or missing functionality that would meaningfully improve the project. Rank your candidate ideas by impact/effort into a prioritized list, and immediately start implementing and testing the top-ranked idea.",
	"Review the current project state, recent changes, and open code paths to discover the highest-value follow-up opportunity. Write down a prioritized list of next ideas ordered by impact vs. effort, then pick the #1 idea and implement and verify it without waiting.",
];

export const AUTO_NEXT_IDEA_REVIEW_TEMPLATE =
	"Review: Step back and assess the recent progress, tool trace, and broader codebase fit. If the current idea is complete and verified, search the codebase to build a fresh prioritized list of next ideas ranked by impact/effort and immediately start implementing the #1 idea; otherwise pivot or finish the current top-priority improvement.";

export const AUTO_NEXT_TRANSITION_TO_IDEA_PROMPT =
	"The current next-steps work appears complete. Run a focused final verification pass, then inspect the codebase for gaps, TODOs, performance, or reliability improvements, build a prioritized list of next ideas ranked by impact vs. effort, and immediately pick and start implementing the #1 top-ranked idea.";

/**
 * Pure helper to select the prompt for a given mode and 0-based turn index within that mode.
 * Every `AUTO_NEXT_REVIEW_INTERVAL` (3rd) turn produces a review prompt; non-review turns
 * cycle through all templates in order without skipping indices.
 */
export function selectAutoNextPrompt(
	mode: AutoNextMode,
	phaseCounter: number,
): { prompt: string; isReview: boolean } {
	const isReview = (phaseCounter + 1) % AUTO_NEXT_REVIEW_INTERVAL === 0;
	if (isReview) {
		return {
			prompt: mode === "idea" ? AUTO_NEXT_IDEA_REVIEW_TEMPLATE : AUTO_NEXT_STEPS_REVIEW_TEMPLATE,
			isReview: true,
		};
	}
	const templates = mode === "idea" ? AUTO_NEXT_IDEA_TEMPLATES : AUTO_NEXT_STEPS_TEMPLATES;
	const nonReviewIndex = phaseCounter - Math.floor(phaseCounter / AUTO_NEXT_REVIEW_INTERVAL);
	return {
		prompt: templates[nonReviewIndex % templates.length]!,
		isReview: false,
	};
}

/**
 * Tracks per-prompt auto-next continuation state for a session.
 */
export class AutoNextController {
	#phaseCounter = 0;
	#totalTurns = 0;
	#transitionedToIdea = false;

	reset(): void {
		this.#phaseCounter = 0;
		this.#totalTurns = 0;
		this.#transitionedToIdea = false;
	}

	get totalTurns(): number {
		return this.#totalTurns;
	}

	get phaseCounter(): number {
		return this.#phaseCounter;
	}

	get hasTransitionedToIdea(): boolean {
		return this.#transitionedToIdea;
	}

	/**
	 * Decide the next follow-up prompt when a turn settles, or return `null` to stop.
	 */
	next(config: AutoNextConfig, ranTools: boolean): AutoNextDecision | null {
		const { autoNextSteps, autoNextIdea } = config;
		if (!autoNextSteps && !autoNextIdea) return null;

		const maxTurns = config.maxTurns ?? AUTO_NEXT_MAX_TURNS;
		if (this.#totalTurns >= maxTurns) return null;

		// Steps-only mode: stop naturally when the model finishes with a text-only turn.
		if (autoNextSteps && !autoNextIdea) {
			if (!ranTools) return null;
			const { prompt, isReview } = selectAutoNextPrompt("steps", this.#phaseCounter);
			this.#phaseCounter++;
			this.#totalTurns++;
			return {
				mode: "steps",
				prompt,
				isReview,
				transitionedToIdea: false,
				turnNumber: this.#totalTurns,
			};
		}

		// Both enabled: stay in steps while tools are still being used, then seamlessly
		// transition into prioritized next-idea generation & auto-start once steps finish.
		if (autoNextSteps && autoNextIdea && !this.#transitionedToIdea) {
			if (ranTools) {
				const { prompt, isReview } = selectAutoNextPrompt("steps", this.#phaseCounter);
				this.#phaseCounter++;
				this.#totalTurns++;
				return {
					mode: "steps",
					prompt,
					isReview,
					transitionedToIdea: false,
					turnNumber: this.#totalTurns,
				};
			}
			this.#transitionedToIdea = true;
			this.#phaseCounter = 0;
			this.#totalTurns++;
			return {
				mode: "idea",
				prompt: AUTO_NEXT_TRANSITION_TO_IDEA_PROMPT,
				isReview: false,
				transitionedToIdea: true,
				turnNumber: this.#totalTurns,
			};
		}

		// Idea-only mode, or post-transition idea phase.
		const { prompt, isReview } = selectAutoNextPrompt("idea", this.#phaseCounter);
		this.#phaseCounter++;
		this.#totalTurns++;
		return {
			mode: "idea",
			prompt,
			isReview,
			transitionedToIdea: false,
			turnNumber: this.#totalTurns,
		};
	}
}
