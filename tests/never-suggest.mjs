// The never-suggest list the tests use. The household's own word list is
// private data (private/excluded-words.js), so the tests bring a
// made-up one: sprouts, the brand "Groenhof" and the brand "Groene Ster".
// The household's own names (private/household-names.js) are private too: here
// a made-up cat. Import it first; tests/mcp.test.mjs also preloads it into the
// MCP server.
import { setExcludedWords } from "../public/shared/excluded.js";
import { setHouseholdNames } from "../public/shared/item-names.js";

export const TEST_EXCLUDED = {
  WORDS: ["spruitjes", "spruitje", "spruiten", "groenhof"],
  PHRASES: ["groene ster"],
  ENDINGS: ["spruitjes", "spruiten"],
  LOOKALIKE: /\bspruitsmaak\b/i,
};

export const TEST_NAMES = {
  SAME: {
    "minoes eten": "Minoes eten", "eten minoes": "Minoes eten",
    brokken: "Minoes brokken", "minoes brokken": "Minoes brokken",
    minoestuna: "Minoestuna", tonijn: "Minoestuna", tuna: "Minoestuna", "tonijn in olie": "Minoestuna", "tuna olijfolie": "Minoestuna",
  },
  GENERIC: ["tot straks"],
  KINDS: { "minoes eten": "pet" },
};

setExcludedWords(TEST_EXCLUDED);
setHouseholdNames(TEST_NAMES);
