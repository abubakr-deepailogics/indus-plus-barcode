// Pure (no Node `crypto`) so the same rule runs in the browser for instant
// feedback and on the server as the real gate.
// ponytail: length/character-class checks only — no breach-list/dictionary check, add a zxcvbn-style strength check if needed later.
export const PASSWORD_POLICY_MESSAGE =
  "Password must be at least 8 characters and include upper, lower case letters and a number.";

export function isPasswordStrongEnough(password: string): boolean {
  return (
    password.length >= 8 &&
    /[a-z]/.test(password) &&
    /[A-Z]/.test(password) &&
    /[0-9]/.test(password)
  );
}

// 12 chars, guaranteed one of each class, ambiguous chars (0/O, 1/l/I)
// excluded so it can be read out or typed by hand. Uses Web Crypto, which
// exists in both the browser and Node, so it's safe to call from either.
export function generateStrongPassword(): string {
  const upper = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  const lower = "abcdefghijkmnpqrstuvwxyz";
  const digits = "23456789";
  const symbols = "!@#$%^&*";
  const all = upper + lower + digits + symbols;

  const randomIndex = (max: number) => {
    const arr = new Uint32Array(1);
    crypto.getRandomValues(arr);
    return arr[0] % max;
  };
  const pick = (chars: string) => chars[randomIndex(chars.length)];
  const combined = [pick(upper), pick(lower), pick(digits), pick(symbols)];
  for (let i = 0; i < 8; i++) combined.push(pick(all));

  // Fisher-Yates so the guaranteed chars aren't always in the first 4 slots.
  for (let i = combined.length - 1; i > 0; i--) {
    const j = randomIndex(i + 1);
    [combined[i], combined[j]] = [combined[j], combined[i]];
  }
  return combined.join("");
}
