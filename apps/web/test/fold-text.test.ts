import { describe, expect, it } from "vitest";
import { foldText, foldWithMap, unfoldRange } from "../src/fold-text.ts";

/** The text of `source` that the folded needle matches, as written. */
function matched(source: string, needle: string): string | null {
  const { folded, map } = foldWithMap(source);
  const at = folded.indexOf(foldText(needle));
  if (at === -1) return null;
  const [from, to] = unfoldRange(source, map, at, foldText(needle).length);
  return source.slice(from, to);
}

describe("foldText", () => {
  it("drops Vietnamese diacritics and case, in either normal form", () => {
    expect(foldText("Huỷ")).toBe("huy");
    expect(foldText("Huỷ".normalize("NFD"))).toBe("huy");
    expect(foldText("Đăng nhập")).toBe("dang nhap");
    expect(foldText("đ")).toBe("d");
    expect(foldText("Đ")).toBe("d");
    expect(foldText("Café ÀÉÎÕÜ")).toBe("cafe aeiou");
  });

  it("leaves Japanese voiced marks, Hangul and Han as they are", () => {
    expect(foldText("ガイド")).toBe("ガイド");
    expect(foldText("ガイド").includes(foldText("カイド"))).toBe(false);
    expect(foldText("ガイド").includes(foldText("ガイ"))).toBe(true);
    expect(foldText("パスワード")).toBe("パスワード");
    expect(foldText("한국어")).toBe("한국어");
    expect(foldText("注文")).toBe("注文");
  });

  it("composes kana and Hangul written decomposed, as a typed query is", () => {
    expect(foldText("ガイド".normalize("NFD"))).toBe(foldText("ガイド"));
    expect(foldText("한국어".normalize("NFD"))).toBe(foldText("한국어"));
    expect(matched("ガイドを見る".normalize("NFD"), "ガイド")?.normalize("NFC")).toBe("ガイド");
  });

  it("lowers plain ASCII", () => {
    expect(foldText("POST /Orders/{id}")).toBe("post /orders/{id}");
  });
});

describe("foldWithMap", () => {
  it("leads a folded match back to the text as written", () => {
    expect(matched("Đăng nhập thất bại", "nhap")).toBe("nhập");
    expect(matched("Đăng nhập thất bại", "dang")).toBe("Đăng");
    expect(matched("Nút Huỷ đơn", "huy don")).toBe("Huỷ đơn");
  });

  it("keeps positions in a text whose marks are written apart", () => {
    const nfd = "Đăng nhập thất bại".normalize("NFD");
    expect(matched(nfd, "that bai")?.normalize("NFC")).toBe("thất bại");
  });

  it("keeps positions after a character whose lowercase is longer", () => {
    expect(foldText("İ")).toBe("i");
    expect(matched("İstanbul giriş", "giris")).toBe("giriş");
    expect(matched("İstanbul giriş", "istanbul")).toBe("İstanbul");
  });
});
