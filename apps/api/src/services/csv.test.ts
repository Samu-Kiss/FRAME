import { describe, it, expect } from "vitest"
import { toCsv } from "./csv.js"

describe("toCsv", () => {
  it("quotes cells with commas, quotes and newlines", () => {
    expect(toCsv(["a", "b"], [["x,y", 'say "hi"']])).toBe('a,b\r\n"x,y","say ""hi"""\r\n')
    expect(toCsv(["a"], [["line1\nline2"]])).toBe('a\r\n"line1\nline2"\r\n')
  })

  it("renders null/undefined as empty and numbers as-is", () => {
    expect(toCsv(["a", "b", "c"], [[null, undefined, 42]])).toBe("a,b,c\r\n,,42\r\n")
  })

  it("neutralises formula-injection prefixes", () => {
    const csv = toCsv(["v"], [["=HYPERLINK(\"http://evil\")"], ["+1+1"], ["-2"], ["@SUM(A1)"], ["\tx"], ["\rx"]])
    const cells = csv.split("\r\n")
    expect(cells[1]).toBe('"\'=HYPERLINK(""http://evil"")"')
    expect(cells[2]).toBe("'+1+1")
    expect(cells[3]).toBe("'-2")
    expect(cells[4]).toBe("'@SUM(A1)")
    expect(cells[5]).toBe("'\tx")
    expect(csv).toContain("\"'\rx\"")
  })

  it("leaves safe cells untouched", () => {
    expect(toCsv(["v"], [["1A"], ["Camera A"], ["a=b"], [-2]])).toBe("v\r\n1A\r\nCamera A\r\na=b\r\n-2\r\n")
  })
})
