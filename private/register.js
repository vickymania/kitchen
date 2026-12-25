// Import this FIRST in everything that starts on a server or a computer (the
// worker, the MCP server, the fetcher, the tools): it gives the filter in
// public/shared/excluded.js the household's never-suggest list. A missing or
// broken list file stops the program here. A list that is registered already
// (the tests' made-up one) stays.
import * as HOUSEHOLD from "./excluded-words.js";
import { hasExcludedWords, setExcludedWords } from "../public/shared/excluded.js";

if (!hasExcludedWords()) setExcludedWords(HOUSEHOLD);
