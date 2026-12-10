import type { Locale } from "./generated/types.js";

/** Search projection for published formula cards. It contains only learner-facing fields. */
export interface FormulaSearchEntry {
  id: string;
  topic_id: string;
  chapter_id: string;
  topic_name: string;
  chapter_name: string;
  title: string;
  latex: string;
  spoken: string | null;
  concepts: string[];
}

export interface FormulaSearchIndex {
  schema: "formula-index@1";
  exam_profile: string;
  locale: Locale;
  formulas: FormulaSearchEntry[];
}
