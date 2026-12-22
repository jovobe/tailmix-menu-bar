import { describe, expect, test } from "bun:test";
import { annotation } from "./annotation";

describe("annotation", () => {
  test("formats a GitHub workflow command with a title", () => {
    expect(annotation("error", "Release label", "No label.")).toBe("::error title=Release label::No label.");
  });

  test("escapes %, CR and LF in the message so it stays one annotation", () => {
    expect(annotation("warning", "Release", "100% done\r\nnext\nline")).toBe(
      "::warning title=Release::100%25 done%0D%0Anext%0Aline",
    );
  });

  test("escapes an existing %0A literally rather than leaving it as a newline", () => {
    expect(annotation("warning", "Release", "a%0Ab")).toBe("::warning title=Release::a%250Ab");
  });
});
