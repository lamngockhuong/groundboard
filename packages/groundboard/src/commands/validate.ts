import path from "node:path";
import { parseArgs } from "node:util";
import { type ValidateResult, validateBoard } from "../pipeline.ts";
import { CliError, type CliIO, EXIT, formatIssues, readJsonInput } from "./io.ts";

export const validateHelp = `Usage: groundboard validate <board.json...> [options]

Check one or more boards against the schema and, optionally, their citations against the files.
With several files, each is checked even when an earlier one fails, and the exit code is the
highest of theirs: 3 when any board is invalid, else 2 or 1 when a file could not be read. To check a whole atlas, with the refs between its boards, run
"groundboard atlas check" instead.

Options:
      --check-sources <root> Check every cited quote against the files under <root>
      --json                 Print the result as JSON on stdout; with several files, an array
                             of { file, ok, issues, warnings, sourcesChecked }
  -h, --help                 Show this help
`;

type Report = Omit<ValidateResult, "board">;

export async function validateCommand(args: string[], io: CliIO): Promise<number> {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      "check-sources": { type: "string" },
      json: { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (values.help) {
    io.stdout(validateHelp);
    return EXIT.ok;
  }
  if (positionals.length === 0) {
    throw new CliError(EXIT.usage, "validate takes at least one board file");
  }
  if (positionals.length > 1 && positionals.includes("-")) {
    throw new CliError(EXIT.usage, 'validate reads stdin ("-") only as its one file');
  }
  const checkRoot = values["check-sources"];
  const options =
    checkRoot !== undefined ? { checkSourcesRoot: path.resolve(io.cwd, checkRoot) } : {};
  const check = async (input: string): Promise<Report> => {
    const board = await readJsonInput(input === "-" ? "-" : path.resolve(io.cwd, input), io);
    const { board: _board, ...report } = await validateBoard(board, options);
    return report;
  };

  // One file: the output it always had, and a file that cannot be read stops the command.
  if (positionals.length === 1) {
    const input = positionals[0] as string;
    const report = await check(input);
    if (values.json) io.stdout(`${JSON.stringify(report, null, 2)}\n`);
    else printReport(io, input, report, "");
    return report.ok ? EXIT.ok : EXIT.invalid;
  }

  let exit: number = EXIT.ok;
  const reports: Array<{ file: string } & Report> = [];
  for (const input of positionals) {
    let report: Report;
    try {
      report = await check(input);
    } catch (error) {
      // Any failure on one file, not only a CliError (a file system error while checking its
      // sources, say), is reported for that file and counts as I/O; the next file is still checked.
      const code = error instanceof CliError ? error.exitCode : EXIT.io;
      const message = error instanceof Error ? error.message : String(error);
      exit = Math.max(exit, code);
      const issues = [{ path: "", message }];
      reports.push({ file: input, ok: false, issues, warnings: [], sourcesChecked: null });
      if (!values.json) io.stderr(`${input}: ${message}\n`);
      continue;
    }
    if (!report.ok) exit = Math.max(exit, EXIT.invalid);
    reports.push({ file: input, ...report });
    if (!values.json) printReport(io, input, report, `${input}: `);
  }
  if (values.json) io.stdout(`${JSON.stringify(reports, null, 2)}\n`);
  return exit;
}

/** Prints one file's result; `prefix` names the file on each warning when there are several. */
function printReport(io: CliIO, input: string, report: Report, prefix: string): void {
  if (report.ok) {
    for (const warning of report.warnings) io.stderr(`warning: ${prefix}${warning}\n`);
    io.stdout(report.sourcesChecked ? `${input}: valid, sources checked\n` : `${input}: valid\n`);
  } else {
    io.stderr(`${input}: ${report.issues.length} issue(s)\n${formatIssues(report.issues)}`);
  }
}
