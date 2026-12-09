/** Word filter for text people type. The same check runs in the browser (instant feedback) and on the server (the one that counts). */

// Whole words, matched after the text is lower-cased, accents are removed and look-alike characters (0 for o, $ for s) are mapped back.
const WORDS = new Set(
  (
    "fuck fucks fucked fucker fuckers fucking fck fuk fvck shit shits shitty shite bullshit bitch bitches bitchy bastard bastards asshole assholes arsehole " +
    "dick dicks dickhead cock cocks cunt cunts twat twats wank wanker wankers prick pussy pussies slut sluts whore whores " +
    "nigger niggers nigga niggas negro fag fags faggot faggots dyke dykes tranny trannies retard retards retarded spic spics chink chinks gook kike kikes " +
    "coon coons paki pakis wetback beaner raghead towelhead cripple rape raped rapist rapists nazi nazis hitler pedo pedophile paedo " +
    "kys kms"
  ).split(" "),
);

// Strong enough to be caught even inside a longer string, and not part of any ordinary word.
const INSIDE = ["fuck", "nigger", "nigga", "faggot", "motherf"];

const LOOKALIKE: Record<string, string> = { "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "8": "b", "$": "s", "@": "a", "!": "i", "|": "i", "+": "t", "€": "e" };

function normal(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[0134578$@!|+€]/g, (c) => LOOKALIKE[c]);
}

/** True when the text has no word from the list. Text that is not a string is fine. */
export function isClean(text: unknown): boolean {
  if (typeof text !== "string" || !text.trim()) return true;
  const t = normal(text);
  const tokens = t.split(/[^a-z]+/).filter(Boolean);
  if (tokens.some((w) => WORDS.has(w))) return false;
  // Letters spread out ("f u c k", "f.u.c.k"): join runs of single letters.
  let run = "";
  for (const w of [...tokens, ""]) {
    if (w.length === 1) run += w;
    else {
      if (run.length >= 3 && (WORDS.has(run) || INSIDE.some((x) => run.includes(x)))) return false;
      run = "";
    }
  }
  // Letters repeated for effect ("fuuuck"): squash runs of the same letter.
  const squashed = t.replace(/[^a-z]+/g, " ").replace(/([a-z])\1+/g, "$1");
  if (squashed.split(" ").some((w) => WORDS.has(w))) return false;
  const glued = t.replace(/[^a-z]/g, "");
  return !INSIDE.some((x) => glued.includes(x));
}

/** Fields that hold a Roblox username, which Roblox itself already moderates, and sign-in codes. */
const EXEMPT = new Set(["username", "usernames", "user", "driver", "drivers", "owner", "steward", "stewards", "member", "code", "token", "password"]);

/** True when no text anywhere in the value (a request body) has a word from the list. */
export function bodyIsClean(value: unknown, key = "", depth = 0): boolean {
  if (depth > 6) return true;
  if (typeof value === "string") return EXEMPT.has(key) || isClean(value);
  if (Array.isArray(value)) return value.every((v) => bodyIsClean(v, key, depth + 1));
  if (value && typeof value === "object") return Object.entries(value).every(([k, v]) => bodyIsClean(v, k, depth + 1));
  return true;
}

export const INAPPROPRIATE = "That text is not allowed. Remove the offensive words and try again.";
