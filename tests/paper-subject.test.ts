import { expect, it } from "vitest";
import { paperSubject } from "../src/lib/paper-title";

it("uses the printed subject above the instructions on a general studies booklet", () => {
  expect(paperSubject(["GENERAL STUDIES - PAPER I", "GEOGRAPHY", "TEST – 01",
    "I N S T R U C T I O N S", "History"], "General Studies", "", "Prefit QP.pdf")).toBe("Geography");
});

it("keeps an explicitly labelled subject ahead of other cover headings", () => {
  expect(paperSubject(["Subject: Indian Polity", "Geography"], "", "", "test.pdf")).toBe("Indian Polity");
});
