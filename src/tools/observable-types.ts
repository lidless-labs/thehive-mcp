import { z } from "zod";

const prohibitedCharacters = /[\p{White_Space}\p{Cc}\p{Cf}]/u;

function isWellFormedUnicode(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const codeUnit = value.charCodeAt(index);
    if (codeUnit >= 0xd800 && codeUnit <= 0xdbff) {
      const lowSurrogate = value.charCodeAt(index + 1);
      if (!(lowSurrogate >= 0xdc00 && lowSurrogate <= 0xdfff)) return false;
      index += 1;
    } else if (codeUnit >= 0xdc00 && codeUnit <= 0xdfff) {
      return false;
    }
  }
  return true;
}

export const observableCreateDataTypeSchema = z
  .string()
  .min(1)
  .meta({
    maxLength: 64,
    description: "Observable data type (e.g. ip, domain, url, mail, hash, filename, fqdn, user-agent, regexp, other, username, uri_path; custom types are allowed). Must be 1 to 64 well-formed Unicode code points with no whitespace, control, or format characters.",
  })
  .refine((value) =>
    isWellFormedUnicode(value) &&
    [...value].length <= 64 &&
    !prohibitedCharacters.test(value), {
    message: "Observable data type must be 1 to 64 well-formed Unicode code points with no whitespace, control, or format characters",
  });
