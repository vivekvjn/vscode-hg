import { TextDocument, Range } from 'vscode';
import { DiffComputer } from 'vscode-diff';
import { ILineAnnotation, UNCOMMITTED_HASH } from './hg';

export interface LineChange {
  readonly originalStartLineNumber: number;
  readonly originalEndLineNumber: number;
  readonly modifiedStartLineNumber: number;
  readonly modifiedEndLineNumber: number;
}

export function applyLineChanges(
  original: TextDocument,
  modified: TextDocument,
  diffs: LineChange[],
): string {
  const result: string[] = [];
  let currentLine = 0;

  for (const diff of diffs) {
    const isInsertion = diff.originalEndLineNumber === 0;
    const isDeletion = diff.modifiedEndLineNumber === 0;

    let endLine = isInsertion
      ? diff.originalStartLineNumber
      : diff.originalStartLineNumber - 1;
    let endCharacter = 0;

    // if this is a deletion at the very end of the document,then we need to account
    // for a newline at the end of the last line which may have been deleted
    // https://github.com/Microsoft/vscode/issues/59670
    if (isDeletion && diff.originalStartLineNumber === original.lineCount) {
      endLine -= 1;
      endCharacter = original.lineAt(endLine).range.end.character;
    }

    result.push(
      original.getText(new Range(currentLine, 0, endLine, endCharacter)),
    );

    if (!isDeletion) {
      let fromLine = diff.modifiedStartLineNumber - 1;
      let fromCharacter = 0;

      // if this is an insertion at the very end of the document,
      // then we must start the next range after the last character of the
      // previous line, in order to take the correct eol
      if (isInsertion && diff.originalStartLineNumber === original.lineCount) {
        fromLine -= 1;
        fromCharacter = modified.lineAt(fromLine).range.end.character;
      }

      result.push(
        modified.getText(
          new Range(fromLine, fromCharacter, diff.modifiedEndLineNumber, 0),
        ),
      );
    }

    currentLine = isInsertion
      ? diff.originalStartLineNumber
      : diff.originalEndLineNumber;
  }

  result.push(
    original.getText(new Range(currentLine, 0, original.lineCount, 0)),
  );

  return result.join('');
}

// Apply diffs to line annotations to reflect uncommitted changes.
export function applyLineChangesToAnnotations(
  original: ILineAnnotation[],
  diffs: LineChange[],
): ILineAnnotation[] {
  const result: ILineAnnotation[] = [];
  let currentLine = 0;

  for (const diff of diffs) {
    const isInsertion = diff.originalEndLineNumber === 0;
    const isDeletion = diff.modifiedEndLineNumber === 0;

    let endLine = isInsertion
      ? diff.originalStartLineNumber
      : diff.originalStartLineNumber - 1;

    // if this is a deletion at the very end of the document,then we need to account
    // for a newline at the end of the last line which may have been deleted
    // https://github.com/Microsoft/vscode/issues/59670
    if (isDeletion && diff.originalStartLineNumber === original.length) {
      endLine -= 1;
    }

    result.push(...original.slice(currentLine, endLine));

    if (!isDeletion) {
      const fromLine = diff.modifiedStartLineNumber - 1;

      // if this is an insertion at the very end of the document,
      // then we must start the next range after the last character of the
      // previous line, in order to take the correct eol
      // if (
      //     isInsertion &&
      //     diff.originalStartLineNumber === original.length
      // ) {
      //     fromLine -= 1;
      //     fromCharacter = modified.lineAt(fromLine).range.end.character;
      // }

      result.push(
        ...new Array<ILineAnnotation>(
          diff.modifiedEndLineNumber - fromLine,
        ).fill({
          hash: UNCOMMITTED_HASH,
          user: 'You',
          date: undefined,
          description: 'Uncommitted changes',
        } as ILineAnnotation),
      );
    }

    currentLine = isInsertion
      ? diff.originalStartLineNumber
      : diff.originalEndLineNumber;
  }

  result.push(...original.slice(currentLine, original.length));

  return result;
}

/**
 * Returns the modified lines with the selected ones as they were originally.
 * `isSelected` takes line numbers in `modified`, from 1.
 */
export function revertSelectedLines(
  original: string[],
  modified: string[],
  isSelected: (line: number) => boolean,
): string[] {
  const { changes } = new DiffComputer(original, modified, {
    shouldPostProcessCharChanges: false,
    shouldIgnoreTrimWhitespace: false,
    shouldMakePrettyDiff: true,
    shouldComputeCharChanges: false,
    maxComputationTime: 5000,
  }).computeDiff();
  const result: string[] = [];
  let line = 1; // the next one in `modified`

  for (const change of changes as LineChange[]) {
    const start = change.modifiedStartLineNumber;
    const end = change.modifiedEndLineNumber;
    const originalLines = change.originalEndLineNumber
      ? original.slice(
          change.originalStartLineNumber - 1,
          change.originalEndLineNumber,
        )
      : [];

    if (end === 0) {
      // Lines were deleted after `start`. They can't be selected themselves, so
      // the lines on both sides have to be.
      result.push(...modified.slice(line - 1, start));
      line = start + 1;
      const before = start === 0 || isSelected(start);
      const after = start === modified.length || isSelected(start + 1);
      if (before && after) {
        result.push(...originalLines);
      }
      continue;
    }

    result.push(...modified.slice(line - 1, start - 1));
    line = end + 1;
    const lines = modified.slice(start - 1, end);
    const selected = lines.map((_, i) => isSelected(start + i));
    if (!originalLines.length || originalLines.length === lines.length) {
      // each line was inserted, or replaces the one in the same position
      lines.forEach((text, i) => {
        if (!selected[i]) {
          result.push(text);
        } else if (originalLines.length) {
          result.push(originalLines[i]);
        }
      });
    } else {
      result.push(...(selected.includes(true) ? originalLines : lines));
    }
  }

  result.push(...modified.slice(line - 1));
  return result;
}
