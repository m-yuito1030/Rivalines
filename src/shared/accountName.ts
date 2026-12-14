// Thai consonants can carry both a vowel and a tone mark. Count all code points toward the limit.
export const validName = (name: string) => /^(?=.{2,16}$)(?:[\u0E01-\u0E2E][\u0E31\u0E34-\u0E3A\u0E47-\u0E4E]{1,2}|[\p{L}\p{N}_-]){1,16}$/u.test(name);
