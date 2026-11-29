import { describe, expect, it } from "vitest";
import { publicationIssues, questionSchema } from "../src/lib/content";
import { checkSubmission } from "../src/lib/submit-answer";

function numericQuestion(answer: string) {
  return questionSchema.parse({
    version: 1, interaction: "numeric", answer, options: [], explanation: "",
    blocks: [{ id: "stem", type: "paragraph", text: "Calculate the distance." }],
  });
}

describe("published numeric answer rules", () => {
  it("accepts a fraction through the single-question submission path", () => {
    const content = numericQuestion("[0.25, 0.5]");
    expect(publicationIssues(content)).toEqual([]);
    expect(checkSubmission(content, ["1/4"]).attempt).toEqual({ responseText: "1/4", correct: true });
    expect(checkSubmission(content, ["1/0"]).attempt).toBeUndefined();
  });

  it.each(["[3, 2]", "3 ± -1", "2 ||", "1/0"])("blocks invalid reference rule %s", (answer) => {
    expect(publicationIssues(numericQuestion(answer))).not.toEqual([]);
  });
});
