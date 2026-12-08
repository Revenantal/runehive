# Script validation and formatting

[API index](README.md)

From the repository root, after `npm install`:

```sh
npm run runehive -- script validate tools/headless-client/scripts/skilling/makeArrowshafts.mjs
npm run runehive -- script format path/to/script.mjs
```

`validate` returns exit code 0 only when the script is valid UTF-8 of at most 64 KiB, exports a named `run`, passes the repository's ESLint configuration with no warnings, and matches the repository's Prettier formatting. It prints diagnostics without printing source lines. Exit code 1 means validation or input failed; 2 means invalid CLI usage. Lint-disable and Prettier-ignore directives are refused.

`format` prints formatted source to standard output. It does not modify the input file and does not imply the result passes lint or is safe to execute. Redirect output to a **different** file if desired; shell redirection to the same input file truncates it before the command reads it. The selected file and its source are never imported or executed by these commands. Validation uses this checkout's trusted lint and formatting configuration, not configuration found beside the input.

Committed active and event-script catalogue samples are checked by the automated suite. Generated scripts remain disabled. Before accepting any future generated script for execution, the admission path must require successful validation of the **same bytes** it will execute, fail closed if the tools are unavailable, and apply resource limits appropriate for untrusted parsing. This CLI currently does not automatically validate arbitrary runtime-loaded or generated source. **Lint and Prettier are not a security boundary:** passing validation does not grant filesystem, network or action authority, nor does it replace sealed execution, host-side action validation or the pending isolation security review.
