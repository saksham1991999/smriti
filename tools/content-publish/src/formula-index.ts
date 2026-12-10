import { localize, type TypedBundle } from "@smriti/content-schema";
import type { FormulaSearchIndex } from "@smriti/content-schema/formulas";

import type { BuiltBundle } from "./bundle.js";
import type { ProfilePlan } from "./plan.js";

export function formulaIndexPath(profile: string, locale: string): string {
  return `indexes/formulas/${profile}.${locale}.json`;
}

/** Build the small, locale-resolved index used by HOME-05 on web. */
export function buildFormulaIndex(
  plan: ProfilePlan,
  locale: string,
  bundles: Map<string, BuiltBundle>,
): FormulaSearchIndex {
  const topicIds = new Set(plan.subjects.flatMap((subject) => subject.chapters.flatMap((chapter) => chapter.topics)));
  const chapterNames = new Map(
    plan.subjects.flatMap((subject) => subject.chapters.map((chapter) => [chapter.chapter.id, localize(chapter.chapter.name, locale)] as const)),
  );
  const formulas = new Map<string, FormulaSearchIndex["formulas"][number]>();

  for (const built of bundles.values()) {
    const bundle = built.bundle as unknown as TypedBundle;
    if (!topicIds.has(bundle.topic.id)) continue;
    for (const card of bundle.cards) {
      if (card.type !== "formula") continue;
      const id = `${bundle.topic.id}:${card.id}`;
      formulas.set(id, {
        id: card.id,
        topic_id: bundle.topic.id,
        chapter_id: bundle.topic.chapter,
        topic_name: bundle.topic.name,
        chapter_name: chapterNames.get(bundle.topic.chapter) ?? bundle.topic.chapter,
        title: card.title,
        latex: card.latex,
        spoken: card.spoken ?? null,
        concepts: card.concepts,
      });
    }
  }

  return {
    schema: "formula-index@1",
    exam_profile: plan.profileId,
    locale: locale as FormulaSearchIndex["locale"],
    formulas: [...formulas.values()].sort((a, b) => a.id.localeCompare(b.id)),
  };
}
