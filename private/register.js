// Import this FIRST in everything that starts on a server or a computer (the
// worker, the MCP server, the fetcher, the tools): it gives the filter in
// public/shared/excluded.js the household's never-suggest list and
// public/shared/item-names.js the household's own names. A missing or broken
// file stops the program here. What is registered already (the tests' made-up
// data) stays.
import * as HOUSEHOLD from "./excluded-words.js";
import * as NAMES from "./household-names.js";
import { hasExcludedWords, setExcludedWords } from "../public/shared/excluded.js";
import { hasHouseholdNames, setHouseholdNames } from "../public/shared/item-names.js";

if (!hasExcludedWords()) setExcludedWords(HOUSEHOLD);
if (!hasHouseholdNames()) setHouseholdNames(NAMES);
